local api = vim.api
local M = {}

-- For git: in a repository with parts missing it would fetch them, and the repository
-- itself may name the program that does it.
M.GIT_ENV = { GIT_ALLOW_PROTOCOL = "none", GIT_NO_LAZY_FETCH = "1" }

M.width = api.nvim_strwidth

-- Cuts at the end: "a long na…"
function M.cut(text, width)
    if M.width(text) <= width then
        return text
    elseif width < 1 then
        return ""
    end
    text = M.no_nul(text)
    local chars = vim.fn.strchars(text)
    local keep = math.min(chars, width - 1)
    local short = vim.fn.strcharpart(text, 0, keep)
    while keep > 0 and M.width(short) > width - 1 do
        keep = keep - 1
        short = vim.fn.strcharpart(text, 0, keep)
    end
    return short .. "…"
end

-- Cuts at the start: "…ng/folder/"
function M.cut_left(text, width)
    if M.width(text) <= width then
        return text
    elseif width < 1 then
        return ""
    end
    text = M.no_nul(text)
    local chars = vim.fn.strchars(text)
    local keep = math.min(chars, width - 1)
    local short = vim.fn.strcharpart(text, chars - keep)
    while keep > 0 and M.width(short) > width - 1 do
        keep = keep - 1
        short = vim.fn.strcharpart(text, chars - keep)
    end
    return "…" .. short
end

-- A folder's last parts, whole ones where that is possible: "…/api/".
function M.cut_folder(folder, width)
    if M.width(folder) <= width then
        return folder
    end
    local at = folder:find("/", 2, true)
    while at and at < #folder do
        if M.width(folder:sub(at)) < width then
            return "…" .. folder:sub(at)
        end
        at = folder:find("/", at + 1, true)
    end
    return M.cut_left(folder, width)
end

-- Seen from the working folder, or from home when it is elsewhere.
-- After a click that opened or closed something: the further clicks of the same double
-- or triple click were not meant for what is there now, and would select in it.
function M.end_click()
    local ns = vim.api.nvim_create_namespace("pi.end_click")
    vim.on_key(function(_, typed)
        if typed and typed ~= "" and vim.fn.keytrans(typed):find("^<[234]%-LeftMouse>$") then
            return ""
        end
    end, ns)
    vim.defer_fn(function()
        vim.on_key(nil, ns)
    end, vim.o.mousetime)
end

function M.relative(path, cwd)
    cwd = cwd or vim.fn.getcwd()
    if path == cwd then
        return "."
    end
    local prefix = cwd == "/" and "/" or cwd .. "/"
    if vim.startswith(path, prefix) then
        return path:sub(#prefix + 1)
    end
    return vim.fn.fnamemodify(path, ":~")
end

function M.short_home(path)
    return vim.startswith(path, "/") and vim.fn.fnamemodify(path, ":~") or path
end

-- Whether a buffer is a file's text. "acwrite" is one renamed in the file
-- viewer that was not saved since (see disk.adopt).
function M.is_file(buf)
    return api.nvim_buf_is_valid(buf) and (vim.bo[buf].buftype == "" or vim.b[buf].pi_adopted == true)
end

-- Takes a buffer away, whatever is in it, but never unsaved text of a file: only the user
-- gives that up. Nothing else in this configuration deletes a file's buffer by force.
-- Returns whether it is gone.
function M.drop(buf)
    if not api.nvim_buf_is_valid(buf) then
        return true
    end
    if api.nvim_buf_is_loaded(buf) and vim.bo[buf].modified and M.is_file(buf) then
        return false
    end
    return (pcall(api.nvim_buf_delete, buf, { force = true }))
end

-- A key as it is written for reading: "<leader>ff" is "Space f f".
function M.key_name(key)
    return (key:gsub("<leader>(.)(.?)", function(a, b)
        return "Space " .. a .. (b ~= "" and " " .. b or "")
    end):gsub("<D%-S%-(.)>", function(letter)
        return "Cmd+Shift+" .. letter:upper()
    end):gsub("<D%-(.)>", function(letter)
        return "Cmd+" .. letter:upper()
    end):gsub("<C%-(.-)>", function(letter)
        return "Ctrl+" .. (#letter == 1 and letter:upper() or letter)
    end):gsub("<M%-(.-)>", "Alt+%1"):gsub("<S%-(.-)>", "Shift+%1"):gsub("<(%a+)>", "%1"):gsub("CR", "Enter"))
end

-- Keys that do the same as one row: list of { key, …, what it does } in, list of
-- { names = { "Ctrl+S", "Ctrl+H" }, desc, first = its place in the list } out.
function M.key_rows(keys)
    local rows, by_desc = {}, {}
    for nth, key in ipairs(keys) do
        local desc = key[3]
        if not by_desc[desc] then
            by_desc[desc] = { names = {}, desc = desc, first = nth }
            rows[#rows + 1] = by_desc[desc]
        end
        table.insert(by_desc[desc].names, M.key_name(key[1]))
    end
    return rows
end

-- As many of the names as fit into `width`, at least the first.
function M.key_names(names, width)
    local shown = names[1]
    for nth = 2, #names do
        local more = shown .. ", " .. names[nth]
        if M.width(more) > width then
            break
        end
        shown = more
    end
    return shown
end

-- The same as lines for a help float (pi.ask).
function M.key_lines(keys)
    local lines, widest = {}, 0
    local rows = M.key_rows(keys)
    for nth, row in ipairs(rows) do
        lines[nth] = M.key_names(row.names, vim.o.columns < 56 and 14 or 24)
        widest = math.max(widest, M.width(lines[nth]))
    end
    for nth, row in ipairs(rows) do
        local names = lines[nth]
        lines[nth] = { { names .. (" "):rep(widest + 2 - M.width(names)), "PiKey" }, { row.desc, "PiNote" } }
    end
    return lines
end

function M.is_float(win)
    return api.nvim_win_get_config(win).relative ~= ""
end

-- The window the user is working in: the current one, or the one under a float.
function M.main_window()
    local win = api.nvim_get_current_win()
    if not M.is_float(win) then
        return win
    end
    local last = vim.fn.win_getid(vim.fn.winnr("#"))
    if last ~= 0 and api.nvim_win_is_valid(last) and not M.is_float(last) then
        return last
    end
    for _, other in ipairs(api.nvim_tabpage_list_wins(0)) do
        if not M.is_float(other) then
            return other
        end
    end
    return win
end

function M.plural(count, one, many)
    return ("%d %s"):format(count, count == 1 and one or many or one .. "s")
end

-- Short messages. error: something the user asked for did not happen.
function M.say(text)
    api.nvim_echo({ { text, "PiNote" } }, true, {})
end

function M.error(text)
    api.nvim_echo({ { text, "ErrorMsg" } }, true, {})
end

-- Lua text with a NUL byte becomes a Blob in vim.fn, and an error (E976) there. Text of
-- a buffer goes through one of these two on its way into it.
function M.no_nul(text)
    return (text:gsub("%z", " "))
end

function M.set_clipboard(text, kind)
    -- In the items of a list a NUL is written "\n"
    local lines = vim.split(text, "\n", { plain = true })
    vim.fn.setreg("+", vim.tbl_map(function(line)
        return (line:gsub("%z", "\n"))
    end, lines), kind or "v")
end

-- What Neovim says itself before any autocommand of ours can answer a :w or an :e.
function M.plain_words(text)
    if text:find("^E45: ") or text:find("^E505: ") then
        return require("pi.disk").why_locked(text:match('^E505: "([^\n]*)" is read%-only'))
    elseif text:find("^W10: ") then
        return "This file is read-only"
    elseif text:find("^E13: ") then
        return "Another file has this name already. :w! with the name writes over it"
    end
    local folder = text:match('^E17: "([^\n]*)" is a directory')
    if folder then
        return vim.fs.basename((folder:gsub("/+$", ""))) .. " is a folder. :w with another name saves the text"
    end
    local file, rest = text:match('^"([^\n]*)" %[Permission Denied%]([^\n]*)$')
    if file and rest == "" then
        local _, _, code = vim.uv.fs_stat(vim.fs.normalize(file))
        local name = vim.fs.basename(file)
        if code == "ENOTDIR" then
            return name .. " cannot be there: part of its path is a file, not a folder"
        elseif code == "ELOOP" then
            return name .. " cannot be opened: its links lead in a circle"
        elseif code == "ENAMETOOLONG" then
            return "This name is too long for a file"
        end
        return "No permission to read " .. name
    end
    return text
end

-- "Vim(write):E212: Can't open file" -> "Can't open file"
function M.plain_error(problem)
    problem = tostring(problem):match("^[^\n]*")
    problem = problem:gsub("^.-Vim%b():", ""):gsub("^.-Vim:", "")
    return (M.plain_words(problem):gsub("^E%d+: ", ""))
end

function M.escape_status(text)
    return (text:gsub("%%", "%%%%"))
end

-- One edit command for all: no wildcard or % expansion in the name.
-- The same path without symlinks in its folders: Neovim names its buffers so, but
-- not always, and a folder may have been opened through a link such as /tmp.
function M.canonical(path)
    local folder = path
    for _ = 1, 100 do
        folder = vim.fs.dirname(folder)
        local real = vim.uv.fs_realpath(folder)
        if real then
            local rest = path:sub(#folder + 1):gsub("^/", "")
            return (real == "/" and "/" or real .. "/") .. rest
        elseif folder == "/" or folder == "." then
            break
        end
    end
    return path
end

local NOT_FILES = { fifo = "a named pipe", socket = "a socket", char = "a device", block = "a device" }

-- What stands at this path instead of a file, or nil. Neovim would wait for ever
-- for the text of a named pipe.
function M.not_a_file(path)
    local stat = vim.uv.fs_stat(path)
    return stat and NOT_FILES[stat.type]
end

function M.edit(path, how)
    local what = M.not_a_file(path)
    if what then
        error(vim.fs.basename(path) .. " is " .. what .. ", not a file with text", 0)
    end
    local commands = { split = "split", vsplit = "vsplit", tab = "tabedit" }
    vim.cmd({ cmd = commands[how] or "edit", args = { path }, magic = { file = false, bar = false } })
end

return M
