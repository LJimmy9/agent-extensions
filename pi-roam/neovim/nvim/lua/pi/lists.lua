-- The output of :ls, :messages, :!command and the like: a part of the bottom, over
-- the text, with the line of a split across its top. The window is that of 0.13's
-- own message area (ui2).
local api = vim.api
local util = require("pi.util")
local M = {}

-- A list never takes the whole height: the line above it says what it is
local HIGHEST = 0.8

local ui2 = nil

-- What one command says is one list, also when it comes in parts; the next command
-- begins an empty one. A command begins with a key that is not typed into a command
-- line or a question.
local command = 0
local of_command = nil -- what the list shows is from this one
local next_command = nil

function M.shown()
    local win = ui2.wins.pager
    return api.nvim_win_is_valid(win) and not api.nvim_win_get_config(win).hide
end

local function entered()
    return api.nvim_get_current_win() == ui2.wins.pager
end

-- The line, joined to the lines between windows that end on it.
local function line_above(row)
    local cells = {}
    for col = 1, vim.o.columns do
        cells[col] = "─"
    end
    for _, win in ipairs(api.nvim_tabpage_list_wins(0)) do
        if api.nvim_win_get_config(win).relative == "" then
            local place = api.nvim_win_get_position(win)
            local side = place[2] + api.nvim_win_get_width(win) + 1
            local last = place[1] + api.nvim_win_get_height(win) + (vim.wo[win].winbar ~= "" and 1 or 0)
            if side <= vim.o.columns and place[1] < row and last >= row - 1 then
                cells[side] = "┴"
            end
        end
    end
    return table.concat(cells, "", 2) -- a title begins at the second cell
end

function M.draw_line()
    if not M.shown() then
        return
    end
    local win = ui2.wins.pager
    local config = api.nvim_win_get_config(win)
    if type(config.border) ~= "table" then
        return
    end
    -- Always above the status line, whatever its anchor
    local row = vim.o.lines - (vim.o.laststatus == 3 and 1 or 0) - vim.o.cmdheight - config.height - 1
    api.nvim_win_set_config(win, { title = { { line_above(row), "MsgSeparator" } }, title_pos = "left" })
end

-- A short list goes away with the next key, which then does what it always does.
-- After q that would be a recording that waits for its letter, after Enter a step
-- down: there they only close the list.
local listening = nil
local function closes_with_a_key()
    if listening then
        return
    end
    for _, key in ipairs({ "q", "<CR>" }) do
        if vim.fn.maparg(key, "n", false, true).buffer ~= 1 then
            vim.keymap.set("n", key, "<Ignore>", { desc = "Close this list" })
        end
    end
    local there = api.nvim_get_current_buf()
    local mine = {}
    for _, key in ipairs({ "q", "<CR>" }) do
        if vim.fn.maparg(key, "n", false, true).buffer == 1 then
            local old = vim.fn.maparg(key, "n", false, true)
            vim.keymap.set("n", key, "<Ignore>", { buffer = there, nowait = true, desc = "Close this list" })
            mine[#mine + 1] = old
        end
    end
    listening = vim.on_key(function(_, typed)
        if typed and typed ~= "" then
            vim.schedule(function()
                if listening and (not M.shown() or entered()) then
                    vim.on_key(nil, listening)
                    listening = nil
                    pcall(vim.keymap.del, "n", "q")
                    pcall(vim.keymap.del, "n", "<CR>")
                    if api.nvim_buf_is_loaded(there) then
                        for _, old in ipairs(mine) do
                            api.nvim_buf_call(there, function()
                                vim.fn.mapset("n", false, old)
                            end)
                        end
                    end
                end
            end)
        end
    end)
end

-- The text begins where the text of a file begins, unless a line that fits would
-- break for that alone.
local function indent()
    local win, columns = ui2.wins.pager, vim.o.columns
    local room, buf = vim.o.numberwidth, ui2.bufs.pager
    for nth, line in ipairs(api.nvim_buf_get_lines(buf, 0, -1, false)) do
        -- :ls leaves a gap of 30 before the line number, also where there is no room
        local gap, number = line:match('^ *%d+ .*"( +)()line %d+$')
        local over = gap and math.min(util.width(line) + 1 - columns, #gap - 1) or 0
        if over > 0 then
            api.nvim_buf_set_text(buf, nth - 1, number - 1 - over, nth - 1, number - 1, {})
            line = line:sub(1, number - 1 - over) .. line:sub(number)
        end
        if room > 0 and #line + 1 > columns - room and #line < columns * 6 then
            -- strdisplaywidth() counts the mark of a wrapped line in the current window
            local width = util.width((line:gsub("\t", "        "))) + (gap and 1 or 0)
            if width <= columns and width > columns - room then
                room = width < columns and 1 or 0
            end
        end
    end
    local want = (" "):rep(room)
    if vim.wo[win].statuscolumn ~= want then
        api.nvim_set_option_value("statuscolumn", want, { win = win, scope = "local" })
    end
end

local function fits()
    local win = ui2.wins.pager
    local height = api.nvim_win_get_height(win)
    return api.nvim_win_text_height(win, { max_height = height + 1 }).all <= height
end

local set_pos = nil

-- One that is longer than its window is entered, so that the keys move in it.
local typed_list = false
local function enter_if_long()
    if typed_list and M.shown() and not entered() and not fits() and api.nvim_get_mode().mode == "n" and vim.fn.getcmdwintype() == "" then
        typed_list = false
        local top = api.nvim_win_get_cursor(ui2.wins.pager)[1]
        set_pos("pager", true)
        vim.schedule(function()
            if entered() then
                vim.cmd("noautocmd normal! " .. (top == 1 and "gg0" or "G0zb"))
            end
        end)
    end
end

-- All of them at once: one by one 10,000 would take seconds.
local function history(entries)
    if #entries == 0 then
        return
    end
    local lines, marks = {}, {}
    for _, entry in ipairs(entries) do
        local first = true
        for _, chunk in ipairs(entry[2]) do
            for nth, text in ipairs(vim.split(chunk[2], "\n", { plain = true })) do
                if (first and not entry[3]) or nth > 1 or #lines == 0 then
                    lines[#lines + 1] = ""
                end
                first = false
                text = text:match("\r([^\r]+)\r*$") or text:gsub("\r", "")
                if chunk[3] and chunk[3] > 0 and text ~= "" then
                    marks[#marks + 1] = { #lines - 1, #lines[#lines], #lines[#lines] + #text, chunk[3] }
                end
                lines[#lines] = lines[#lines] .. text
            end
        end
    end
    local buf = ui2.bufs.pager
    of_command = command
    api.nvim_buf_clear_namespace(buf, ui2.ns, 0, -1)
    api.nvim_buf_set_lines(buf, 0, -1, false, lines)
    for _, mark in ipairs(marks) do
        api.nvim_buf_set_extmark(buf, ui2.ns, mark[1], mark[2], { end_col = mark[3], hl_group = mark[4] })
    end
    -- Breaking very long lines at words takes Neovim longer than reading them is worth
    local longest = 0
    for _, line in ipairs(lines) do
        longest = math.max(longest, #line)
    end
    vim.wo[ui2.wins.pager].linebreak = longest < 10000
    ui2.msg.set_pos("pager", true)
    vim.schedule(function()
        if entered() then
            vim.cmd("noautocmd normal! G0zb") -- the newest
        end
    end)
end

local function set_up_window()
    vim.wo.linebreak = true
    vim.bo.undolevels = -1
    for _, key in ipairs({ "q", "<Esc>", "<CR>" }) do
        vim.keymap.set("n", key, function()
            vim.cmd("wincmd c")
        end, { buffer = true, nowait = true, desc = "Close this list" })
    end
end

-- typed: the user asked for it, so it is entered when it is long.
function M.typed(typed)
    typed_list = typed ~= false
end

function M.command()
    return command
end

-- The command that the next part of a list comes from.
function M.comes_from(number)
    next_command = number
end

-- Without a last line end, which would be an empty row. Answers whether it had one.
local function without_end(content)
    local last = content[#content]
    if not last or last[2]:sub(-1) ~= "\n" then
        return content, false
    end
    local kept = vim.list_slice(content, 1, #content - 1)
    kept[#kept + 1] = { last[1], last[2]:sub(1, -2), last[3] }
    return kept, true
end

local line_ended = false

local was_fresh = false

-- ui2 goes to the end when a list is there already, also when it is another one.
function M.to_beginning()
    if was_fresh and M.shown() then
        vim.fn.win_execute(ui2.wins.pager, "noautocmd norm! gg0")
    end
    was_fresh = false
end

local function show_part(show_msg, kind, content, replace_last, append, id)
    local from = next_command or command
    local fresh = from ~= of_command or not M.shown()
    of_command, was_fresh = from, fresh
    local had_end = line_ended
    content, line_ended = without_end(content)
    if not fresh and append then
        if had_end then
            append = false
        else
            -- ui2 forgets where the line went on
            local line = api.nvim_buf_get_lines(ui2.bufs.pager, -2, -1, false)[1]
            content = vim.list_extend({ { 0, line, 0 } }, content)
            replace_last, append = true, false
        end
    end
    if fresh then
        local buf = ui2.bufs.pager
        api.nvim_buf_clear_namespace(buf, ui2.ns, 0, -1)
        api.nvim_buf_set_lines(buf, 0, -1, false, {})
        show_msg("pager", kind, content, true, false, id)
        vim.fn.win_execute(ui2.wins.pager, "noautocmd norm! gg0")
    else
        show_msg("pager", kind, content, replace_last, append, id)
    end
    return fresh
end

function M.setup(module)
    ui2 = module
    vim.on_key(function(_, typed)
        if typed and typed ~= "" and not api.nvim_get_mode().mode:find("^[cr]") then
            command = command + 1
        end
    end)
    local show_msg = ui2.msg.show_msg
    ui2.msg.show_msg = function(target, ...)
        if target == "pager" then
            return show_part(show_msg, ...)
        end
        return show_msg(target, ...)
    end
    ui2.cfg.msg.pager.height = HIGHEST
    set_pos = ui2.msg.set_pos
    ui2.msg.set_pos = function(target, focus)
        if target == "pager" then
            pcall(indent)
        end
        set_pos(target, focus)
        pcall(M.draw_line)
        if target == "pager" and not focus and not entered() then
            closes_with_a_key()
            vim.schedule(function()
                pcall(enter_if_long)
            end)
        end
    end
    local show_history = ui2.msg.msg_history_show
    ui2.msg.msg_history_show = function(entries, previous)
        if previous or not pcall(history, entries) then
            show_history(entries, previous)
        end
    end
    local group = api.nvim_create_augroup("pi.lists", { clear = true })
    local function on(event, pattern, callback)
        api.nvim_create_autocmd(event, { group = group, pattern = pattern, callback = callback })
    end
    on("FileType", "pager", set_up_window)
    on({ "WinResized", "VimResized", "WinClosed", "WinNew", "TabEnter" }, nil, vim.schedule_wrap(function()
        pcall(M.draw_line)
    end))
    on({ "ShellCmdPost", "ShellFilterPost" }, nil, vim.schedule_wrap(function()
        pcall(enter_if_long)
        vim.cmd.redrawstatus() -- it said SHELL
    end))
end

return M
