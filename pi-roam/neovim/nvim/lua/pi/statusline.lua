-- One status line for the screen, and a quiet title line per window where
-- there is something to say: several windows, a folder, a file that changed on
-- disk. Both are drawn from here.
local api = vim.api
local util = require("pi.util")
local M = {}

local MODES = {
    n = { "NORMAL", "Normal" },
    i = { "INSERT", "Insert" },
    v = { "VISUAL", "Visual" },
    V = { "V-LINE", "Visual" },
    ["\22"] = { "V-BLOCK", "Visual" },
    s = { "SELECT", "Visual" },
    S = { "S-LINE", "Visual" },
    ["\19"] = { "S-BLOCK", "Visual" },
    R = { "REPLACE", "Replace" },
    c = { "COMMAND", "Command" },
    r = { "PROMPT", "Command" },
    ["!"] = { "SHELL", "Command" },
    t = { "TERMINAL", "Terminal" },
}

-- Folder and name of what a buffer shows, for reading.
function M.names(buf)
    local name = api.nvim_buf_get_name(buf)
    local kind = vim.bo[buf].buftype
    if vim.b[buf].pi_title then
        return "", vim.b[buf].pi_title
    elseif vim.bo[buf].filetype == "pi-files" then
        local folder = require("pi.files").folder_of(buf)
        local shown = util.relative(folder)
        if shown == "." then
            shown = vim.fs.basename(folder)
        end
        local above, own = shown:match("^(.*/)([^/]+)$")
        return above or "", (own or shown):gsub("/$", "") .. "/"
    elseif kind == "help" then
        return "help ", vim.fs.basename(name)
    elseif kind == "quickfix" then
        return "", "Quickfix"
    elseif kind == "terminal" then
        -- The command, until the program gives itself a title
        local title = vim.b[buf].term_title or ""
        title = title:match("^term://.-//%d+:(.*)$") or title
        return "", title ~= "" and title or "Terminal"
    elseif vim.fn.getcmdwintype() ~= "" and vim.fn.bufnr() == buf then
        return "", "Command history"
    elseif name == "" then
        return "", "No name"
    elseif name:match("^%a+://") then
        return "", name
    end
    local shown = util.relative(name)
    local folder, file = shown:match("^(.*/)([^/]+)$")
    return folder or "", file or shown
end
local names = M.names

-- The branch, read from .git without starting git. Looked at again after a
-- moment, because the agent may switch it.
local branches = {}

local function read_branch(folder)
    local dot = vim.fs.find(".git", { path = folder, upward = true, limit = 1 })[1]
    if not dot then
        return nil
    end
    local stat = vim.uv.fs_stat(dot)
    if stat and stat.type == "file" then
        local file = io.open(dot, "r")
        local target = file and file:read("*l"):match("^gitdir: (.+)$")
        if file then
            file:close()
        end
        if not target then
            return nil
        end
        dot = vim.startswith(target, "/") and target or vim.fs.joinpath(vim.fs.dirname(dot), target)
    end
    local file = io.open(dot .. "/HEAD", "r")
    local head = file and file:read("*l") or nil
    if file then
        file:close()
    end
    if not head then
        return nil
    end
    return head:match("^ref: refs/heads/(.+)$") or head:sub(1, 7)
end

local function branch(buf)
    local folder
    if vim.bo[buf].filetype == "pi-files" then
        folder = require("pi.files").folder_of(buf)
    elseif util.is_file(buf) and api.nvim_buf_get_name(buf) ~= "" then
        folder = vim.fs.dirname(api.nvim_buf_get_name(buf))
    else
        folder = vim.fn.getcwd()
    end
    local known, now = branches[folder], vim.uv.now()
    if not known or now - known.at > 2000 then
        local ok, name = pcall(read_branch, folder)
        known = { at = now, name = ok and name or nil }
        branches[folder] = known
    end
    return known.name
end

-- "2/14", while the cursor is on a match of a search made in this Neovim.
local searched = false
local counted = { key = nil, text = nil }

local function search_count(win, buf)
    local pattern = vim.fn.getreg("/")
    if not searched or pattern == "" then
        return nil
    end
    local at = api.nvim_win_get_cursor(win)
    local key = ("%d %d %d %d %s"):format(buf, api.nvim_buf_get_changedtick(buf), at[1], at[2], pattern)
    if counted.key ~= key then
        counted = { key = key }
        local ok, found = pcall(api.nvim_win_call, win, function()
            local place = vim.fn.searchpos(pattern, "cnW", at[1])
            if place[1] ~= at[1] or place[2] ~= at[2] + 1 then
                return nil
            end
            return vim.fn.searchcount({ pattern = pattern, maxcount = 999, timeout = 10 })
        end)
        if ok and found and found.total and found.total > 0 and found.incomplete ~= 1 then
            counted.text = ("%d/%s"):format(found.current, found.total > 999 and "999+" or found.total)
        end
    end
    return counted.text
end

local function selection(mode)
    if mode ~= "v" and mode ~= "V" and mode ~= "\22" then
        return nil
    end
    local first, last = vim.fn.getpos("v"), vim.fn.getpos(".")
    local rows = math.abs(first[2] - last[2]) + 1
    if mode == "\22" then
        local columns = math.abs(vim.fn.virtcol("v") - vim.fn.virtcol(".")) + 1
        return ("%d × %d"):format(rows, columns)
    elseif rows > 1 or mode == "V" then
        return util.plural(rows, "line")
    end
    local line = api.nvim_get_current_line()
    if line == "" then
        return "Empty line"
    end
    local from, to = math.min(first[3], last[3]), math.max(first[3], last[3])
    local text = line:sub(from, math.max(from, to + vim.str_utf_end(line, math.min(to, #line))))
    return util.plural(vim.fn.strchars(util.no_nul(text)), "character")
end

local function piece(group, text)
    return "%#" .. group .. "#" .. util.escape_status(text)
end

local function line()
    local win = util.main_window()
    local buf = api.nvim_win_get_buf(win)
    local columns = vim.o.columns
    local raw = api.nvim_get_mode().mode
    local mode = MODES[raw:sub(1, 1)] or MODES.n
    local finding = vim.bo.filetype == "pi-find"
    if finding then
        mode = { "FIND", "Normal" }
    elseif raw:sub(1, 1) == "r" and require("pi.ask").open then
        mode = MODES.n
    end

    local folder, name = names(buf)
    local cursor = api.nvim_win_get_cursor(win)
    local total = api.nvim_buf_line_count(buf)
    local column = vim.fn.strchars(util.no_nul((api.nvim_buf_get_lines(buf, cursor[1] - 1, cursor[1], false)[1] or ""):sub(1, cursor[2]))) + 1

    local head = " " .. mode[1] .. " "
    local modified = vim.bo[buf].modified and " ●" or ""
    local locked = (vim.bo[buf].readonly or not vim.bo[buf].modifiable) and vim.bo[buf].buftype ~= "quickfix" and vim.bo[buf].buftype ~= "terminal" and vim.bo[buf].filetype ~= "pi-compile" and " read-only" or ""

    -- What stands at the right, and in which order it goes when there is no room.
    local right = {}
    local function add(rank, group, text)
        if text and text ~= "" then
            right[#right + 1] = { rank = rank, group = group, text = text }
        end
    end
    local register = vim.fn.reg_recording()
    add(9, "PiBarLive", register ~= "" and "recording @" .. register or nil)
    if not finding then
        add(7, "PiBarName", search_count(win, buf))
        add(8, "PiBarName", selection(raw:sub(1, 1)))
    end
    local run, colour = require("pi.compile").status()
    add(6, colour, run)
    local git = branch(buf)
    add(3, "PiBarMuted", git and util.cut(git, 28))
    if util.is_file(buf) then
        add(2, "PiBarMuted", vim.bo[buf].filetype)
    end
    add(5, "PiBarMuted", ("%d:%d"):format(cursor[1], column))
    add(4, "PiBarFaint", ("%d%%"):format(total > 1 and math.floor((cursor[1] - 1) * 100 / (total - 1)) or 100))

    local fixed = util.width(head) + 1 + util.width(modified) + util.width(locked) + 2
    local function right_width()
        local width = 1
        for _, part in ipairs(right) do
            width = width + util.width(part.text) + 2
        end
        return width
    end
    -- The name and a bit of its folder come first; then the right side; then the rest of the folder.
    local wanted = util.width(name) + math.min(util.width(folder), 14)
    while #right > 0 and fixed + wanted + right_width() > columns do
        local least = 1
        for nth, part in ipairs(right) do
            if part.rank < right[least].rank then
                least = nth
            end
        end
        table.remove(right, least)
    end
    local room = columns - fixed - (#right > 0 and right_width() or 0)
    name = util.cut(name, math.max(room, 1))
    folder = util.cut_left(folder, math.max(room - util.width(name), 0))
    if folder == "…" or folder == "…/" then
        folder = ""
    end

    local parts = {
        piece("PiMode" .. mode[2], head),
        piece("PiBarMuted", " " .. folder),
        piece("PiBarName", name),
        piece("PiBarMark", modified),
        piece("PiBarFaint", locked),
        "%#PiBarMuted#%=",
    }
    for nth, part in ipairs(right) do
        parts[#parts + 1] = piece(part.group, (nth > 1 and "  " or "") .. part.text)
    end
    parts[#parts + 1] = piece("PiBarMuted", " ")
    return table.concat(parts)
end

-- Tabs, when there are several: number, name, a dot for unsaved text.
local function tabs_line()
    local tabs, current = api.nvim_list_tabpages(), api.nvim_get_current_tabpage()
    local cells = {}
    local most = math.max(8, math.floor(vim.o.columns / #tabs) - 6)
    for nth, tab in ipairs(tabs) do
        local win = api.nvim_tabpage_get_win(tab)
        if util.is_float(win) then
            win = api.nvim_tabpage_list_wins(tab)[1]
        end
        local buf = api.nvim_win_get_buf(win)
        local _, name = names(buf)
        cells[nth] = ("%%%dT%%#%s# %s%s "):format(nth, tab == current and "TabLineSel" or "TabLine",
            util.escape_status(util.cut(name, most)), vim.bo[buf].modified and " ●" or "")
    end
    return table.concat(cells) .. "%#TabLineFill#%T"
end

-- Title lines -----------------------------------------------------------------

local function title()
    local win = vim.g.statusline_winid
    if not api.nvim_win_is_valid(win) then
        return ""
    end
    local buf = api.nvim_win_get_buf(win)
    local width = api.nvim_win_get_width(win)
    local strip = require("pi.disk").strip(buf, width)
    if strip then
        return strip
    end
    if vim.bo[buf].filetype == "pi-files" then
        return require("pi.files").title(buf, width)
    end
    local folder, name = names(buf)
    local modified = vim.bo[buf].modified and " ●" or ""
    local room = width - 2 - util.width(modified)
    name = util.cut(name, room)
    folder = util.cut_left(folder, math.max(0, room - util.width(name)))
    local active = win == api.nvim_get_current_win()
    return piece("PiTitleFaint", " " .. folder)
        .. piece(active and "PiTitle" or "PiTitleMuted", name)
        .. piece("PiTitleMark", modified)
end

-- Neovim takes a line away for good when drawing it fails once. Then this one stands
-- there, and the next drawing tries again.
local function never_fails(draw)
    return function()
        local ok, text = pcall(draw)
        return ok and text or "%#PiBarMuted# %t"
    end
end

M.line, M.tabs, M.title = never_fails(line), never_fails(tabs_line), never_fails(title)

local TITLE = "%!v:lua.require'pi.statusline'.title()"

-- Gives each window a title line when it needs one, and takes it away again.
-- closing: a window about to go.
function M.titles(closing)
    for _, tab in ipairs(api.nvim_list_tabpages()) do
        local windows = {}
        for _, win in ipairs(api.nvim_tabpage_list_wins(tab)) do
            if win ~= closing and not util.is_float(win) then
                windows[#windows + 1] = win
            end
        end
        for _, win in ipairs(windows) do
            local buf = api.nvim_win_get_buf(win)
            local needed = #windows > 1 or vim.bo[buf].filetype == "pi-files" or require("pi.disk").has_strip(buf)
            local want = needed and TITLE or ""
            if vim.wo[win].winbar ~= want then
                -- Only this window, whichever buffer it shows later
                api.nvim_set_option_value("winbar", want, { win = win, scope = "local" })
            end
        end
    end
end

function M.redraw()
    api.nvim__redraw({ statusline = true, winbar = true })
end

function M.setup()
    vim.o.statusline = "%!v:lua.require'pi.statusline'.line()"
    vim.o.tabline = "%!v:lua.require'pi.statusline'.tabs()"
    local group = api.nvim_create_augroup("pi.statusline", { clear = true })
    api.nvim_create_autocmd({ "WinNew", "WinEnter", "BufWinEnter", "TabEnter", "FileType" }, {
        group = group,
        callback = function()
            M.titles()
        end,
    })
    api.nvim_create_autocmd("WinClosed", {
        group = group,
        callback = function(event)
            M.titles(tonumber(event.match))
        end,
    })
    api.nvim_create_autocmd("CmdlineLeave", {
        group = group,
        pattern = { "/", "?" },
        callback = function()
            searched = true
        end,
    })
    api.nvim_create_autocmd({ "RecordingEnter", "RecordingLeave" }, {
        group = group,
        callback = vim.schedule_wrap(M.redraw),
    })
    -- * and # set the pattern without a command line
    local pattern = nil
    api.nvim_create_autocmd("CursorMoved", {
        group = group,
        callback = function()
            local now = vim.fn.getreg("/")
            if pattern and now ~= pattern then
                searched = true
            end
            pattern = now
        end,
    })
end

return M
