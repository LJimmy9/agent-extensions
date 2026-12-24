-- The output of the command: one buffer for all runs, in a split at the bottom that
-- never takes the cursor.
local api = vim.api
local util = require("pi.util")
local M = {
    away = false, -- the user put it away: that holds until the next :Compile
}

local NS = api.nvim_create_namespace("pi.compile")
local HEAD = 3 -- rows above the output: the command, the folder, and what was dropped
local MOST_LINES = 10000
local SPARE = 1000 -- dropped in one go, not one with each new line
local GROUPS = { E = "PiGone", W = "PiWarn", I = "PiFolder" }

local buf = nil
local places = {} -- extmark -> index in the quickfix list
local first, count = 1, 0 -- the oldest line kept, and how many there were
local partial = false -- the last row is a line that is not whole yet
local head = {}

local function valid()
    return buf ~= nil and api.nvim_buf_is_loaded(buf)
end

function M.windows()
    return valid() and vim.fn.win_findbuf(buf) or {}
end

-- Changes the text. Windows whose cursor is on the last row stay at the end.
local function change(edit)
    local last, following = api.nvim_buf_line_count(buf), {}
    for _, win in ipairs(M.windows()) do
        if api.nvim_win_get_cursor(win)[1] >= last then
            following[#following + 1] = win
        end
    end
    vim.bo[buf].modifiable = true
    edit()
    vim.bo[buf].modifiable = false
    for _, win in ipairs(following) do
        api.nvim_win_set_cursor(win, { api.nvim_buf_line_count(buf), 0 })
    end
end

local function color(row, group, from, to)
    api.nvim_buf_set_extmark(buf, NS, row, from or 0, { end_col = to, end_row = to and row or row + 1, hl_group = group, strict = false })
end

local function draw_head()
    local dropped = first > 1 and ("… %d earlier lines are not kept"):format(first - 1) or ""
    api.nvim_buf_clear_namespace(buf, NS, 0, HEAD)
    api.nvim_buf_set_lines(buf, 0, HEAD, false, { head[1], head[2], dropped })
    color(0, "PiKey")
    color(1, "PiFaint")
    color(2, "PiWarn")
end

local function make_buffer()
    if valid() then
        return
    end
    buf = api.nvim_create_buf(false, true)
    vim.bo[buf].bufhidden = "hide"
    vim.bo[buf].undolevels = -1
    vim.bo[buf].filetype = "pi-compile"
    vim.b[buf].pi_title = "Compile"
    for _, key in ipairs(require("pi.compile.keys")) do
        vim.keymap.set("n", key[1], function()
            M[key[2]]()
        end, { buffer = buf, nowait = true, desc = key[3] })
    end
    -- Closed by the user in the middle of a run: what follows goes into a new one
    places, first, partial = {}, count + 1, false
    api.nvim_buf_set_lines(buf, 0, -1, false, { "", "", "" })
    draw_head()
    vim.bo[buf].modifiable = false
end

-- A new run: command, and what stands below it.
function M.begin(command, about)
    head = { (command:gsub("[%c]", " ")), about }
    places, first, count, partial = {}, 1, 0, false
    make_buffer()
    change(function()
        api.nvim_buf_clear_namespace(buf, NS, 0, -1)
        api.nvim_buf_set_lines(buf, 0, -1, false, { "", "", "" })
        draw_head()
    end)
    for _, win in ipairs(M.windows()) do
        api.nvim_win_set_cursor(win, { HEAD, 0 })
    end
end

-- lines: whole ones; rest: what there is of the next; found: { line, index, type } of
-- the places in them, line counting from 1.
function M.add(lines, rest, found)
    if #lines == 0 and rest == "" and not partial then
        return
    end
    make_buffer()
    change(function()
        local rows = rest ~= "" and vim.list_extend(vim.list_slice(lines), { rest }) or lines
        api.nvim_buf_set_lines(buf, partial and -2 or -1, -1, false, rows)
        partial = rest ~= ""
        local before = count
        count = count + #lines
        for _, place in ipairs(found) do
            local row = HEAD + before + place.line - first
            if row >= HEAD then
                local id = api.nvim_buf_set_extmark(buf, NS, row, 0, { end_row = row + 1, hl_group = GROUPS[place.type], strict = false })
                places[id] = place.index
            end
        end
        local over = count - first + 1 - MOST_LINES
        if over > SPARE then
            for _, mark in ipairs(api.nvim_buf_get_extmarks(buf, NS, { HEAD, 0 }, { HEAD + over - 1, -1 }, {})) do
                api.nvim_buf_del_extmark(buf, NS, mark[1])
                places[mark[1]] = nil
            end
            api.nvim_buf_set_lines(buf, HEAD, HEAD + over, false, {})
            first = first + over
            draw_head()
        end
    end)
end

function M.finish(text, good)
    make_buffer()
    change(function()
        api.nvim_buf_set_lines(buf, -1, -1, false, { "", text })
        color(api.nvim_buf_line_count(buf) - 1, good and "PiNew" or "PiGone")
    end)
end

-- Lines `from` to `to` of the output, for reading. Also what is kept: the first and the
-- last number.
function M.range()
    return first, count
end

function M.lines(from, to)
    if not valid() or to < from then
        return {}
    end
    return api.nvim_buf_get_lines(buf, HEAD + from - first, HEAD + to - first + 1, false)
end

-- The window ------------------------------------------------------------------------

-- Its window in the current tab page, or nil
local function shown_here()
    for _, win in ipairs(api.nvim_tabpage_list_wins(0)) do
        if valid() and api.nvim_win_get_buf(win) == buf then
            return win
        end
    end
end

M.shown_here = shown_here

function M.show()
    make_buffer()
    if shown_here() then
        return
    end
    local height = math.max(3, math.min(12, math.floor(vim.o.lines * 0.3)))
    local ok, win = pcall(api.nvim_open_win, buf, false, { split = "below", win = -1, height = height })
    if not ok then
        util.error("No room for the output. " .. util.plain_error(win))
        return
    end
    for name, value in pairs({
        winfixheight = true, winfixbuf = true, number = false, relativenumber = false, signcolumn = "no",
        foldcolumn = "0", wrap = true, linebreak = false, list = false, spell = false, cursorline = true,
    }) do
        api.nvim_set_option_value(name, value, { win = win, scope = "local" })
    end
    api.nvim_win_set_cursor(win, { api.nvim_buf_line_count(buf), 0 })
end

local function close(win)
    if not pcall(api.nvim_win_close, win, true) then -- the last one there is
        vim.wo[win].winfixbuf = false
        api.nvim_win_call(win, vim.cmd.enew)
    end
end

function M.hide()
    M.away = true
    vim.tbl_map(close, M.windows())
end

function M.toggle()
    if shown_here() then
        M.hide()
    elseif valid() then
        M.away = false
        M.show()
    else
        util.say("No command ran yet. :Compile runs one")
    end
end

-- Keys ------------------------------------------------------------------------------

local function place_at(row)
    local found
    for _, mark in ipairs(api.nvim_buf_get_extmarks(buf, NS, { row, 0 }, { row, 0 }, {})) do
        found = found or places[mark[1]]
    end
    return found
end

-- Where the user edits: never the output or another list.
local function editing_window()
    local windows = { vim.fn.win_getid(vim.fn.winnr("#")) }
    vim.list_extend(windows, api.nvim_tabpage_list_wins(0))
    local second
    for _, win in ipairs(windows) do
        if win ~= 0 and api.nvim_win_is_valid(win) and not util.is_float(win) and not vim.wo[win].winfixbuf then
            local shown = api.nvim_win_get_buf(win)
            if util.is_file(shown) then
                return win
            elseif vim.bo[shown].filetype == "pi-files" then
                second = second or win
            end
        end
    end
    return second
end

M.editing_window = editing_window

function M.jump()
    local index = place_at(api.nvim_win_get_cursor(0)[1] - 1)
    if not index then
        util.say("This line names no place. ]] goes to the next that does")
        return
    end
    local win = editing_window()
    if win then
        api.nvim_set_current_win(win)
    else
        vim.cmd("aboveleft new")
        vim.wo.winfixbuf = false
        vim.wo.winfixheight = false
    end
    require("pi.compile").go(index)
end

local function step(by)
    return function()
        local row = api.nvim_win_get_cursor(0)[1] - 1
        for _ = 1, vim.v.count1 do
            local to
            if row + by >= 0 then
                -- With the end before the start they come from the bottom up
                for _, mark in ipairs(api.nvim_buf_get_extmarks(buf, NS, { row + by, 0 }, by > 0 and -1 or 0, {})) do
                    to = to or (places[mark[1]] and mark[2])
                end
            end
            if not to then
                util.say(by > 0 and "No place below" or "No place above")
                break
            end
            row = to
        end
        api.nvim_win_set_cursor(0, { row + 1, 0 })
    end
end
M.next_place, M.previous_place = step(1), step(-1)

function M.again()
    require("pi.compile").again()
end

function M.stop()
    require("pi.compile").stop()
end

function M.help()
    require("pi.ask").tell("Output", util.key_lines(require("pi.compile.keys")))
end

-- :q in the last window beside the output ends Neovim, as it does without the output.
function M.setup()
    local group = api.nvim_create_augroup("pi.compile", { clear = true })
    api.nvim_create_autocmd("QuitPre", {
        group = group,
        callback = function()
            local here, beside = api.nvim_get_current_win(), shown_here()
            if not beside or beside == here then
                return
            end
            for _, win in ipairs(api.nvim_tabpage_list_wins(0)) do
                if win ~= here and win ~= beside and not util.is_float(win) then
                    return
                end
            end
            close(beside)
            vim.schedule(function()
                if api.nvim_win_is_valid(here) then -- something is unsaved
                    M.show()
                end
            end)
        end,
    })
end

return M
