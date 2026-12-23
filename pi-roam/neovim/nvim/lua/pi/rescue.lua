-- Unsaved text outlives a Neovim that is stopped from outside or crashes. When
-- a signal arrives Neovim empties its buffers before any autocommand runs, so
-- there is no saving then: a copy is written shortly after every change, and
-- taken away once the text is saved or given up. The next start in the same
-- folder offers what was left.
local api = vim.api
local util = require("pi.util")
local M = {}

local WAIT_MS = 400

-- buf -> { file, path, tick, from, older }; from: what the text comes from
-- (disk.origin); older: { file, from } of earlier versions of the text, brought back
-- with it and kept until it is saved or given up
local copies = {}
local stale = false -- the list of copies could not be written
local timer = nil
local delay = WAIT_MS

local function folder()
    local state = require("pi.env").state
    if not state then
        return nil
    end
    return state .. "/rescued/" .. vim.fn.sha256(vim.fn.getcwd(-1, -1)):sub(1, 16)
end
local home = nil -- of this Neovim's own copies: a later :cd does not move them

-- A process number comes again, after a restart of the machine for instance
local id = ("%d-%x"):format(vim.fn.getpid(), vim.uv.hrtime())
local index_name = id .. ".json"

-- Whole or not at all. Returns whether it worked.
local function write(name, lines)
    require("pi.env").make_folder(home)
    -- Not writefile(), which refuses a line with a NUL in it
    local file = io.open(home .. "/" .. name .. ".new", "wb")
    if not file then
        return false
    end
    local written = file:write(table.concat(lines, "\n"), "\n")
    local closed = file:close()
    return written and closed and vim.uv.fs_rename(home .. "/" .. name .. ".new", home .. "/" .. name) == true
end

local function remove(copy)
    os.remove(home .. "/" .. copy.file)
    for _, older in ipairs(copy.older or {}) do
        os.remove(home .. "/" .. older.file)
    end
end

-- writing: a buffer about to be written, which gets its copy even if nothing changed.
-- Returns whether every unsaved text has its copy.
function M.save(writing)
    -- After a signal the buffers are empty already, but the timer may still fire: the
    -- copies would be taken for given up
    if not home or vim.v.dying > 0 then
        return false
    end
    local started = vim.uv.hrtime()
    local unsaved, changed, all = {}, stale, true
    local buffers = require("pi.host").unsaved()
    if writing and not vim.tbl_contains(buffers, writing) then
        buffers[#buffers + 1] = writing
    end
    for _, buf in ipairs(buffers) do
        if util.is_file(buf) then
            unsaved[buf] = true
            local copy, tick, path = copies[buf], api.nvim_buf_get_changedtick(buf), api.nvim_buf_get_name(buf)
            if not copy or copy.tick ~= tick then
                local file = ("%s-%d.txt"):format(id, buf)
                if write(file, api.nvim_buf_get_lines(buf, 0, -1, false)) then
                    changed = changed or not copy
                    copies[buf] = { file = file, path = path, tick = tick, older = copy and copy.older }
                else
                    all = false
                end
            end
            if copies[buf] and copies[buf].path ~= path then
                copies[buf].path, changed = path, true
            end
            local from = require("pi.disk").origin(buf)
            if copies[buf] and not vim.deep_equal(copies[buf].from, from) then
                copies[buf].from, changed = from, true
            end
        end
    end
    for buf, copy in pairs(copies) do
        if not unsaved[buf] then
            remove(copy)
            copies[buf], changed = nil, true
        end
    end
    if changed then
        local index = { server = vim.v.servername, pid = vim.fn.getpid(), texts = {} }
        for _, copy in vim.spairs(copies) do
            index.texts[#index.texts + 1] = { file = copy.file, path = copy.path, from = copy.from }
            for _, older in ipairs(copy.older or {}) do
                index.texts[#index.texts + 1] = { file = older.file, path = copy.path, from = older.from }
            end
        end
        if #index.texts > 0 then
            stale = not write(index_name, { vim.json.encode(index) })
        else
            os.remove(home .. "/" .. index_name)
            stale = false
        end
    end
    -- Large texts are copied less often
    delay = math.max(WAIT_MS, (vim.uv.hrtime() - started) / 1e6 * 50)
    return all and not stale
end

local function save_soon()
    if home and not timer:is_active() then
        timer:start(math.floor(delay), 0, vim.schedule_wrap(function()
            pcall(M.save)
        end))
    end
end

function M.soon()
    if timer then
        save_soon()
    end
end

-- A process number alone says nothing: another program may have it by now, and a
-- killed Neovim keeps it for a moment. The address says nothing either while it is
-- ours: every Neovim of a folder gets the same.
local function still_runs(name, index)
    if index.pid == vim.fn.getpid() then
        return name == index_name
    elseif type(index.server) ~= "string" or index.server == "" or index.server == vim.v.servername then
        return false
    elseif vim.uv.kill(index.pid, 0) ~= 0 then
        return false
    end
    local ok, channel = pcall(vim.fn.sockconnect, "pipe", index.server)
    if ok and channel > 0 then
        vim.fn.chanclose(channel)
        return true
    end
    return false
end

-- What earlier Neovims left here, the newest first: { file, path, time, name, index }
function M.list()
    local left = {}
    for name in vim.fs.dir(home or "") do
        local file = name:match("%.json$") and io.open(home .. "/" .. name, "r")
        if file then
            local ok, index = pcall(vim.json.decode, file:read("*a"))
            file:close()
            if ok and type(index) == "table" and type(index.texts) == "table" and type(index.pid) == "number" and not still_runs(name, index) then
                for _, text in ipairs(index.texts) do
                    local known = type(text) == "table" and type(text.file) == "string" and type(text.path) == "string"
                    local stat = known and vim.uv.fs_stat(home .. "/" .. text.file)
                    if stat then
                        local time = stat.mtime.sec + stat.mtime.nsec / 1e9
                        left[#left + 1] = { file = text.file, path = text.path, time = time, name = name, index = index, from = text.from }
                    end
                end
            end
        end
    end
    table.sort(left, function(a, b)
        if a.time ~= b.time then
            return a.time > b.time
        end
        return a.file > b.file
    end)
    return left
end

-- The versions of each file together, both the newest first. Texts without a name
-- have nothing to do with each other.
local function by_file(list)
    local groups, known = {}, {}
    for _, entry in ipairs(list) do
        local group = entry.path ~= "" and known[entry.path]
        if not group then
            group = {}
            groups[#groups + 1], known[entry.path] = group, group
        end
        group[#group + 1] = entry
    end
    return groups
end

local function name_of(path)
    return path ~= "" and vim.fs.basename(path) or "a text without a name"
end

-- "app.ts and 2 more", or nil when there is nothing.
function M.names()
    local groups = by_file(M.list())
    if #groups == 0 then
        return nil
    end
    local name = name_of(groups[1][1].path)
    return #groups == 1 and name or ("%s and %d more"):format(name, #groups - 1)
end

-- Shows the file with the versions of one group as steps of its undo: the newest is
-- the text, u goes to the older ones, then to what was unsaved here already, then to
-- the file as it is on disk. Returns the buffer and the number of earlier versions.
local function bring_back_file(group)
    local versions = {}
    for nth, entry in ipairs(group) do
        local file = assert(io.open(home .. "/" .. entry.file, "rb"))
        versions[nth] = vim.split((file:read("*a"):gsub("\n$", "")), "\n", { plain = true })
        file:close()
    end
    local path = group[1].path
    if path ~= "" then
        -- Not :edit, which refuses a changed buffer that is shown already
        local buf = vim.fn.bufadd(path)
        vim.bo[buf].buflisted = true
        vim.cmd.buffer(buf)
    else
        vim.cmd.enew()
    end
    local buf = api.nvim_get_current_buf()
    if not util.is_file(buf) then
        error("there is no file of this name any more", 0)
    elseif not vim.bo[buf].modifiable then
        error("it cannot be changed here", 0)
    end
    local older, earlier, steps = {}, 0, 0
    local now = api.nvim_buf_get_lines(buf, 0, -1, false)
    if vim.bo[buf].modified and not vim.deep_equal(now, versions[1]) then
        -- What the user has typed here since gets a copy of its own before it goes
        local file = ("%s-%d-%x.txt"):format(id, buf, vim.uv.hrtime())
        if not write(file, now) then
            error("the text that is open could not be kept", 0)
        end
        older[1], earlier = { file = file, from = require("pi.disk").origin(buf) }, 1
    end
    for nth = #versions, 1, -1 do
        if not vim.deep_equal(now, versions[nth]) then
            vim.cmd("let &undolevels = &undolevels") -- ends the undo step before
            api.nvim_buf_set_lines(buf, 0, -1, false, versions[nth])
            now = versions[nth]
            steps = steps + 1
        end
        if nth > 1 then
            older[#older + 1] = { file = group[nth].file, from = group[nth].from }
        end
    end
    vim.cmd("let &undolevels = &undolevels")
    for _, entry in ipairs(group) do
        require("pi.disk").came_from(buf, entry.from)
    end
    M.save()
    local copy = copies[buf]
    if copy then
        copy.older, stale = vim.list_extend(copy.older or {}, older), true
    end
    return buf, earlier + math.max(0, steps - 1)
end

-- Opens each rescued text as an unsaved change of its file. A copy is taken off the
-- list only when its text is in a buffer and has a copy of this Neovim.
function M.bring_back()
    local groups = by_file(M.list())
    if #groups == 0 then
        util.say("Nothing to bring back")
        return
    end
    local back, failed, reason, earlier = {}, {}, nil, 0
    for nth = #groups, 1, -1 do
        local ok, buf, more = pcall(bring_back_file, groups[nth])
        if ok then
            back[#back + 1] = { group = groups[nth], buf = buf }
            earlier = earlier + more
        else
            failed[#failed + 1] = groups[nth]
            reason = tostring(buf):gsub("^.-%.lua:%d+: ", ""):gsub("^Vim[^:]*:", "")
        end
    end
    -- First the new list, then away with the old one
    if M.save() then
        local brought, indexes = {}, {}
        for _, item in ipairs(back) do
            local kept = vim.tbl_map(function(older)
                return older.file
            end, copies[item.buf] and copies[item.buf].older or {})
            for _, entry in ipairs(item.group) do
                brought[entry.file], indexes[entry.name] = true, entry.index
                if not vim.tbl_contains(kept, entry.file) then
                    os.remove(home .. "/" .. entry.file)
                end
            end
        end
        for name, index in pairs(indexes) do
            index.texts = vim.tbl_filter(function(text)
                return type(text) == "table" and not brought[text.file]
            end, index.texts)
            if #index.texts == 0 then
                os.remove(home .. "/" .. name)
            else
                write(name, { vim.json.encode(index) })
            end
        end
    end
    if #failed > 0 then
        local name = name_of(failed[1][1].path)
        util.error(("Could not bring back %s: %s. The copy is kept"):format(#failed == 1 and name or ("%s and %d more"):format(name, #failed - 1), reason))
    else
        util.say("Brought back, not saved yet: " .. util.plural(#back, "file") .. (earlier > 0 and ". u shows earlier versions" or ""))
    end
end

function M.setup()
    home = folder()
    timer = assert(vim.uv.new_timer())
    -- What a Neovim killed while writing left in Neovim's own way
    for name in vim.fs.dir(vim.o.backupdir) do
        local stat = vim.uv.fs_stat(vim.o.backupdir .. "/" .. name)
        if stat and stat.type == "file" and os.time() - stat.ctime.sec > 86400 then
            os.remove(vim.o.backupdir .. "/" .. name)
        end
    end
    local group = api.nvim_create_augroup("pi.rescue", { clear = true })
    api.nvim_create_autocmd({ "TextChanged", "TextChangedI", "BufWritePost", "BufFilePost", "BufUnload" }, { group = group, callback = save_soon })
    api.nvim_create_autocmd("OptionSet", { group = group, pattern = "modified", callback = save_soon })
    api.nvim_create_autocmd("VimLeavePre", {
        group = group,
        callback = function()
            if vim.v.dying == 0 and home then
                -- The user quit: what they did not save, they gave up
                for _, copy in pairs(copies) do
                    remove(copy)
                end
                os.remove(home .. "/" .. index_name)
            end
        end,
    })
    api.nvim_create_user_command("Rescued", M.bring_back, { desc = "Bring back unsaved text from a Neovim that was stopped" })
end

return M
