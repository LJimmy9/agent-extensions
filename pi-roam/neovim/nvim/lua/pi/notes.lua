-- The messages in the corner: each stands there for a moment, whole, broken at
-- words, once however often it comes. 0.13's own message area (ui2) hands them
-- over; its window is used, its drawing is not. What a typed command says becomes
-- a list like the output of :ls when it does not fit there; other messages are cut.
-- They stand at the bottom, or at the top while the line of the cursor is there, and
-- wait where they would cover a question.
--
-- Thousands may come at once. So they are only collected as they come, what cannot
-- be seen is dropped or cut before anything is measured, and drawing happens at
-- most every DRAW_MS. :messages has them all.
local api = vim.api
local util = require("pi.util")
local M = {}

local SHOWN_MS = 3500
local WIDEST = 96
local DRAW_MS = 20
local MOST_NOTES = 60
local MOST_WAITING = 400
local MOST_LINES = 10000 -- of one command
local LONGEST_PIECE = 100000 -- bytes; breaking longer ones into rows takes too long
local LONGEST_LIST = 1000000

local ui2 = nil
local lists = nil
local shown_at = nil
local notes = {} -- the oldest first: { id, chunks = { { text, highlight } }, text, due }

-- One line of { text, highlight } as rows of at most `width` cells; stops after
-- `most` rows.
local function wrap(chunks, width, most)
    local rows, row, used = {}, {}, 0
    local function push()
        rows[#rows + 1] = row
        row, used = {}, 0
    end
    -- Pieces: a word, or the space between two
    local words, word = {}, nil
    for _, chunk in ipairs(chunks) do
        for space, text in chunk[1]:gmatch("(%s*)(%S*)") do
            if space ~= "" then
                words[#words + 1] = { space = true, width = util.width(space), { space, chunk[2] } }
                word = nil
            end
            if text ~= "" then
                if not word then
                    word = { width = 0 }
                    words[#words + 1] = word
                end
                word[#word + 1] = { text, chunk[2] }
                word.width = word.width + util.width(text)
            end
        end
    end
    for nth, piece in ipairs(words) do
        if #rows >= most then
            return rows
        end
        if piece.space then
            local following = words[nth + 1]
            if following and used + piece.width + math.min(following.width, width) <= width then
                row[#row + 1] = piece[1]
                used = used + piece.width
            elseif following and used > 0 then
                push()
            end
        else
            if used > 0 and used + piece.width > width and piece.width <= width then
                push()
            end
            for _, part in ipairs(piece) do
                local text = part[1]
                if used + util.width(text) > width then
                    -- A word longer than a row has to be cut somewhere
                    local piece_of_row, cells = {}, used
                    for _, char in ipairs(vim.fn.split(text, "\\zs")) do
                        local wide = #char == 1 and 1 or util.width(char)
                        if cells + wide > width and cells > 0 then
                            row[#row + 1] = { table.concat(piece_of_row), part[2] }
                            push()
                            piece_of_row, cells = {}, 0
                            if #rows >= most then
                                return rows
                            end
                        end
                        piece_of_row[#piece_of_row + 1] = char
                        cells = cells + wide
                    end
                    text = table.concat(piece_of_row)
                end
                if text ~= "" then
                    row[#row + 1] = { text, part[2] }
                    used = used + util.width(text)
                end
            end
        end
    end
    if #row > 0 or #rows == 0 then
        push()
    end
    return rows
end

local function rows_of(chunks, width, most)
    local lines = { {} }
    for _, chunk in ipairs(chunks) do
        for nth, text in ipairs(vim.split(chunk[1], "\n", { plain = true })) do
            if nth > 1 then
                lines[#lines + 1] = {}
            end
            local rest = text:match("\r([^\r]+)\r*$")
            if rest then -- written over what stood there
                lines[#lines], text = {}, rest
            end
            table.insert(lines[#lines], { (text:gsub("\t", "    "):gsub("%c", "")), chunk[2] })
        end
    end
    local function blank(line)
        return line and not vim.iter(line):any(function(chunk)
            return chunk[1]:find("%S") ~= nil
        end)
    end
    while #lines > 1 and blank(lines[#lines]) do
        table.remove(lines)
    end
    while #lines > 1 and blank(lines[1]) do
        table.remove(lines, 1)
    end
    local rows = {}
    for _, line in ipairs(lines) do
        if #rows >= most then
            break
        end
        vim.list_extend(rows, wrap(line, width, most - #rows))
    end
    return rows
end

local function text_width()
    return math.max(8, math.min(vim.o.columns - 4, WIDEST))
end

-- The rows above the text: the tab line, and a strip or title line below it
local function rows_on_top()
    local tabs = (vim.o.showtabline == 2 or (vim.o.showtabline == 1 and vim.fn.tabpagenr("$") > 1)) and 1 or 0
    for _, win in ipairs(api.nvim_tabpage_list_wins(0)) do
        if not util.is_float(win) and api.nvim_win_get_position(win)[1] <= tabs and vim.wo[win].winbar ~= "" then
            return tabs + 1
        end
    end
    return tabs
end

-- So many that a box at the top and one at the bottom have no row in common.
local function most_rows()
    return math.max(1, math.floor((vim.o.lines - 1 - rows_on_top()) / 2) - 2)
end

-- The row of the screen that the cursor is in, from 0; nil in the command line.
local function cursor_row()
    if api.nvim_get_mode().mode:find("^[cr]") then
        return nil
    end
    -- Not screenpos(): it knows no row that G has reached and is not drawn yet
    local win = vim.fn.getwininfo(api.nvim_get_current_win())[1]
    return win.winrow - 1 + win.winbar + vim.fn.winline() - 1
end

local at_top = false -- once there they stay, so that they never jump back and forth
local height = 0 -- of the box, with its frame
local PROMPT_ROWS = 6 -- of the finder: its frame, the prompt, a rule, three results

-- The rows a box may not cover: { first, last }, from 0
local function kept_free()
    local rows, cursor = {}, cursor_row()
    if cursor then
        rows[1] = { cursor, cursor }
    end
    for _, win in ipairs(api.nvim_tabpage_list_wins(0)) do
        if vim.w[win].pi_frame then
            local config = api.nvim_win_get_config(win)
            local tall = config.height + (config.border and config.border ~= "none" and 2 or 0)
            tall = vim.w[win].pi_question and tall or math.min(tall, PROMPT_ROWS)
            rows[#rows + 1] = { config.row, config.row + tall - 1 }
        end
    end
    return rows
end

local function is_free(top)
    local below = vim.o.lines - vim.o.cmdheight - (vim.o.laststatus > 0 and 1 or 0)
    local first = top and rows_on_top() or below - height
    for _, rows in ipairs(kept_free()) do
        if rows[1] < below and rows[2] >= first and rows[1] < first + height then
            return false
        end
    end
    return true
end

local function hide()
    at_top = false
    if ui2 and api.nvim_win_is_valid(ui2.wins.msg) then
        pcall(api.nvim_win_set_config, ui2.wins.msg, { hide = true })
    end
end

-- The rows of a note, kept until the pane changes its size.
local function rows_in(note)
    local width, most = text_width(), most_rows()
    if note.width ~= width or note.most ~= most then
        note.width, note.most = width, most
        note.rows = rows_of(note.chunks, width, most + 1)
        note.tall = #note.rows > most or note.cut
        if #note.rows > most then
            note.rows = vim.list_slice(note.rows, 1, math.max(1, most - 1))
            if most > 1 then
                note.rows[most] = { { util.cut("… :messages shows all of it", width), "PiFaint" } }
            end
        end
    end
    return note.rows
end

local function asking()
    return package.loaded["pi.ask"] ~= nil and package.loaded["pi.ask"].open
end

local clock = assert(vim.uv.new_timer())

local function draw_box()
    if #notes == 0 then
        hide()
        return
    end
    if not api.nvim_win_is_valid(ui2.wins.msg) or not api.nvim_buf_is_loaded(ui2.bufs.msg) then
        ui2.check_targets()
    end
    local rows = {}
    for nth = #notes, 1, -1 do
        local own = rows_in(notes[nth])
        if #rows > 0 and #own + #rows > most_rows() then
            break -- the newest matter most
        end
        rows = vim.list_extend(vim.list_slice(own), rows)
    end
    local buf, win, lines, widest = ui2.bufs.msg, ui2.wins.msg, {}, 1
    for nth, row in ipairs(rows) do
        local texts = vim.tbl_map(function(chunk)
            return chunk[1]
        end, row)
        lines[nth] = " " .. table.concat(texts) .. " "
        widest = math.max(widest, util.width(lines[nth]))
    end
    api.nvim_buf_clear_namespace(buf, ui2.ns, 0, -1)
    api.nvim_buf_set_lines(buf, 0, -1, false, lines)
    for nth, row in ipairs(rows) do
        local col = 1
        for _, chunk in ipairs(row) do
            if chunk[2] and chunk[2] ~= 0 and chunk[1] ~= "" then
                api.nvim_buf_set_extmark(buf, ui2.ns, nth - 1, col, { end_col = col + #chunk[1], hl_group = chunk[2] })
            end
            col = col + #chunk[1]
        end
    end
    height = #rows + (vim.o.winborder ~= "" and vim.o.winborder ~= "none" and 2 or 0)
    if not is_free(at_top) then
        if not is_free(not at_top) then
            -- No room beside a question: it stands there when that is answered
            hide()
            for _, note in ipairs(notes) do
                note.due = vim.uv.now() + SHOWN_MS
            end
            return
        end
        at_top = not at_top
    end
    -- The mouse goes through to the text below
    api.nvim_win_set_config(win, {
        hide = false, relative = at_top and "editor" or "laststatus", anchor = at_top and "NE" or "SE",
        row = at_top and rows_on_top() or 0, col = 10000, width = widest, height = #rows, mouse = false,
    })
    api.nvim_win_set_cursor(win, { 1, 0 })
end

local function draw()
    draw_box()
    -- While a question waits for its key, nothing is drawn by itself
    if asking() then
        vim.cmd.redraw()
    end
end

local tick

-- Wakes up when the first of them has stood there long enough.
local function set_clock()
    clock:stop()
    local first = math.huge
    for _, note in ipairs(notes) do
        first = math.min(first, note.due)
    end
    if first < math.huge then
        clock:start(math.max(DRAW_MS, first - vim.uv.now()), 0, vim.schedule_wrap(tick))
    end
end

function tick()
    local now = vim.uv.now()
    notes = vim.tbl_filter(function(note)
        return note.due > now
    end, notes)
    pcall(draw)
    set_clock()
end

function M.clear()
    clock:stop()
    notes = {}
    hide()
end

-- A question or the finder is gone: what waited for the room is shown.
function M.settle()
    vim.schedule(function()
        if #notes > 0 then
            tick()
        end
    end)
end

-- As much of it as can be seen, and whether that is all.
local function head(content)
    local left = text_width() * 4 * (most_rows() + 1)
    local chunks, texts, size = {}, {}, 0
    for _, chunk in ipairs(content) do
        size = size + #chunk[2]
        if left > 0 then
            local text = chunk[2]
            if #text > left then
                text = text:sub(1, left + vim.str_utf_start(text, left + 1))
            end
            left = left - #text
            -- A folder by its name, not by the address of its buffer
            text = text:gsub("pi%-files://(/[^\"\n]*)", function(folder)
                return (util.relative(folder):gsub("/*$", "/"))
            end)
            chunks[#chunks + 1], texts[#texts + 1] = { text, chunk[3] }, text
        end
    end
    return chunks, table.concat(texts), size, left <= 0
end

-- For a list: whole, unless nobody would ever read it to the end there.
local function first_part(content)
    local left, part = LONGEST_LIST, {}
    for _, chunk in ipairs(content) do
        local text, most = chunk[2], math.min(left, LONGEST_PIECE)
        if #text > most then
            text = text:sub(1, most + vim.str_utf_start(text, most + 1))
            part[#part + 1] = { 0, text, chunk[3] }
            part[#part + 1] = { 0, "\n… :messages shows all of it", 0 }
            return part
        end
        left = left - #text
        part[#part + 1] = chunk
    end
    return part
end

local show = nil -- ui2's own way to show one

local function add(message)
    local chunks, text, size, cut = head(message.content)
    if not text:find("%S") then
        return
    end
    local last, note = notes[#notes], nil
    for _, each in ipairs(notes) do
        if (message.id and each.id == message.id) or (each.text == text and each.size == size) then
            note = each
        end
    end
    if message.append and last then
        note = last
        note.content = vim.list_extend(vim.list_slice(note.content), message.content)
        note.chunks, note.text, note.size, note.cut = head(note.content)
    else
        note = note or ((message.replace_last or text:sub(1, 1) == "\r") and last) or {}
        note.content, note.chunks, note.text, note.size, note.cut = message.content, chunks, text, size, cut
        notes = vim.tbl_filter(function(each)
            return each ~= note
        end, notes)
        notes[#notes + 1] = note -- it is the newest again
        if #notes > MOST_NOTES then
            table.remove(notes, 1)
        end
    end
    note.id, note.due, note.width = message.id, vim.uv.now() + SHOWN_MS, nil
end

-- All that the command typed last has said so far, until it is a list.
local said = { command = nil, messages = {}, rows = 0 }

-- Answers whether it all still fits into the box.
local function fits_with(message)
    if said.command ~= message.command then
        said = { command = message.command, messages = {}, rows = 0 }
    end
    local chunks, text, _, cut = head(message.content)
    local before = said.messages[#said.messages]
    if before and message.append then
        before.content = vim.list_extend(vim.list_slice(before.content), message.content)
    elseif before and (message.replace_last or text:sub(1, 1) == "\r" or (message.id and message.id == before.id)) then
        said.messages[#said.messages] = message -- how far it is
        return true
    else
        said.messages[#said.messages + 1] = message
    end
    if text:find("%S") or message.append then
        said.rows = said.rows + #rows_of(chunks, text_width(), most_rows() + 1)
    end
    return not cut and said.rows <= most_rows()
end

local waiting = {} -- what came and is not shown yet
local called = false

-- What :!command prints is a list however short it is; it is in no :messages.
local function is_shell(message)
    return message.kind:find("^shell") ~= nil
end

local function show_waiting()
    called = false
    local messages = waiting
    waiting = {}
    -- Here and not when they come: then hardly anything may be asked
    for _, message in ipairs(messages) do
        for _, chunk in ipairs(message.content) do
            chunk[2] = util.plain_words(chunk[2])
        end
    end
    if #messages == 0 then
        return
    end
    ui2.check_targets()
    local to_list, from, typed, goes_on, shell = {}, nil, false, false, false
    local function list_them()
        if #to_list > 0 then
            lists.typed(typed)
            lists.comes_from(from)
            local fresh = show("pager", "", shell and to_list or first_part(to_list), false, goes_on, messages[#messages].id)
            if shell and not fresh then
                vim.fn.win_execute(ui2.wins.pager, "noautocmd norm! G0zb")
            end
            to_list, shell = {}, false
        end
    end
    local function put(message)
        if message.command ~= from then
            list_them()
            from, typed = message.command, false
        end
        typed, shell = typed or message.typed, shell or is_shell(message)
        if #to_list == 0 then
            goes_on = message.append
        end
        if not message.append and #to_list > 0 then
            to_list[#to_list + 1] = { 0, "\n", 0 }
        end
        for _, chunk in ipairs(message.content) do
            -- Its dots while it waits for a command that prints faster than it reads
            local text = chunk[2]:gsub("%.%.%.\n\r[%. ]*\r?", "… only the beginning and the end\n")
            to_list[#to_list + 1] = { 0, (text:gsub("\r+\n", "\n"):gsub("\r", "")), chunk[3] }
        end
    end
    local became_list = false
    for _, message in ipairs(messages) do
        -- What a typed command says while a list is there belongs under it
        if is_shell(message) or (message.typed and (became_list or lists.shown())) then
            put(message)
        elseif message.typed and not fits_with(message) then
            vim.tbl_map(put, said.messages)
            said.messages = {}
            became_list = true
        else
            add(message)
        end
    end
    list_them()
    if #notes > 0 then
        draw()
        set_clock()
    end
end

local function try_to_show()
    if not pcall(show_waiting) then
        pcall(M.clear)
    end
end

local DROPPED = { bufwrite = true, undo = true, search_count = true } -- the status line says these
local THEIRS = { empty = true, search_cmd = true, wildlist = true, confirm = true, confirm_sub = true, return_prompt = true }

-- Stands before ui2's own callback and keeps the messages that are for the corner.
function M.before(callback)
    local function before(event, ...)
        if event ~= "msg_show" or not show then
            if #waiting > 0 and not vim.in_fast_event() and (event == "msg_history_show" or event == "msg_clear") then
                try_to_show()
            end
            return callback(event, ...)
        end
        local kind, content, replace_last, _, append, id, trigger = ...
        if DROPPED[kind] then
            return true
        end
        if THEIRS[kind] or trigger == "list_cmd" or kind == "list_cmd" or ui2.cmd.prompt or ui2.cmd.expand > 0 then
            if #waiting > 0 and not vim.in_fast_event() then
                try_to_show()
            end
            lists.typed(trigger ~= "")
            lists.comes_from(lists.command())
            local answer = callback(event, ...)
            lists.to_beginning()
            return answer
        end
        if kind == "" and content[1] and content[1][2]:find("^%.%.%.\n\r") then
            kind, append = "shell_out", true -- see show_waiting
        end
        local before = waiting[#waiting]
        if append and before and before.command == lists.command() then
            vim.list_extend(before.content, content)
        else
            waiting[#waiting + 1] = {
                kind = kind, content = content, replace_last = replace_last, append = append, id = id,
                -- What comes while a :w asks something is not from that :w
                typed = trigger == "typed_cmd" and not asking(),
                command = lists.command(),
            }
            local newest = waiting[#waiting]
            if newest.typed then
                -- The beginning and the end of what a command says
                if #waiting > MOST_LINES + MOST_WAITING then
                    local kept = vim.list_slice(waiting, 1, MOST_LINES)
                    kept[#kept + 1] = vim.tbl_extend("force", newest, { content = { { 0, "… :messages shows all of it", 0 } } })
                    waiting = vim.list_extend(kept, waiting, #waiting - MOST_WAITING / 2)
                end
            elseif #waiting > MOST_WAITING and not is_shell(newest) then
                waiting = vim.list_slice(waiting, MOST_WAITING / 2)
            end
        end
        -- vim.uv.now() stands still while a command runs
        local now = vim.uv.hrtime() / 1e6
        if not called then
            called = true
            shown_at = shown_at or 0
            local rest = DRAW_MS - (now - shown_at)
            shown_at = math.max(now, shown_at + DRAW_MS)
            if rest <= 0 or vim.in_fast_event() then
                vim.schedule(try_to_show)
            else
                vim.defer_fn(try_to_show, math.ceil(rest))
            end
        elseif now - shown_at > 2 * DRAW_MS and not vim.in_fast_event() then
            -- A command that takes long and tells how far it is
            vim.uv.update_time()
            try_to_show()
            shown_at = now
            pcall(api.nvim__redraw, { flush = true })
            called = true -- the call from before is still to come
        end
        return true
    end
    -- Neovim stops handing messages over after a few errors here
    return function(...)
        local ok, answer = pcall(before, ...)
        if ok then
            return answer
        end
        waiting, called = {}, false
        return true
    end
end

-- Takes over what ui2 would draw in its own message window.
function M.setup(module)
    ui2 = module
    lists = require("pi.lists")
    local set_pos = ui2.msg.set_pos
    show = ui2.msg.show_msg
    ui2.msg.msg.clear = M.clear
    local group = api.nvim_create_augroup("pi.notes", { clear = true })
    api.nvim_create_autocmd({ "CursorMoved", "CursorMovedI", "TextChangedI", "WinScrolled", "WinEnter", "InsertEnter" }, {
        group = group,
        callback = function()
            if #notes > 0 and not is_free(at_top) then
                if at_top then
                    M.clear()
                else
                    pcall(draw)
                end
            end
        end,
    })
    ui2.msg.set_pos = function(target, focus)
        if target == "msg" then
            pcall(draw)
            return
        elseif target == "pager" then
            M.clear() -- they would lie on the list
        end
        set_pos(target, focus)
        if target == nil and #notes > 0 then
            pcall(draw)
        end
    end
    api.nvim_create_autocmd("BufWinEnter", {
        group = group,
        callback = function(event)
            if #notes > 0 and (event.match:find("^pi%-files://") or vim.bo[event.buf].buftype == "help") then
                M.clear()
            end
        end,
    })
    -- :%bd takes the text away under the window
    api.nvim_create_autocmd({ "BufUnload", "BufWipeout" }, {
        group = group,
        callback = function(event)
            if event.buf == ui2.bufs.msg then
                M.clear()
            end
        end,
    })
end

return M
