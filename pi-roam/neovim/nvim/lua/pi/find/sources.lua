-- Where the finder's entries come from. A source is a table:
--   placeholder   what the empty prompt says
--   nothing       what the list says when nothing matches
--   empty         what it says when there is nothing at all
--   read(run)     gives entries: run.add(list), run.finish(problem),
--                 run.pause() inside a coroutine, run.process(command, …)
--   row(entry)    what a row shows, see find/init.lua
-- Which programs exist decides how it reads; plain Lua is always the last way.
local uv = vim.uv
local util = require("pi.util")
local M = {}

local function has(program)
    return vim.fn.executable(program) == 1
end

-- Folders nobody searches, for when no program knows the ignore files.
local SKIP = { [".git"] = true, node_modules = true, ["target"] = true, ["__pycache__"] = true, [".venv"] = true, dist = false }
local MOST_LINES = 10000

local function in_repository(folder)
    return vim.fs.find(".git", { path = folder, upward = true, limit = 1 })[1] ~= nil
end

-- A repository's own .git/config can name programs, and git starts them for a mere
-- list of files. A folder from somebody else must not run anything by being searched.
local GIT = { "git", "-c", "core.fsmonitor=false" }

local function git(...)
    return vim.list_extend(vim.list_extend({}, GIT), { ... })
end

-- git status compares files through the filters of the config. Those that the user set up
-- for all repositories (git-lfs) stay, the repository's own are turned off. Calls
-- use(options), or use(nil) when that is not possible.
local function without_filters(folder, use)
    vim.system(git("config", "--list", "--show-scope", "--name-only", "-z"), { cwd = folder, env = util.GIT_ENV }, function(result)
        if result.code ~= 0 then
            return use(nil)
        end
        local options, seen = {}, {}
        local parts = vim.split(result.stdout or "", "\0", { plain = true })
        for at = 1, #parts - 1, 2 do
            local name = parts[at + 1]:match("^filter%.(.*)%.[^.]*$")
            if name and (parts[at] == "local" or parts[at] == "worktree") and not seen[name] then
                if name:find("=", 1, true) then
                    return use(nil) -- git -c can't name it
                end
                seen[name] = true
                for _, setting in ipairs({ "clean=", "process=", "required=false" }) do
                    vim.list_extend(options, { "-c", "filter." .. name .. "." .. setting })
                end
            end
        end
        use(options)
    end)
end

-- Every file below the folder, breadth first, in small steps.
local function walk(folder, run, each)
    local queue, at, batch = { "" }, 1, {}
    while at <= #queue do
        local below = queue[at]
        at = at + 1
        local handle = uv.fs_scandir(folder .. "/" .. below)
        while handle do
            local name, kind = uv.fs_scandir_next(handle)
            if not name then
                break
            end
            if name:sub(1, 1) ~= "." and not name:find("\n", 1, true) then
                local path = below .. name
                if kind == "directory" then
                    if not SKIP[name] then
                        queue[#queue + 1] = path .. "/"
                    end
                elseif kind == "file" or kind == "link" and (uv.fs_stat(folder .. "/" .. path) or {}).type == "file" then
                    if each then
                        each(path)
                    else
                        batch[#batch + 1] = path
                        if #batch >= 500 then
                            run.add(batch)
                            batch = {}
                        end
                    end
                end
            end
            run.pause()
        end
    end
    run.add(batch)
end

-- Text that arrives in pieces, split at `mark`, handed on without the rest.
local function splitter(mark, use)
    local rest = ""
    return function(data)
        if data == nil then
            if rest ~= "" then
                use({ rest })
            end
            return
        end
        data = rest .. data
        local list, at = {}, 1
        while true do
            local place = data:find(mark, at, true)
            if not place then
                break
            end
            list[#list + 1] = data:sub(at, place - 1)
            at = place + 1
        end
        rest = data:sub(at)
        use(list)
    end
end

-- Which way files are listed here; the tests ask too.
function M.files_command(folder)
    if has("rg") then
        return { "rg", "--files", "--color=never", "--no-messages", "--null" }, "rg"
    elseif has("fd") then
        return { "fd", "--type=f", "--color=never", "--print0" }, "fd"
    elseif has("fdfind") then
        return { "fdfind", "--type=f", "--color=never", "--print0" }, "fd"
    elseif has("git") and in_repository(folder) then
        return git("ls-files", "--deduplicate", "--cached", "--others", "--exclude-standard", "-z"), "git"
    end
    return nil, "lua"
end

function M.text_command(folder, needle, exact_case)
    if has("rg") then
        return {
            "rg", "--no-heading", "--with-filename", "--line-number", "--column", "--color=never", "--no-messages", "--null",
            "--fixed-strings", "--max-columns=400", "--max-columns-preview", exact_case and "--case-sensitive" or "--ignore-case", "-e", needle, "--", "./",
        }, "rg"
    elseif has("git") and in_repository(folder) then
        local command = git("grep", "--no-color", "--no-textconv", "-I", "-n", "--column", "-z", "--untracked", "--fixed-strings")
        if not exact_case then
            command[#command + 1] = "--ignore-case"
        end
        return vim.list_extend(command, { "-e", needle }), "git"
    end
    return nil, "lua"
end

-- rg and fd leave dotfiles out; git does not.
local function is_hidden(path)
    return path:byte(1) == 46 or path:find("/.", 1, true) ~= nil
end

local function split_path(path)
    local folder, name = path:match("^(.*/)([^/]+)$")
    return folder or "", name or path
end

local function path_row(path)
    local folder = split_path(path)
    return { icon = require("pi.icons").kind(path), name = { #folder + 1, #path }, folder = { 1, #folder } }
end

function M.files()
    local folder = vim.fn.getcwd()
    local first = {}
    for _, path in ipairs(require("pi.recent").list()) do
        local shown = util.relative(path, folder)
        if #first < 200 and first[shown] == nil then
            first[#first + 1] = shown
            first[shown] = #first
        end
    end
    return {
        placeholder = "Find files",
        nothing = "No files match",
        empty = "No files here",
        first = first,
        read = function(run)
            local command, way = M.files_command(folder)
            if not command then
                run.steps(function()
                    walk(folder, run)
                    run.finish()
                end)
                return
            end
            local function add(list)
                if way == "git" then
                    list = vim.tbl_filter(function(path)
                        return not is_hidden(path)
                    end, list)
                elseif way == "fd" then
                    for nth, path in ipairs(list) do
                        list[nth] = (path:gsub("^%./", "")) -- some versions write it with --print0
                    end
                end
                run.add(list)
            end
            run.process(command, splitter("\0", add), function()
                run.finish()
            end)
        end,
        row = function(entry)
            return path_row(entry.text)
        end,
        target = function(entry)
            return { path = folder .. "/" .. entry.text }
        end,
    }
end

function M.recent()
    local folder = vim.fn.getcwd()
    local current = vim.api.nvim_buf_get_name(0)
    return {
        placeholder = "Recent files",
        nothing = "No recent files match",
        empty = "No recent files yet",
        keep_order = true,
        read = function(run)
            run.steps(function()
                local here, elsewhere = {}, {}
                for _, path in ipairs(require("pi.recent").list()) do
                    local stat = path ~= current and uv.fs_stat(path)
                    if stat and stat.type == "file" then
                        local entry = { text = util.relative(path, folder), path = path }
                        local list = vim.startswith(path, folder .. "/") and here or elsewhere
                        list[#list + 1] = entry
                    end
                    run.pause()
                end
                run.add(vim.list_extend(here, elsewhere))
                run.finish()
            end)
        end,
        row = function(entry)
            return path_row(entry.text)
        end,
        target = function(entry)
            return { path = entry.data.path }
        end,
    }
end

function M.buffers()
    local folder = vim.fn.getcwd()
    local current = vim.api.nvim_get_current_buf()
    return {
        placeholder = "Find open files",
        nothing = "No open files match",
        empty = "No other files are open",
        keep_order = true,
        read = function(run)
            local infos = vim.fn.getbufinfo({ buflisted = 1 })
            table.sort(infos, function(a, b)
                -- The current one comes last: the user wants another
                if (a.bufnr == current) ~= (b.bufnr == current) then
                    return b.bufnr == current
                end
                return a.lastused > b.lastused or (a.lastused == b.lastused and a.bufnr > b.bufnr)
            end)
            local entries = {}
            for _, info in ipairs(infos) do
                if info.name ~= "" or info.changed == 1 then
                    entries[#entries + 1] = {
                        text = info.name == "" and "No name" or util.relative(info.name, folder),
                        buf = info.bufnr,
                        changed = info.changed == 1,
                        current = info.bufnr == current,
                    }
                end
            end
            run.add(entries)
            run.finish()
        end,
        row = function(entry)
            local row = path_row(entry.text)
            row.note = entry.data.changed and "●" or entry.data.current and "this one" or nil
            row.note_group = entry.data.changed and "PiWarn" or "PiFaint"
            return row
        end,
        target = function(entry)
            return { buf = entry.data.buf }
        end,
    }
end

local STATUS = {
    M = { "modified", "PiMoved" }, T = { "modified", "PiMoved" }, A = { "new", "PiNew" }, ["?"] = { "new", "PiNew" },
    D = { "deleted", "PiGone" }, R = { "renamed", "PiMoved" }, C = { "copied", "PiMoved" }, U = { "conflict", "PiWarn" },
}

function M.changed()
    local folder = vim.fn.getcwd()
    return {
        placeholder = "Files changed in git",
        nothing = "No changed files match",
        empty = "Nothing changed in git",
        read = function(run)
            if not has("git") then
                return run.finish("git is not installed")
            elseif not in_repository(folder) then
                return run.finish("This folder is not in git")
            end
            -- Paths come from the top of the repository, and only this folder counts
            vim.system(git("rev-parse", "--show-toplevel"), { cwd = folder, env = util.GIT_ENV }, function(top)
                local root = (top.stdout or ""):gsub("\n$", "")
                local parts = {}
                without_filters(folder, function(options)
                    if not options then
                        return vim.schedule(function()
                            run.finish("git could not read this folder")
                        end)
                    end
                    -- A submodule has a config of its own: only its commit is compared, not its files
                    local command = vim.list_extend(git(), options)
                    vim.list_extend(command, { "--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=dirty", "--", "." })
                    run.process(command, splitter("\0", function(list)
                        vim.list_extend(parts, list)
                    end), vim.schedule_wrap(function(code)
                        local entries, at = {}, 1
                        while at <= #parts do
                            local state, path = parts[at]:sub(1, 2), parts[at]:sub(4)
                            local letter = state:find("U") and "U" or state:sub(2, 2) ~= " " and state:sub(2, 2) or state:sub(1, 1)
                            if state:find("[RC]") then
                                at = at + 1 -- the old name follows
                            end
                            local full = root .. "/" .. path
                            local real = uv.fs_realpath(folder) or folder
                            local shown = vim.startswith(full, real .. "/") and full:sub(#real + 2) or util.relative(full, folder)
                            entries[#entries + 1] = { text = shown, status = STATUS[letter] or STATUS.M }
                            at = at + 1
                        end
                        run.add(entries)
                        run.finish(code ~= 0 and "git could not read this folder" or nil)
                    end))
                end)
            end)
        end,
        row = function(entry)
            local row = path_row(entry.text)
            row.note, row.note_group = entry.data.status[1], entry.data.status[2]
            return row
        end,
        target = function(entry)
            return { path = folder .. "/" .. entry.text }
        end,
    }
end

function M.outline()
    local buf = vim.api.nvim_get_current_buf()
    return {
        placeholder = "Outline of " .. select(2, require("pi.statusline").names(buf)),
        nothing = "Nothing in this file matches",
        empty = "No functions, types or headings found here",
        keep_order = true,
        whole = true,
        read = function(run)
            run.steps(function()
                run.add(require("pi.find.outline").read(buf, run.pause))
                run.finish()
            end)
        end,
        start_at = vim.api.nvim_win_get_cursor(0)[1],
        row = function(entry, searching)
            return {
                indent = searching and 0 or entry.data.depth,
                name = { 1, #entry.text },
                after = entry.data.kind,
                note = tostring(entry.data.line),
                note_group = "PiFaint",
            }
        end,
        target = function(entry)
            return { buf = buf, line = entry.data.line, col = entry.data.col }
        end,
    }
end

-- Text in files. The program looks for the longest word; the rest of the query is
-- matched here, so that most letters need no new search.
function M.text()
    local folder = vim.fn.getcwd()
    local source
    local function parse(way)
        return function(list)
            local entries = {}
            for _, line in ipairs(list) do
                local path, number, column, text
                if way == "rg" then
                    path, number, column, text = line:match("^(%Z+)%z(%d+):(%d+):(.*)$")
                else
                    path, number, column, text = line:match("^(%Z+)%z(%d+)%z(%d+)%z(.*)$")
                end
                path = path and path:gsub("^%./", "")
                if path and not is_hidden(path) then
                    text = text:gsub("\r$", "")
                    local space = #text:match("^%s*")
                    entries[#entries + 1] = {
                        text = text:sub(space + 1, space + 400), path = path, line = tonumber(number), col = tonumber(column),
                    }
                end
            end
            return entries
        end
    end
    source = {
        placeholder = "Search in files",
        nothing = "No text matches",
        empty = "No text matches",
        waiting = "Type two letters to search in all files",
        mode = "lines",
        live = true,
        -- What to search for, and whether the running search covers it already
        needle = function(parsed)
            local longest = ""
            for _, word in ipairs(parsed.words) do
                if #word.text > #longest then
                    longest = word.text
                end
            end
            return vim.fn.strchars(longest) >= 2 and longest or nil
        end,
        read = function(run, needle, exact_case)
            local command, way = M.text_command(folder, needle, exact_case)
            local found = 0
            local function add(entries)
                found = found + #entries
                run.add(entries)
                if found >= MOST_LINES then
                    run.capped = true
                    run.stop()
                end
            end
            if command then
                local read = parse(way)
                run.process(command, splitter("\n", function(list)
                    add(read(list))
                end), function()
                    run.finish()
                end)
                return
            end
            run.steps(function()
                walk(folder, run, function(path)
                    if run.capped then
                        return
                    end
                    local stat = uv.fs_stat(folder .. "/" .. path)
                    local file = stat and stat.size < 2 * 1024 * 1024 and io.open(folder .. "/" .. path, "rb")
                    if not file then
                        return
                    end
                    local text = file:read("*a")
                    file:close()
                    if text:sub(1, 8000):find("\0", 1, true) then
                        return
                    end
                    local low = exact_case and text or text:lower()
                    local entries, line, at, start = {}, 1, 1, 1
                    local place = low:find(needle, 1, true)
                    while place do
                        -- Count lines up to the match
                        while true do
                            local ending = text:find("\n", at, true)
                            if not ending or ending >= place then
                                break
                            end
                            line, at = line + 1, ending + 1
                        end
                        start = at
                        local ending = text:find("\n", place, true) or #text + 1
                        local shown = text:sub(start, math.min(ending - 1, start + 2000)):gsub("\r$", "")
                        local space = #shown:match("^%s*")
                        entries[#entries + 1] = { text = shown:sub(space + 1, space + 400), path = path, line = line, col = place - start + 1 }
                        place = low:find(needle, ending, true)
                        if #entries % 50 == 0 then
                            run.pause()
                        end
                    end
                    add(entries)
                end)
                run.finish()
            end)
        end,
        row = function(entry)
            local folder_of, name = split_path(entry.data.path)
            return {
                icon = require("pi.icons").kind(name),
                place = name .. ":" .. entry.data.line,
                place_folder = folder_of,
                name = { 1, #entry.text },
                quiet = true,
            }
        end,
        target = function(entry)
            return { path = folder .. "/" .. entry.data.path, line = entry.data.line, col = entry.data.col }
        end,
    }
    return source
end

function M.keys()
    return {
        placeholder = "Find keys",
        nothing = "No keys match",
        empty = "No keys",
        keep_order = true,
        whole = true,
        no_preview = true,
        read = function(run)
            local entries = {}
            local function add(keys, about)
                for _, row in ipairs(util.key_rows(keys)) do
                    local group, run_it = about(row.first)
                    entries[#entries + 1] = {
                        text = row.desc .. "  " .. table.concat(row.names, ", "), desc = #row.desc, shown = row.names,
                        group = group, keys = run_it and keys[row.first][1] or nil,
                    }
                end
            end
            local list = require("pi.keys").list
            add(vim.tbl_map(function(key)
                return { key.key, nil, key.desc }
            end, list), function(nth)
                return list[nth].group, list[nth].modes:find("n") ~= nil
            end)
            add(require("pi.files.keys"), function()
                return "In the file viewer"
            end)
            add(require("pi.find.keys"), function()
                return "In the finder"
            end)
            add(require("pi.compile.keys"), function()
                return "In a command's output"
            end)
            run.add(entries)
            run.finish()
        end,
        row = function(entry)
            return {
                name = { 1, entry.data.desc },
                key = entry.data.shown,
                note = entry.data.group,
                note_group = "PiFaint",
            }
        end,
        target = function(entry)
            return { keys = entry.data.keys }
        end,
    }
end

return M
