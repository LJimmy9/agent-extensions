-- Files change on disk all the time: the agent edits them. A buffer
-- without changes of its own follows silently. One with changes is never
-- touched: a strip above it offers Diff, Reload and Keep mine.
-- Only open files are looked at, and only while somebody is looking.
local api = vim.api
local util = require("pi.util")
local M = {}

local TICK_MS = 700
local HIDDEN_EVERY = 4 -- files in no window are looked at every nth time
local LARGE = 2 * 1024 * 1024

-- `unanswered`: `base` is a text that the user has not seen and not decided about. It goes only
-- when they chose (Overwrite, Reload, Keep mine) or both texts are the same, so that the
-- strip comes back after a "Deleted" or "Now a folder" in between.
-- buf -> { base, unanswered, conflict = nil | "changed" | "deleted" | "folder" | "failed", kept, missing, reason, unlike, reads, hash }
-- base: the state of the file that the buffer's text comes from, or was written to;
-- false when there is none. Nothing else may be put there: :w goes by it.
-- unlike: a clean buffer whose text is not that of the file with its name.
-- hash: of the text on disk in the state `base`, once somebody asked for it.
local known = {}
local timer, round = nil, 0
local write_group = api.nvim_create_augroup("pi.disk.write", { clear = true })

local function is_file(buf)
    if not api.nvim_buf_is_loaded(buf) or not util.is_file(buf) then
        return false
    end
    local name = api.nvim_buf_get_name(buf)
    return name ~= "" and not name:match("^%a+://")
end

local function same(a, b)
    if not a or not b then
        return not a and not b
    end
    return a.size == b.size and a.ino == b.ino and a.dev == b.dev and a.mtime.sec == b.mtime.sec and a.mtime.nsec == b.mtime.nsec
end

local function text_on_disk(path)
    local file = not util.not_a_file(path) and io.open(path, "rb")
    if not file then
        return nil
    end
    local text = file:read("*a")
    file:close()
    return text
end

local function lines_of(text)
    local lines = vim.split((text:gsub("\r\n", "\n")), "\n", { plain = true })
    if #lines > 1 and lines[#lines] == "" then
        table.remove(lines)
    end
    return lines
end

local function set_conflict(buf, conflict)
    local state = known[buf]
    if state and conflict == "changed" then
        state.unanswered = true
    end
    if state and state.conflict ~= conflict then
        state.conflict = conflict
        require("pi.rescue").soon() -- the copy of the user's text knows what it is compared with
        require("pi.statusline").titles()
        require("pi.statusline").redraw()
    end
end

local guard_write

-- The text of the buffer is that of the file in this state.
local function remember(buf, stat)
    if not is_file(buf) then
        known[buf] = nil
        return
    end
    known[buf] = known[buf] or {}
    known[buf].base = stat or false
    known[buf].hash = nil
    known[buf].missing = 0
    known[buf].kept, known[buf].unlike, known[buf].reason = nil, nil, nil
    known[buf].unanswered = nil
    known[buf].reads = (known[buf].reads or 0) + 1
    if stat and vim.b[buf].pi_adopted then -- after :file there may still be no file
        vim.b[buf].pi_adopted = nil
        vim.bo[buf].buftype = ""
    end
    set_conflict(buf, nil)
    guard_write(buf)
end

local function has_text_of(buf, path, stat)
    local text = stat.type == "file" and stat.size < LARGE and text_on_disk(path) or nil
    return text ~= nil and vim.deep_equal(lines_of(text), api.nvim_buf_get_lines(buf, 0, -1, false))
end

-- For a buffer that got its name or its text in some other way than by reading it.
local function compare(buf)
    if not is_file(buf) then
        known[buf] = nil
        return
    end
    local path = api.nvim_buf_get_name(buf)
    local stat = vim.uv.fs_stat(path)
    local state = known[buf]
    if not stat or has_text_of(buf, path, stat) then
        remember(buf, stat)
    elseif state and same(stat, state.base) then
        guard_write(buf)
    else
        known[buf] = { base = false, missing = 0, unlike = true, reads = 0 }
        guard_write(buf)
    end
end

-- Writing -----------------------------------------------------------------------

local IN_MEMORY = 64 * 1024 * 1024

-- What the system says after "Can't open file for writing: ", for reading
local REASONS = {
    { "no space", "The disk is full" },
    { "quota", "The disk is full" },
    { "read%-only file system", "This disk is read-only" },
    { "is a directory", "A folder has this name" },
    { "not a directory", "Part of its path is a file, not a folder" },
    { "name too long", "Its name is too long" },
    { "too many symbolic links", "Its links lead in a circle" },
    { "text file is busy", "It is a program that is running" },
    { "too many open files", "Too many files are open" },
    { "operation not permitted", "The system does not let anyone write there" },
}

-- Why a link leads to no file, if that is the reason.
local function broken_link(path)
    local link = path and vim.uv.fs_lstat(path)
    if not link or link.type ~= "link" then
        return nil
    end
    local stat, _, code = vim.uv.fs_stat(path)
    if stat or code == "EACCES" then
        return nil
    elseif code == "ELOOP" then
        return "Its links lead in a circle"
    elseif code == "ENOTDIR" then
        return "It is a link through a file, not a folder"
    end
    for _ = 1, 40 do
        local target = vim.uv.fs_readlink(path)
        if not target then
            break
        end
        -- Not normalized: ".." after a link is for the system to resolve
        path = target:sub(1, 1) == "/" and target or vim.fs.dirname(path) .. "/" .. target
    end
    return not vim.uv.fs_stat(vim.fs.dirname(path)) and "It is a link into a folder that is missing" or nil
end

local function plain_reason(problem, path)
    if problem:find("E514") or problem:find("ENOSPC") or problem:find("E667") then
        return "The disk is full"
    end
    local lower = problem:lower()
    for _, reason in ipairs(REASONS) do
        if lower:find(reason[1]) then
            return reason[2]
        end
    end
    local link = broken_link(path)
    if link then
        return link
    end
    if problem:find("E505") or problem:find("E166") or problem:find("EACCES") or lower:find("permission denied") then
        local new = path and not vim.uv.fs_lstat(path)
        return new and "No permission to write in this folder" or "No permission to write this file"
    elseif lower:find("no such file or directory") then
        return "Its folder is missing"
    end
    local said = util.plain_error(problem):gsub("^Can't open file for writing: ", "")
    return said:sub(1, 1):upper() .. said:sub(2)
end

-- `name`: when it was to be saved under another name than its own
local function failed(buf, problem, name)
    local reason = plain_reason(problem, name and vim.fs.abspath(name) or api.nvim_buf_get_name(buf))
    local state = known[buf]
    if state and not name then
        state.reason = reason
        set_conflict(buf, nil)
        set_conflict(buf, "failed")
    end
    if not vim.startswith(reason, "Neovim") then
        reason = reason:sub(1, 1):lower() .. reason:sub(2)
    end
    util.error(("%s is not saved: %s"):format(name and util.relative(name) or vim.fs.basename(api.nvim_buf_get_name(buf)), reason))
end

-- Puts the old bytes back after a write that broke off. Returns whether they are there.
local function put_back(path, bytes)
    if text_on_disk(path) == bytes then
        return true
    end
    local file = io.open(path, "wb")
    if file then
        file:write(bytes)
        file:close()
    end
    return text_on_disk(path) == bytes
end

local UNICODE = { [""] = true, ["utf-8"] = true, ["ucs-2"] = true, ["ucs-2le"] = true, ["ucs-4"] = true, ["ucs-4le"] = true, ["utf-16"] = true, ["utf-16le"] = true }

-- The letters that this encoding does not have, each once.
local function lost_letters(buf, encoding)
    local lost, seen = {}, {}
    if UNICODE[encoding] and not encoding:find("^ucs%-2") then
        return lost
    end
    local function survives(text)
        local there = vim.iconv(text, "utf-8", encoding)
        return there ~= nil and vim.iconv(there, encoding, "utf-8") == text
    end
    for _, line in ipairs(api.nvim_buf_get_lines(buf, 0, -1, false)) do
        if line:find("[\128-\255]") and not survives(line) then
            for _, letter in ipairs(vim.fn.split(util.no_nul(line), "\\zs")) do
                if not seen[letter] and letter:find("[\128-\255]") then
                    seen[letter] = true
                    if not survives(letter) then
                        lost[#lost + 1] = letter
                    end
                end
            end
        end
    end
    return lost
end

-- Neovim would write another letter without a word. Returns whether to go on.
local function ask_about_letters(buf, path, encoding)
    local lost = lost_letters(buf, encoding)
    if #lost == 0 then
        return true
    end
    local shown = table.concat(vim.list_slice(lost, 1, 5), " ") .. (#lost > 5 and (" and %d more"):format(#lost - 5) or "")
    local answer = require("pi.ask").ask({
        title = "Save " .. vim.fs.basename(path) .. " as UTF-8?",
        lines = { { { ("%s can't be saved as %s, the encoding of this file."):format(shown, encoding), "PiMuted" } } },
        buttons = { { "u", "Save as UTF-8" }, { "n", "Cancel" } },
        cancel = "n",
    })
    if answer ~= "u" then
        util.say("Not saved")
        return false
    end
    vim.bo[buf].fileencoding = "utf-8"
    return true
end

-- Neovim's own way to write, for a file with this path. What was there before is
-- put back when it fails. Returns whether it is written, why not, and whether the
-- old file is whole.
local function write_file(path, command)
    local before = vim.uv.fs_stat(path)
    local bytes
    if before and before.type == "file" then
        if before.size <= IN_MEMORY then
            bytes = text_on_disk(path)
        else
            -- Neovim keeps the old text in our folder, but goes on without when it cannot
            local disk = vim.uv.fs_statfs(vim.o.backupdir)
            if disk and disk.bavail * disk.bsize < before.size * 1.05 then
                return false, "ENOSPC", true
            end
        end
    end
    local ok, problem = pcall(command)
    if ok then
        return true, nil, true
    end
    local whole = not bytes or put_back(path, bytes)
    if not before then
        local left = vim.uv.fs_lstat(path)
        if left and left.type == "file" then
            os.remove(path) -- the beginning of a new file
        end
    end
    return false, tostring(problem), whole
end

-- The bytes that a :write of the whole buffer leaves on disk, or of the lines
-- `part.first` to `part.last`, or (`part.after`) what it adds to a file.
local function bytes_of(buf, arguments, part)
    local o = vim.bo[buf]
    local binary = o.binary or arguments:find("++bin", 1, true) ~= nil
    local encoding = arguments:match("%+%+enc=(%S+)") or o.fileencoding
    local format = arguments:match("%+%+ff=(%S+)") or arguments:match("%+%+fileformat=(%S+)") or (binary and "unix") or o.fileformat
    local lines = api.nvim_buf_get_lines(buf, 0, -1, false)
    if #lines == 1 and lines[1] == "" and vim.uv.fs_stat(api.nvim_buf_get_name(buf)).size == 0 then
        return ""
    end
    local line_end = format == "dos" and "\r\n" or format == "mac" and "\r" or "\n"
    local ends = o.endofline or (o.fixendofline and not binary)
    if part then
        ends = ends or part.last < #lines
        lines = vim.list_slice(lines, part.first, part.last)
    end
    if ends then
        lines[#lines + 1] = ""
    end
    local text = table.concat(lines, line_end)
    local bomb = o.bomb and not (part and part.after)
    if binary or encoding == "" or encoding == "utf-8" then
        return (bomb and not binary and "\239\187\191" or "") .. text
    end
    local wide = encoding:find("^u[ct][sf]") ~= nil
    if wide and not encoding:find("[lb]e$") then
        encoding = encoding .. "be"
    end
    return vim.iconv((bomb and wide and "\239\187\191" or "") .. text, "utf-8", encoding)
end

local function holds(path, stat, bytes)
    if not bytes or stat.size ~= #bytes then
        return false
    end
    -- Without permission to read it, its size has to do
    return stat.size >= LARGE or not vim.uv.fs_access(path, "R") or text_on_disk(path) == bytes
end

-- The state of the file after our :write, or false when it holds something else by
-- now: a program that watches may rewrite it at once. First the state, then the text:
-- what is written later shows by the state.
local function state_written(buf, path, arguments)
    local stat = vim.uv.fs_stat(path)
    if not stat or stat.type ~= "file" then
        return stat or false
    end
    if stat.size >= LARGE then
        local o = vim.bo[buf]
        local plain = (o.fileencoding == "" or o.fileencoding == "utf-8") and o.fileformat == "unix" and not o.bomb and arguments == ""
        if not plain then
            return stat
        end
        -- This counts a last line end only if it is written
        return stat.size == api.nvim_buf_get_offset(buf, api.nvim_buf_line_count(buf)) and stat
    end
    local ok, bytes = pcall(bytes_of, buf, arguments)
    return ok and holds(path, stat, bytes) and stat
end

local written = {} -- buf -> what state_written said, for BufWritePost

local function say_damaged()
    util.error("The file on disk is damaged. Make room and save again before you quit")
end

-- Asks before it makes the folder of a file that is to be written. `again`: it was
-- there when the file was opened, so it is made without a question.
-- Returns whether to go on, and the folder that was made.
local function make_folder(buf, path, again, name)
    local folder = vim.fs.dirname(path)
    if vim.uv.fs_stat(folder) then
        return true
    end
    -- No question when the answer would not help
    local above = folder
    while not vim.uv.fs_lstat(above) and above ~= vim.fs.dirname(above) do
        above = vim.fs.dirname(above)
    end
    local stat = vim.uv.fs_stat(above)
    if not stat or stat.type ~= "directory" then
        failed(buf, stat and "not a directory" or "no such file or directory", name)
        return false
    elseif not vim.uv.fs_access(above, "W") then
        failed(buf, "EACCES", name)
        return false
    end
    if not again then
        local answer = require("pi.ask").ask({
            title = "Make the folder " .. util.relative(folder) .. "?",
            lines = { { { vim.fs.basename(path) .. " is to be saved there.", "PiMuted" } } },
            buttons = { { "m", "Make and save" }, { "n", "Cancel" } },
            cancel = "n",
        })
        if answer ~= "m" then
            util.say("Not saved")
            return false
        end
    end
    local there, problem = pcall(vim.fn.mkdir, folder, "p")
    if not there or vim.fn.isdirectory(folder) == 0 then
        failed(buf, tostring(problem), name)
        return false
    end
    return true, folder
end

local function write_over(buf, arguments)
    if vim.b[buf].pi_adopted then
        vim.b[buf].pi_adopted = nil
        vim.bo[buf].buftype = ""
    end
    local path = api.nvim_buf_get_name(buf)
    local again = known[buf] and known[buf].base and true or false
    local go_on, made = make_folder(buf, path, again)
    if not go_on then
        vim.bo[buf].modified = true
        return
    end
    api.nvim_exec_autocmds("BufWritePre", { buffer = buf, modeline = false })
    -- Killed in the middle, Neovim leaves half a file: the user's text is in the copy
    pcall(require("pi.rescue").save, buf)
    local before = vim.uv.fs_stat(path)
    local ok, problem, whole = write_file(path, function()
        vim.cmd("noautocmd silent write!" .. arguments)
        assert(not vim.bo[buf].modified, "Neovim gave no reason")
    end)
    if not ok then
        vim.bo[buf].modified = true
        if known[buf] and same(before, known[buf].base) then
            -- What stands there now is from this attempt, not from outside
            known[buf].base = vim.uv.fs_stat(path) or false
            known[buf].unanswered = nil -- the user said Overwrite
        end
        if not known[buf] or not known[buf].base then
            M.not_asked_by_neovim(buf)
        end
        failed(buf, problem)
        if not whole then
            say_damaged()
        end
        return
    end
    written[buf] = state_written(buf, path, arguments)
    api.nvim_exec_autocmds("BufWritePost", { buffer = buf, modeline = false })
    if written[buf] == false then
        M.look(buf)
    end
    written[buf] = nil
    if made and again then
        util.say("Saved. Made the folder " .. util.relative(made) .. " again")
    end
end

-- Whether this file holds a text that the user has not seen: nil, "changed", "other" or
-- "unreadable".
local function unseen(buf)
    local state, path = known[buf], api.nvim_buf_get_name(buf)
    local stat = vim.uv.fs_stat(path)
    if not stat or stat.type ~= "file" then
        return nil
    end
    local readable = vim.uv.fs_access(path, "R")
    if not state then
        return not readable and "unreadable" or nil
    elseif state.conflict ~= "changed" and (same(stat, state.base) or has_text_of(buf, path, stat)) then
        return nil
    end
    return not readable and "unreadable" or state.unlike and "other" or "changed"
end

local UNSEEN = {
    changed = "It changed on disk since you opened it.",
    other = "It holds another text than this one.",
    unreadable = "You can't see what is in it: no permission to read it.",
}

-- Returns whether to write over it.
local function ask_to_overwrite(buf, name)
    local why = unseen(buf)
    if not why then
        return true
    end
    local buttons = { { "o", "Overwrite" }, { "d", "Diff" }, { "n", "Cancel" } }
    if why == "unreadable" then
        table.remove(buttons, 2)
    end
    local answer = require("pi.ask").ask({
        title = "Overwrite " .. vim.fs.basename(name) .. "?",
        lines = { { { UNSEEN[why], "PiMuted" } } },
        buttons = buttons,
        cancel = "n",
    })
    if answer == "d" then
        vim.schedule(M.diff)
    end
    return answer == "o"
end

-- What to say when Neovim does not write a read-only file. `name`: the file, where
-- Neovim says it. With :wa it need not be the one the user looks at.
function M.why_locked(name)
    local path = name and util.canonical(vim.fs.abspath(name))
    local why
    for _, buf in ipairs(api.nvim_list_bufs()) do
        local concerned = is_file(buf) and (buf == api.nvim_get_current_buf() or (vim.bo[buf].modified and vim.bo[buf].readonly))
        if path then
            concerned = is_file(buf) and util.canonical(api.nvim_buf_get_name(buf)) == path
        end
        why = why or (concerned and unseen(buf)) or nil
    end
    if why == "unreadable" then
        return "This file is read-only and can't be read. :w! asks first"
    elseif why then
        return "This file is read-only and changed on disk. :w! asks first"
    end
    return "This file is read-only. :w! writes it anyway"
end

local look_before_writing

-- Buffers that this very command gave a name: ":saveas! there" means that file, as
-- ":w! there" does.
local naming = {}

-- To a file that is not its own, or only a part of the text, or after what is there.
local function write_elsewhere(buf, event, arguments, range)
    local path = util.canonical(vim.fs.abspath(event.match))
    local own = util.canonical(api.nvim_buf_get_name(buf)) == path
    local name = util.relative(path)
    -- "!" for its own file: Neovim would put a question of its own, and ours is already answered
    local command = ("noautocmd %swrite%s%s %s%s"):format(range or "", (own or vim.v.cmdbang == 1) and "!" or "", arguments,
        event.event == "FileAppendCmd" and ">> " or "", vim.fn.fnameescape(event.file))
    local after = event.event == "FileAppendCmd"
    local before, old, seen, part = nil, nil, true, nil
    if own and not known[buf] then
        compare(buf) -- just opened, perhaps without permission to read it
    end
    if own and known[buf] then
        if not after then
            look_before_writing(buf, api.nvim_buf_get_name(buf))
            if not ask_to_overwrite(buf, event.match) then
                return
            end
        end
        before = vim.uv.fs_stat(path)
        -- What the user adds to a text that they have not seen does not make it known
        seen = not after or not before or (same(before, known[buf].base) and not known[buf].unanswered)
        old = after and before and before.size < LARGE and text_on_disk(path) or ""
        part = { first = vim.fn.line("'["), last = vim.fn.line("']"), after = after and before ~= nil }
    end
    local ok, whole = make_folder(buf, path, false, name), true
    if ok then
        local problem
        ok, problem, whole = write_file(path, function()
            vim.cmd(command)
        end)
        if not ok then
            failed(buf, problem, name)
            if not whole then
                say_damaged()
            end
        end
    end
    if part and known[buf] and seen and ok then
        -- The user's own doing, no change from outside. But the file has not all of their text:
        -- a later change is not read in by itself.
        local stat = vim.uv.fs_stat(path)
        local good, added = pcall(bytes_of, buf, arguments, part)
        local ours = false
        if good and added and stat then
            if after and before and old == "" and before.size > 0 then
                ours = stat.size == before.size + #added -- too large to compare, or not readable
            else
                ours = holds(path, stat, old .. added)
            end
        end
        local state = known[buf]
        state.base, state.hash, state.kept, state.unlike = ours and stat or false, nil, nil, true
        state.unanswered = nil
        set_conflict(buf, nil)
        if not ours then
            M.look(buf)
        end
    elseif part and known[buf] and seen and whole then
        known[buf].base = vim.uv.fs_stat(path) or false
        known[buf].hash = nil
    end
    if not ok and not vim.bo[buf].modified then
        -- Neovim takes it for written: :wq would quit
        vim.bo[buf].modified = true
        vim.schedule(function()
            if api.nvim_buf_is_valid(buf) then
                vim.bo[buf].modified = false
            end
        end)
    end
end

-- The file may have changed since the last look, or this very moment.
look_before_writing = function(buf, path)
    local state, stat = known[buf], vim.uv.fs_stat(path)
    if state and stat and stat.type == "directory" then
        set_conflict(buf, "folder")
        return
    end
    if not state or not stat then
        return
    elseif same(stat, state.base) then
        if state.unanswered then
            set_conflict(buf, "changed") -- it was away for a while
        end
        return
    end
    if not has_text_of(buf, path, stat) then
        state.kept = nil
        set_conflict(buf, "changed")
    else
        state.unanswered = nil
        if state.conflict == "changed" then
            set_conflict(buf, nil)
        end
    end
    state.base = stat
    state.hash = nil
end

-- Every whole :w of a file comes here, so that the question about a file that
-- changed is ours and not Neovim's own warning.
guard_write = function(buf)
    api.nvim_clear_autocmds({ group = write_group, buffer = buf })
    api.nvim_create_autocmd({ "FileWriteCmd", "FileAppendCmd" }, {
        group = write_group,
        buffer = buf,
        nested = true,
        callback = function(event)
            write_elsewhere(buf, event, vim.v.cmdarg, vim.fn.line("'[") .. "," .. vim.fn.line("']"))
        end,
    })
    api.nvim_create_autocmd("BufWriteCmd", {
        group = write_group,
        buffer = buf,
        nested = true,
        callback = function(event)
            local arguments = vim.v.cmdarg
            local path = api.nvim_buf_get_name(buf)
            if vim.bo[buf].buftype == "acwrite" and not is_file(buf) then
                return true -- it became something else, such as a folder
            elseif not is_file(buf) or (event.match ~= path and util.canonical(event.match) ~= util.canonical(path)) then
                write_elsewhere(buf, event, arguments)
                return
            end
            if not known[buf] then -- it had no name until now
                if unseen(buf) then -- or it was opened without permission to read it
                    compare(buf)
                else
                    known[buf] = { base = vim.uv.fs_stat(path) or false, missing = 0, reads = 0 }
                end
            end
            -- A read-only file comes here only with !: Neovim refuses it before (E45, E505).
            -- With :wa! it does not say so, v:cmdbang is 0.
            look_before_writing(buf, path)
            local state = known[buf]
            if state and state.conflict == "folder" then
                util.error(vim.fs.basename(path) .. " is not saved: a folder has this name now. :w with another name saves it")
                return
            end
            -- With ! too: it says "I know", and the user does not
            if state and state.conflict == "changed" and not naming[buf] and not ask_to_overwrite(buf, event.match) then
                return
            end
            local encoding = arguments:match("%+%+enc=(%S+)")
            if ask_about_letters(buf, path, encoding or vim.bo[buf].fileencoding) then
                if encoding and vim.bo[buf].fileencoding == "utf-8" and #lost_letters(buf, encoding) > 0 then
                    arguments = arguments:gsub("%s*%+%+enc=%S+", "")
                end
                write_over(buf, arguments)
            end
        end,
    })
end

-- Whether a :w would put a question, or fail for a reason that is known before. Answers
-- that reason.
local function why_not_saved(buf)
    local path = api.nvim_buf_get_name(buf)
    look_before_writing(buf, path)
    local conflict = known[buf] and known[buf].conflict
    local why = unseen(buf)
    if why == "unreadable" then
        return "can't be read"
    elseif conflict == "folder" then
        return "is a folder on disk now"
    elseif conflict == "deleted" or (known[buf] and known[buf].base and not vim.uv.fs_stat(path)) then
        return "was deleted on disk"
    elseif why or conflict == "changed" then
        return "changed on disk"
    elseif vim.bo[buf].readonly then
        return "is read-only"
    elseif not vim.uv.fs_stat(vim.fs.dirname(path)) then
        return "is in a folder that is missing"
    elseif #lost_letters(buf, vim.bo[buf].fileencoding) > 0 then
        return "has letters that its encoding does not have"
    end
end

-- Saves every changed file in these folders without a question. When one can't be saved so,
-- none is. Answers why not, a text for each such file.
function M.save_all_in(folders)
    folders = vim.tbl_map(function(folder)
        return util.canonical(folder .. "/x"):sub(1, -2)
    end, folders)
    local function in_them(buf)
        local path = util.canonical(api.nvim_buf_get_name(buf))
        return vim.iter(folders):any(function(folder)
            return vim.startswith(path, folder)
        end)
    end
    local buffers, problems = {}, {}
    for _, buf in ipairs(api.nvim_list_bufs()) do
        if is_file(buf) and vim.bo[buf].modified and in_them(buf) then
            buffers[#buffers + 1] = buf
            local why = why_not_saved(buf)
            if why then
                problems[#problems + 1] = util.relative(api.nvim_buf_get_name(buf)) .. " " .. why
            end
        end
    end
    for _, buf in ipairs(#problems == 0 and buffers or {}) do
        local ok, problem = pcall(api.nvim_buf_call, buf, function()
            vim.cmd("silent write")
        end)
        if api.nvim_buf_is_valid(buf) and vim.bo[buf].modified then
            local why = ok and known[buf] and known[buf].reason or not ok and util.plain_error(problem)
            problems[#problems + 1] = util.relative(api.nvim_buf_get_name(buf)) .. " is not saved" .. (why and ": " .. why or "")
        end
    end
    return problems
end

-- For a buffer whose name was changed under it (a rename in the file viewer).
-- Neovim would refuse the next :w ("File exists") before asking any autocommand,
-- but not for "acwrite".
-- What is known of its text stays as it was (`before`, from M.state): the file with
-- the new name is its own only if it is that same file, unchanged.
function M.adopt(buf, before)
    known[buf] = before or { base = false, unlike = true }
    known[buf].missing = 0
    vim.b[buf].pi_adopted = true
    vim.bo[buf].buftype = "acwrite"
    guard_write(buf)
end

function M.state(buf)
    return known[buf]
end

-- Neovim asks about a new file that somebody else makes too ("W13 … created after
-- editing started"), without any event before it, and the next key answers. It asks
-- only about buffers with an empty 'buftype': until its first :w it is "acwrite".
function M.not_asked_by_neovim(buf)
    if vim.bo[buf].buftype == "" then
        vim.b[buf].pi_adopted = true
        vim.bo[buf].buftype = "acwrite"
    end
end

-- What the text of this buffer comes from, for a copy of it that outlives Neovim:
-- { size, ino, dev, sec, nsec, hash }, false for no file, nil when it is not known or
-- the user has not yet answered about a change.
function M.origin(buf)
    local state = known[buf]
    if not state or state.unanswered or state.conflict == "folder" or state.base == nil then
        return nil
    elseif not state.base then
        return false
    end
    local base = state.base
    if state.hash == nil then
        local path = api.nvim_buf_get_name(buf)
        local small = base.type == "file" and base.size < LARGE and same(vim.uv.fs_stat(path), base)
        local text = small and text_on_disk(path)
        state.hash = text and same(vim.uv.fs_stat(path), base) and vim.fn.sha256(text) or false
    end
    return { size = base.size, ino = base.ino, dev = base.dev, sec = base.mtime.sec, nsec = base.mtime.nsec, hash = state.hash or nil }
end

-- For a text brought back from a copy: anything else on the disk than what it came
-- from is a change the user has to be asked about.
function M.came_from(buf, origin)
    local state, path = known[buf], api.nvim_buf_get_name(buf)
    if not state or path == "" or state.conflict == "changed" then
        return
    end
    local stat = vim.uv.fs_stat(path)
    state.base, state.hash, state.kept, state.unanswered = stat or false, nil, nil, nil
    if not stat then
        set_conflict(buf, origin and "deleted" or nil)
        return
    elseif stat.type == "directory" then
        set_conflict(buf, "folder")
        return
    end
    local function same_text()
        local text = origin.hash and stat.size == origin.size and text_on_disk(path)
        return text and vim.fn.sha256(text) == origin.hash
    end
    local unchanged = origin and ((stat.size == origin.size and stat.ino == origin.ino and stat.dev == origin.dev
        and stat.mtime.sec == origin.sec and stat.mtime.nsec == origin.nsec) or same_text())
    if not unchanged and not has_text_of(buf, path, stat) then
        guard_write(buf)
        set_conflict(buf, "changed")
    end
end

-- Reloading ---------------------------------------------------------------------

-- Where line `lnum` of the old text is in the new one.
local function follow(hunks, lnum)
    local shift = 0
    for _, hunk in ipairs(hunks) do
        local old_start, old_count, new_start, new_count = unpack(hunk)
        if old_count == 0 then
            if lnum <= old_start then
                break
            end
            shift = shift + new_count
        elseif lnum >= old_start + old_count then
            shift = shift + new_count - old_count
        elseif lnum >= old_start then
            return math.max(1, new_start + math.min(lnum - old_start, math.max(new_count - 1, 0)))
        else
            break
        end
    end
    return lnum + shift
end

local reloading = nil -- the buffer that Neovim may read again now

local function reload(buf, force)
    local path = api.nvim_buf_get_name(buf)
    local stat = vim.uv.fs_stat(path)
    if not stat or stat.type ~= "file" or not vim.uv.fs_access(path, "R") then
        -- Neovim would empty the buffer
        util.error("Cannot read " .. util.relative(path) .. ". The text stays as it is")
        return
    end
    local windows = vim.fn.win_findbuf(buf)
    local before, views = nil, {}
    if #windows > 0 then
        before = api.nvim_buf_get_lines(buf, 0, -1, false)
        for _, win in ipairs(windows) do
            views[win] = api.nvim_win_call(win, vim.fn.winsaveview)
        end
    end
    local reads = known[buf].reads
    local function was_read()
        return known[buf] and known[buf].reads ~= reads
    end
    -- checktime reads it in the old encoding, which may be another one now
    local encoding = vim.bo[buf].fileencoding
    if not force and (encoding == "" or encoding == "utf-8") then
        reloading = buf
        pcall(vim.cmd, ("silent! checktime %d"):format(buf))
        reloading = nil
    end
    if not was_read() then
        -- Neovim sees no change when size and time are the same
        local ok, problem = pcall(api.nvim_buf_call, buf, function()
            vim.cmd("silent keepjumps edit!")
        end)
        if not ok then
            util.error(util.plain_error(problem))
        end
    end
    if not before then
        return
    end
    local after = api.nvim_buf_get_lines(buf, 0, -1, false)
    local old, new = table.concat(before, "\n") .. "\n", table.concat(after, "\n") .. "\n"
    local hunks = {}
    if #old < LARGE and #new < LARGE then
        hunks = vim.text.diff(old, new, { result_type = "indices", algorithm = "histogram" })
    end
    for win, view in pairs(views) do
        if api.nvim_win_is_valid(win) and api.nvim_win_get_buf(win) == buf then
            local lnum = math.max(1, math.min(follow(hunks, view.lnum), #after))
            view.topline = math.max(1, lnum - (view.lnum - view.topline))
            view.lnum = lnum
            api.nvim_win_call(win, function()
                vim.fn.winrestview(view)
            end)
        end
    end
end

-- Looking -------------------------------------------------------------------------

-- While an autocommand runs (a question about a :w is still open, for instance) no
-- event reaches us: Neovim would ask itself instead of leaving it to us.
local function calm(buf)
    if vim.fn.state("x") ~= "" or require("pi.ask").open then
        return false
    end
    local mode = api.nvim_get_mode().mode:sub(1, 1)
    return mode == "n" or (mode == "i" and buf ~= api.nvim_get_current_buf())
end

local function found(buf, path, stat)
    local state = known[buf]
    if not state or not is_file(buf) or api.nvim_buf_get_name(buf) ~= path then
        return
    end
    if not stat then
        if state.base then
            -- Programs that write a new file and move it over the old one leave a gap
            state.missing = (state.missing or 0) + 1
            if state.missing >= 2 and state.kept ~= "deleted" and state.conflict ~= "failed" then
                set_conflict(buf, "deleted")
            end
        end
        return
    end
    state.missing = 0
    if stat.type == "directory" then
        set_conflict(buf, "folder")
        return
    end
    if same(stat, state.base) then
        if state.conflict == "deleted" or state.conflict == "folder" then
            set_conflict(buf, nil)
        end
        if state.kept == "deleted" then
            state.kept = nil -- it is back
        end
        if state.unanswered then
            set_conflict(buf, "changed")
        end
        return
    end
    if not calm(buf) then
        return -- the next round sees it again
    end
    if not vim.bo[buf].modified and not state.unlike then
        -- Without permission to read it, the text stays; :w would ask
        if stat.type == "file" and vim.uv.fs_access(path, "R") then
            reload(buf)
        end
        return
    end
    local equal = has_text_of(buf, path, stat)
    state.base = stat
    state.hash = nil
    state.kept = nil
    guard_write(buf)
    if equal then
        vim.bo[buf].modified = false
        state.unlike, state.unanswered = nil, nil
        set_conflict(buf, nil)
        return
    end
    set_conflict(buf, "changed")
end

function M.look(buf)
    if not is_file(buf) then
        return
    end
    if not known[buf] then
        compare(buf)
    end
    local path = api.nvim_buf_get_name(buf)
    vim.uv.fs_stat(path, function(_, stat)
        local state = known[buf]
        if state and (not stat or not same(stat, state.base) or state.conflict == "deleted" or state.conflict == "folder" or state.kept == "deleted") then
            if stat or state.base then
                vim.schedule(function()
                    if api.nvim_buf_is_valid(buf) then
                        found(buf, path, stat)
                    end
                end)
            end
        end
    end)
end

local function tick()
    if #api.nvim_list_uis() == 0 then
        timer:stop()
        return
    end
    round = round + 1
    for _, buf in ipairs(api.nvim_list_bufs()) do
        if is_file(buf) and (round % HIDDEN_EVERY == 0 or #vim.fn.win_findbuf(buf) > 0) then
            M.look(buf)
        end
    end
end

-- Somebody looks at us again.
function M.awake()
    timer = timer or assert(vim.uv.new_timer())
    round = HIDDEN_EVERY - 1 -- everything at once the first time
    timer:start(20, TICK_MS, vim.schedule_wrap(tick))
end

-- The strip -----------------------------------------------------------------------

function M.has_strip(buf)
    return known[buf] ~= nil and known[buf].conflict ~= nil
end

local function button(name, label, key, wide)
    local text = "%#PiStripButton#%@v:lua.require'pi.disk'.click_" .. name .. "@ " .. label
    if wide then
        text = text .. "%#PiStripKey# Space " .. key
    end
    return text .. " %X%#PiStrip#"
end

local diff_tab = nil
local diff_mine, diff_other = nil, nil -- its two buffers

-- The first of them that fits, or the last. One cell stays free where it stretches.
local function widest(width, strips)
    for _, strip in ipairs(strips) do
        local text = strip:gsub("%%#.-#", ""):gsub("%%@.-@", ""):gsub("%%X", ""):gsub("%%=", " "):gsub("%%%%", "%%")
        if util.width(text) <= width then
            return strip
        end
    end
    return strips[#strips]
end

function M.strip(buf, width)
    local state = known[buf]
    if not state or not state.conflict then
        return nil
    end
    local wide = width >= 82
    if state.conflict == "failed" then
        local function strip(reason, rest)
            return "%#PiStripMark# Not saved%#PiStrip#  " .. util.escape_status(reason) .. "%=" .. rest
        end
        return widest(width, {
            strip(state.reason, ":w tries again "),
            strip(util.cut(state.reason, math.max(0, width - 13)), ""),
        })
    end
    if state.conflict == "folder" then
        local mark = "%#PiStripMark# Now a folder%#PiStrip#"
        return widest(width, { mark .. "  :w with another name saves it ", mark .. "  :w other-name ", mark })
    end
    if state.conflict == "deleted" then
        local function strip(mark, hint, keep, keys)
            return "%#PiStripMark# " .. mark .. "%#PiStrip#" .. hint .. "%=" .. button("keep", keep, "dk", keys)
        end
        return widest(width, {
            strip("Deleted on disk", "  :w writes it again", "Keep mine", wide),
            strip("Deleted on disk", "  :w writes it again", "Keep mine"),
            strip("Deleted on disk", "", "Keep mine"),
            strip("Deleted", "", "Keep"),
        })
    end
    local open = diff_tab and api.nvim_tabpage_is_valid(diff_tab)
    local function strip(mark, close, keep, keys)
        return "%#PiStripMark# " .. mark .. "%#PiStrip#%="
            .. button("diff", open and close or "Diff", "dd", keys)
            .. button("reload", "Reload", "dr", keys)
            .. button("keep", keep, "dk", keys)
    end
    return widest(width, {
        strip("Changed on disk", "Close diff", "Keep mine", wide),
        strip("Changed on disk", "Close diff", "Keep mine"),
        strip("Changed", "Close diff", "Keep mine"),
        strip("Changed", "Close diff", "Keep"),
        strip("Changed", "Close", "Keep"),
    })
end

local function current_conflict()
    local buf = api.nvim_get_current_buf()
    local state = known[buf]
    if state and state.conflict then
        return buf, state
    end
    -- From the disk side of the diff
    local other = vim.b[buf].pi_disk_of
    if other and known[other] and known[other].conflict then
        return other, known[other]
    end
    util.say("This file did not change on disk")
end

local function close_diff()
    local tab = diff_tab
    diff_tab = nil
    pcall(api.nvim_del_augroup_by_name, "pi.diff")
    if not tab then
        return
    end
    -- The user's side may have gone to another tab, still coloured as a diff
    for _, win in ipairs(api.nvim_list_wins()) do
        if vim.wo[win].diff and (api.nvim_win_get_tabpage(win) == tab or api.nvim_win_get_buf(win) == diff_mine) then
            api.nvim_win_call(win, function()
                vim.cmd("diffoff")
                vim.wo.cursorlineopt = vim.go.cursorlineopt
            end)
        end
    end
    if api.nvim_tabpage_is_valid(tab) and #api.nvim_list_tabpages() > 1 then
        vim.cmd(("silent! tabclose! %d"):format(api.nvim_tabpage_get_number(tab)))
    end
    -- After :bd! the diff's tab is the last one: there only the disk side goes
    if diff_other and api.nvim_buf_is_valid(diff_other) then
        util.drop(diff_other)
    end
    diff_mine, diff_other = nil, nil
end

-- The user's text beside the one on disk, in a tab of its own. A second time: closed.
function M.diff()
    if diff_tab and api.nvim_tabpage_is_valid(diff_tab) then
        close_diff()
        return
    end
    local buf, state = current_conflict()
    if not buf or state.conflict ~= "changed" then
        return
    end
    local path = api.nvim_buf_get_name(buf)
    local text = text_on_disk(path)
    if not text then
        util.error("Cannot read " .. util.relative(path))
        return
    end
    vim.cmd("tab split")
    diff_tab = api.nvim_get_current_tabpage()
    api.nvim_win_set_buf(0, buf)
    local mine = api.nvim_get_current_win()
    local other = api.nvim_create_buf(false, true)
    api.nvim_buf_set_lines(other, 0, -1, false, lines_of(text))
    vim.bo[other].bufhidden = "wipe"
    diff_mine, diff_other = buf, other
    vim.b[other].pi_title = vim.fs.basename(path) .. " on disk"
    vim.b[other].pi_disk_of = buf
    vim.bo[other].modifiable = false
    vim.cmd(vim.o.columns >= 100 and "leftabove vsplit" or "leftabove split")
    api.nvim_win_set_buf(0, other)
    vim.bo[other].filetype = vim.bo[buf].filetype
    vim.keymap.set("n", "q", close_diff, { buffer = other, nowait = true, desc = "Close the diff" })
    vim.cmd.diffthis()
    vim.wo.cursorlineopt = "number" -- in a diff the rest would be underlined
    api.nvim_set_current_win(mine)
    vim.cmd.diffthis()
    vim.wo.cursorlineopt = "number"
    vim.cmd("silent! normal! gg]c")
    -- One side alone is no diff: with it goes the tab
    api.nvim_create_autocmd({ "WinClosed", "BufWinLeave", "BufEnter" }, {
        group = api.nvim_create_augroup("pi.diff", { clear = true }),
        callback = vim.schedule_wrap(function()
            local tab = diff_tab
            if not tab then
                return
            end
            local sides = 0
            if api.nvim_tabpage_is_valid(tab) then
                for _, win in ipairs(api.nvim_tabpage_list_wins(tab)) do
                    local shown = api.nvim_win_get_buf(win)
                    if shown == buf or shown == other then
                        sides = sides + 1
                    end
                end
            end
            if sides < 2 then
                close_diff()
            end
        end),
    })
    require("pi.statusline").titles()
end

function M.reload()
    local buf, state = current_conflict()
    if not buf then
        return
    end
    if state.conflict == "deleted" then
        util.say("The file is gone. :w writes it again")
        return
    elseif state.conflict == "failed" or state.conflict == "folder" then
        util.say("This file did not change on disk")
        return
    end
    close_diff()
    reload(buf, true)
end

function M.keep()
    local buf, state = current_conflict()
    if not buf then
        return
    end
    if state.conflict == "folder" then
        util.say("A folder has this name now. :w with another name saves the text")
        return
    end
    close_diff()
    if state.conflict == "changed" then
        state.unanswered = nil
    end
    state.kept = state.conflict -- about this the user has decided, not about what comes later
    set_conflict(buf, nil)
end

local function clicked(action)
    return function()
        local win = vim.fn.getmousepos().winid
        if api.nvim_win_is_valid(win) then
            api.nvim_set_current_win(win)
        end
        vim.schedule(action)
    end
end
M.click_diff = clicked(M.diff)
M.click_reload = clicked(M.reload)
M.click_keep = clicked(M.keep)

function M.setup()
    vim.o.undoreload = 100000
    local group = api.nvim_create_augroup("pi.disk", { clear = true })
    -- :e of a named pipe would wait for ever
    api.nvim_create_autocmd("BufNew", {
        group = group,
        callback = function(event)
            local path = api.nvim_buf_get_name(event.buf)
            local what = path ~= "" and not path:match("^%a+://") and util.not_a_file(path)
            if what then
                vim.bo[event.buf].buftype = "nofile"
                vim.schedule(function()
                    util.error(vim.fs.basename(path) .. " is " .. what .. ", not a file with text")
                end)
            end
        end,
    })
    -- The state before the reading: what changes while it is read is seen as a change
    local reading = {}
    api.nvim_create_autocmd("BufReadPre", {
        group = group,
        callback = function(event)
            reading[event.buf] = vim.uv.fs_stat(api.nvim_buf_get_name(event.buf))
        end,
    })
    api.nvim_create_autocmd("BufReadPost", {
        group = group,
        callback = function(event)
            local buf, stat = event.buf, reading[event.buf]
            reading[buf] = nil
            if not stat then
                compare(buf)
                return
            end
            remember(buf, stat)
            -- A file of bytes is not given a line end it did not have
            if not vim.bo[buf].endofline then
                for _, line in ipairs(api.nvim_buf_get_lines(buf, 0, -1, false)) do
                    if line:find("\0", 1, true) then
                        vim.bo[buf].fixendofline = false
                        break
                    end
                end
            end
        end,
    })
    api.nvim_create_autocmd("BufNewFile", {
        group = group,
        callback = function(event)
            remember(event.buf, nil)
            if is_file(event.buf) then
                M.not_asked_by_neovim(event.buf)
            end
        end,
    })
    api.nvim_create_autocmd("BufWritePost", {
        group = group,
        callback = function(event)
            local stat = written[event.buf]
            if stat == nil then
                stat = vim.uv.fs_stat(api.nvim_buf_get_name(event.buf))
            end
            remember(event.buf, stat)
        end,
    })
    api.nvim_create_autocmd("BufFilePost", {
        group = group,
        callback = function(event)
            compare(event.buf)
            naming[event.buf] = true
            vim.schedule(function()
                naming[event.buf] = nil
            end)
        end,
    })
    -- One without a name gets it with its first :w, and then loses its autocommands
    local function guard_unnamed(buf)
        if api.nvim_buf_is_valid(buf) and not known[buf] and not api.nvim_buf_get_name(buf):find("^%a+://") then
            guard_write(buf)
        end
    end
    vim.tbl_map(guard_unnamed, api.nvim_list_bufs())
    api.nvim_create_autocmd({ "BufNew", "BufEnter" }, {
        group = group,
        callback = function(event)
            guard_unnamed(event.buf)
            -- Where no file can be, Neovim says "read-only", and :w never got to us
            local buf = event.buf
            if event.event == "BufEnter" and vim.bo[buf].readonly and is_file(buf) and not vim.b[buf].pi_nowhere then
                local _, _, code = vim.uv.fs_stat(api.nvim_buf_get_name(buf))
                if code == "ENOTDIR" or code == "ELOOP" or code == "ENAMETOOLONG" then
                    vim.b[buf].pi_nowhere = true
                    vim.bo[buf].readonly = false
                end
            end
        end,
    })
    api.nvim_create_autocmd({ "BufUnload", "BufWipeout" }, {
        group = group,
        callback = function(event)
            known[event.buf] = nil
        end,
    })
    api.nvim_create_autocmd("BufEnter", {
        group = group,
        callback = function(event)
            if known[event.buf] then
                M.look(event.buf)
            end
        end,
    })
    api.nvim_create_autocmd("UIEnter", { group = group, callback = M.awake })
    -- Neovim checks by itself too (after :!, on focus, on entering). What to do about
    -- a change is decided here alone, without its questions: 'autoread' is off.
    api.nvim_create_autocmd("FileChangedShell", {
        group = group,
        callback = function(event)
            vim.v.fcs_choice = event.buf == reloading and "reload" or ""
            if event.buf == reloading then
                return
            end
            vim.schedule(function()
                if api.nvim_buf_is_valid(event.buf) then
                    M.look(event.buf)
                end
            end)
        end,
    })
end

return M
