-- The fuzzy finder's window: one frame we draw ourselves, so that every line
-- joins. The frame, the list and the count are text in one float; the prompt and
-- the preview are floats without a border lying in it.
--
--   ╭───────────────┬──────────────╮
--   │ ⌕ query   12/340 …
--   ├───────────────┬──────────────┤
--   │ list          │ preview      │
--   ╰───────────────┴──────────────╯
local api = vim.api
local util = require("pi.util")
local icons = require("pi.icons")
local Engine = require("pi.find.engine")

local M = {}

local NS = api.nvim_create_namespace("pi.find")
local PREVIEW_NS = api.nvim_create_namespace("pi.find.preview")
local PREVIEW_FROM = 104 -- the frame's width from which the preview stands beside
local PREVIEW_DELAY_MS = 25

local state = nil -- the open finder

-- Size ----------------------------------------------------------------------------

local function layout()
    local columns, lines = vim.o.columns, vim.o.lines - vim.o.cmdheight - 1
    local width = columns < 76 and columns - 2 or math.min(170, math.max(74, math.floor(columns * 0.88)))
    local height = lines < 26 and lines - 1 or math.min(44, math.max(22, math.floor(lines * 0.8)))
    width, height = math.max(20, math.min(width, columns)), math.max(6, math.min(height, lines))
    local place = {
        width = width,
        height = height,
        row = math.max(0, math.floor((lines - height) * 0.45)),
        col = math.max(0, math.floor((columns - width) / 2)),
        rows = height - 4, -- rows of the list
    }
    place.beside = width >= PREVIEW_FROM and state.preview_wanted and not state.source.no_preview
    place.list = place.beside and math.floor((width - 3) * 0.44) or width - 2
    return place
end

local function prompt_lead()
    return icons.shown and 4 or 2 -- frame, air, icon and its space
end

local function float(buf, enter, config)
    config = vim.tbl_extend("force", { relative = "editor", style = "minimal", border = "none", noautocmd = true }, config)
    local win = api.nvim_open_win(buf, enter, config)
    vim.wo[win].winhighlight = "Normal:NormalFloat,EndOfBuffer:NormalFloat"
    vim.wo[win].wrap = false
    vim.wo[win].winblend = 0
    return win
end

-- Drawing -------------------------------------------------------------------------

-- Collects text and highlights for one screen row.
local Row = {}
Row.__index = Row

local function new_row()
    return setmetatable({ parts = {}, bytes = 0, cells = 0, highlights = {} }, Row)
end

function Row:add(text, group)
    if text == "" then
        return self
    end
    if group then
        self.highlights[#self.highlights + 1] = { self.bytes, self.bytes + #text, group }
    end
    self.parts[#self.parts + 1] = text
    self.bytes = self.bytes + #text
    self.cells = self.cells + util.width(text)
    return self
end

function Row:pad(cells, group)
    return self:add((" "):rep(math.max(0, cells - self.cells)), group)
end

-- A piece of the entry's text: `from` is the byte of the entry it starts with.
function Row:piece(text, from, group, marks, skip)
    skip = skip or 0
    local start = self.bytes
    self:add(text, group)
    local run
    for at = skip + 1, #text + 1 do
        if at <= #text and marks[from + at - skip - 1] then
            run = run or at
        elseif run then
            self.highlights[#self.highlights + 1] = { start + run - 1, start + at - 1, "PiMatch" }
            run = nil
        end
    end
    return self
end

local function clean(text)
    return (text:gsub("[%c]", " "))
end

-- One entry as a row of `width` cells.
local function draw_entry(row, nth, width)
    local engine = state.engine
    local entry = { text = engine.raw[nth], data = engine.data[nth] }
    local shown = state.source.row(entry, #engine.parsed.words > 0)
    local marks = engine:marks(nth)
    local limit = row.cells + width - 1
    row:add(state.marked[nth] and "▌" or " ", "PiAccent")
    row:add(("  "):rep(shown.indent or 0))
    local glyph, group
    if shown.icon then -- none where every row would have the same
        glyph, group = icons.get(shown.icon)
    end
    if glyph then
        row:add(glyph, group)
    end
    local note = shown.note and util.cut(shown.note, 18) or ""
    if util.width(note) > width * 0.4 or (shown.key and width < 56) then
        note = ""
    end
    if note ~= "" then
        limit = limit - util.width(note) - 2
    end
    if shown.key then
        -- As many of the keys as fit; all of them can be searched for
        local column = width < 56 and 14 or 20
        local key = util.key_names(shown.key, column)
        row:piece(key, shown.name[2] + 3, "PiKey", marks)
        row:add((" "):rep(math.max(column - util.width(key), 0) + 1))
    end
    -- Where a line of text is from: at the right edge, so that the code starts in
    -- one column. The folder gives way first, from its left.
    local place, place_folder
    if shown.place then
        local most = math.floor(width * (width < 50 and 0.4 or 0.45))
        place = util.cut_left(shown.place, most)
        place_folder = util.cut_folder(shown.place_folder, most - util.width(place))
        if util.width(place_folder) < 4 and place_folder ~= shown.place_folder then
            place_folder = ""
        end
        limit = limit - util.width(place) - util.width(place_folder) - 2
    end
    local from, to = shown.name[1], shown.name[2]
    local name = clean(entry.text:sub(from, to))
    local room = limit - row.cells
    if shown.quiet and util.width(name) > room then
        -- Text from a file: bring the match into sight
        local first
        for at = 1, #name do
            if marks[at] then
                first = at
                break
            end
        end
        if first and util.width(name:sub(1, first)) > room - 8 then
            local start = math.max(1, first - 12)
            start = start + vim.str_utf_start(name, start)
            local rest = util.cut(name:sub(start), room - 1)
            row:piece("…" .. rest, start, "PiNote", marks, #"…")
            name = nil
        end
    end
    if name then
        row:piece(util.cut(name, room), from, "PiNote", marks)
    end
    if shown.folder and shown.folder[2] > 0 then
        local folder = clean(entry.text:sub(1, shown.folder[2]))
        room = limit - row.cells - 2
        if room >= 4 then
            local short = util.cut_folder(folder, room)
            row:add("  ")
            if short == folder then
                row:piece(folder, 1, "PiMuted", marks)
            else
                row:piece(short, #folder - (#short - #"…") + 1, "PiMuted", marks, #"…")
            end
        end
    end
    if shown.after and limit - row.cells > #shown.after + 2 then
        row:add("  " .. shown.after, "PiMuted")
    end
    if place then
        row:pad(limit + 2)
        row:add(place_folder, "PiFaint")
        row:add(place, "PiMuted")
    end
    if note ~= "" then
        row:pad(limit + 2)
        row:add(note, shown.note_group)
    end
end

local function count_text()
    local engine = state.engine
    if state.source.live and not state.needle then
        return ""
    end
    local busy = engine:busy()
    local hits, all = #engine.hits, engine.count
    local text = (hits == all or state.source.live) and tostring(hits) or ("%d/%d"):format(hits, all)
    if state.run and state.run.capped then
        text = text .. "+"
    end
    return text .. (busy and " …" or "")
end

local function empty_text()
    local engine, source = state.engine, state.source
    if engine.problem then
        return engine.problem
    elseif source.live and not state.needle then
        return source.waiting
    elseif engine:busy() then
        return nil
    elseif engine.count == 0 then
        return source.live and source.nothing or source.empty
    end
    return source.nothing
end

local function draw()
    if not state or not state.place then
        return
    end
    local place, engine = state.place, state.engine
    local width, list = place.width, place.list
    local ranked = state.ranked
    local lines, highlights = {}, {}
    local function push(row)
        lines[#lines + 1] = table.concat(row.parts)
        highlights[#lines] = row
    end
    local right = place.beside and width - 3 - list or 0
    local function rule(left, middle, last)
        local text = place.beside and ("─"):rep(list) .. middle .. ("─"):rep(right) or ("─"):rep(width - 2)
        return new_row():add(left .. text .. last, "PiFrame")
    end

    push(new_row():add("╭" .. ("─"):rep(width - 2) .. "╮", "PiFrame"))
    local prompt = new_row():add("│", "PiFrame"):add(" ")
    local glyph = icons.get("search")
    if glyph then
        prompt:add(glyph, "PiMuted")
    end
    local count = count_text()
    prompt:pad(width - 2 - util.width(count)):add(count, "PiFaint"):add(" "):add("│", "PiFrame")
    push(prompt)
    push(rule("├", "┬", "┤"))

    local empty = #ranked == 0 and empty_text()
    for nth = 1, place.rows do
        local row = new_row():add("│", "PiFrame")
        local entry = ranked[state.top + nth]
        if entry then
            local start = row.bytes
            draw_entry(row, entry, list)
            row:pad(1 + list)
            if state.top + nth == state.picked then
                row.picked = { start, row.bytes }
            end
        elseif nth == 1 and empty then
            row:add("  " .. util.cut(empty, list - 3), engine.problem and "PiMuted" or "PiFaint")
        end
        row:pad(1 + list)
        if place.beside then
            row:add("│", "PiFrame"):pad(width - 1)
        end
        row:add("│", "PiFrame")
        push(row)
    end
    push(rule("╰", "┴", "╯"))

    vim.bo[state.frame_buf].modifiable = true
    api.nvim_buf_set_lines(state.frame_buf, 0, -1, false, lines)
    vim.bo[state.frame_buf].modifiable = false
    api.nvim_buf_clear_namespace(state.frame_buf, NS, 0, -1)
    for nth, row in ipairs(highlights) do
        if row.picked then
            api.nvim_buf_set_extmark(state.frame_buf, NS, nth - 1, row.picked[1], { end_col = row.picked[2], hl_group = "PiPicked", priority = 90 })
        end
        for order, piece in ipairs(row.highlights) do
            api.nvim_buf_set_extmark(state.frame_buf, NS, nth - 1, piece[1], { end_col = piece[2], hl_group = piece[3], priority = 100 + math.min(order, 90) })
        end
    end
end

-- Preview ---------------------------------------------------------------------------

local function preview_shown()
    return state.place.beside or state.only_preview
end

local function hide_preview()
    if state.preview_win then
        pcall(api.nvim_win_close, state.preview_win, true)
        state.preview_win = nil
    end
end

local function show_preview()
    if not state or not state.place or not preview_shown() then
        return
    end
    local place = state.place
    local config = {
        width = place.beside and place.width - 4 - place.list or place.width - 3,
        height = place.rows,
        row = place.row + 3,
        col = place.col + (place.beside and place.list + 3 or 2),
        zindex = 62,
        focusable = false,
    }
    if state.preview_win then
        config.relative = "editor"
        api.nvim_win_set_config(state.preview_win, config)
    else
        state.preview_win = float(state.preview_buf, false, config)
        vim.wo[state.preview_win].scrolloff = 0
    end
    local entry = state.ranked[state.picked]
    local target = entry and state.source.target({ text = state.engine.raw[entry], data = state.engine.data[entry] })
    local id = target and (target.path or target.buf)
    if id ~= state.previewed then
        state.previewed = id
        local path = target and (target.path or api.nvim_buf_get_name(target.buf))
        if not target then
            vim.bo[state.preview_buf].modifiable = true
            api.nvim_buf_set_lines(state.preview_buf, 0, -1, false, {})
            vim.bo[state.preview_buf].modifiable = false
        elseif target.buf then
            require("pi.preview").from_buffer(state.preview_buf, target.buf)
        else
            require("pi.preview").fill(state.preview_buf, path)
        end
        api.nvim_win_set_cursor(state.preview_win, { 1, 0 })
    end
    api.nvim_buf_clear_namespace(state.preview_buf, PREVIEW_NS, 0, -1)
    local count = api.nvim_buf_line_count(state.preview_buf)
    if target and target.line and target.line <= count then
        api.nvim_win_call(state.preview_win, function()
            api.nvim_win_set_cursor(0, { target.line, 0 })
            vim.cmd("normal! zz")
        end)
        api.nvim_buf_set_extmark(state.preview_buf, PREVIEW_NS, target.line - 1, 0, { line_hl_group = "PiPicked", priority = 50 })
    elseif target then
        api.nvim_win_call(state.preview_win, function()
            vim.fn.winrestview({ topline = 1, lnum = 1, col = 0 })
        end)
    end
end

local function preview_soon()
    if not state.place or not preview_shown() then
        hide_preview()
        return
    end
    state.preview_timer:start(PREVIEW_DELAY_MS, 0, vim.schedule_wrap(show_preview))
end

-- The list ----------------------------------------------------------------------------

local function clamp()
    local rows, count = state.place.rows, #state.ranked
    state.picked = math.max(1, math.min(state.picked, count))
    if state.picked <= state.top then
        state.top = state.picked - 1
    elseif state.picked > state.top + rows then
        state.top = state.picked - rows
    end
    state.top = math.max(0, math.min(state.top, count - rows))
end

local function pick(nth)
    if #state.ranked == 0 then
        return
    end
    state.moved = true
    state.picked = nth
    clamp()
    draw()
    preview_soon()
end

-- New results. The picked row keeps its place on the screen while they stream in,
-- once the user has moved; before that the best match is picked.
local function changed(engine)
    if not state or state.engine ~= engine then
        return
    end
    local before = state.ranked[state.picked]
    state.ranked = engine:ranked()
    if state.moved and before then
        local offset = state.picked - state.top
        local where
        for nth, entry in ipairs(state.ranked) do
            if entry == before then
                where = nth
                break
            end
        end
        if where then
            state.picked, state.top = where, where - offset
        end
    else
        state.picked, state.top = 1, 0
        -- The outline starts at the function the cursor is in
        local line = state.source.start_at
        if line and #engine.parsed.words == 0 then
            for nth, entry in ipairs(state.ranked) do
                if engine.data[entry].line > line then
                    break
                end
                state.picked = nth
            end
            state.top = math.max(0, state.picked - math.floor(state.place.rows / 2))
        end
    end
    clamp()
    draw()
    if state.ranked[state.picked] ~= state.shown_entry or not state.preview_win then
        state.shown_entry = state.ranked[state.picked]
        preview_soon()
    end
end

-- Reading -----------------------------------------------------------------------------

-- One reading of a source. stop() ends its program and drops what still comes.
local function start_run(...)
    if state.run then
        state.run.stop()
    end
    local engine, run = state.engine, {}
    local process, stopped = nil, false
    state.run = run
    function run.stop()
        if not stopped then
            stopped = true
            if process then
                pcall(process.kill, process, "sigterm")
            end
            if run.capped then
                engine:finish()
            end
        end
    end
    function run.add(entries)
        if not stopped then
            engine:add(entries)
        end
    end
    function run.finish(problem)
        if not stopped then
            engine:finish(problem)
        end
    end
    function run.process(command, on_data, on_end)
        if stopped then
            return
        end
        local ok, handle = pcall(vim.system, command, {
            cwd = state and state.folder,
            env = util.GIT_ENV,
            text = false,
            stdin = false,
            stderr = false,
            stdout = function(_, data)
                if not stopped then
                    on_data(data)
                end
            end,
        }, function(result)
            if not stopped then
                on_end(result.code)
            end
        end)
        if ok then
            process = handle
        else
            run.finish("Could not start " .. command[1])
        end
    end
    -- Plain Lua in small steps
    function run.steps(work)
        local started
        local step = coroutine.create(work)
        function run.pause()
            if vim.uv.hrtime() - started > 4e6 then
                coroutine.yield()
            end
        end
        local function go()
            if stopped then
                return
            end
            started = vim.uv.hrtime()
            local ok, problem = coroutine.resume(step)
            engine.longest = math.max(engine.longest, (vim.uv.hrtime() - started) / 1e6)
            if not ok then
                run.finish(util.plain_error(problem))
            elseif coroutine.status(step) ~= "dead" then
                vim.defer_fn(go, 1)
            end
        end
        go()
    end
    state.source.read(run, ...)
end

local function search()
    local engine, source = state.engine, state.source
    local text = api.nvim_buf_get_lines(state.prompt_buf, 0, 1, false)[1] or ""
    if text == (state.asked or "") then
        return
    end
    state.asked = text
    state.moved = false
    state.waiting = false
    if not source.live then
        engine:query(text)
        return
    end
    local parsed = require("pi.find.match").parse(text, vim.o.ignorecase, vim.o.smartcase)
    local needle = source.needle(parsed)
    local covered = needle and state.needle and state.exact_case == parsed.exact_case and needle:find(state.needle, 1, true) and not state.run.capped
    state.search_timer:stop()
    if covered then
        engine:query(text)
        return
    end
    if not needle then
        if state.run then
            state.run.stop()
        end
        state.needle = nil
        engine.text = text
        engine:reset()
        engine:finish()
        return
    end
    state.waiting = true
    -- A short pause, so that quick typing does not start a program per letter
    state.search_timer:start(state.needle and 60 or 20, 0, vim.schedule_wrap(function()
        if not state or state.engine ~= engine then
            return
        end
        state.waiting = false
        state.needle, state.exact_case = needle, parsed.exact_case
        engine.text = text
        engine:reset()
        start_run(needle, parsed.exact_case)
    end))
end

-- Keys typed faster than the list follows ("app", Enter in one go) mean the list
-- of what was typed: look at the prompt now and wait a moment for its matches.
-- all: what is about to happen takes every match, so wait for the last of them.
local function catch_up(all)
    search()
    local engine = state.engine
    local source = state.source
    local function behind()
        return state and state.engine == engine
            and (state.waiting or (all and engine:busy()) or engine:unjudged() or (source.live and engine.reading and engine.count == 0))
    end
    if behind() then
        vim.wait(all and 3000 or source.live and 400 or 250, function()
            return not behind()
        end, 1)
    end
    if state and state.engine == engine and engine.dirty then
        changed(engine)
    end
end

-- Opening and closing --------------------------------------------------------------------

local function arrange()
    state.place = layout()
    local place = state.place
    local frame = { relative = "editor", width = place.width, height = place.height, row = place.row, col = place.col }
    local lead = prompt_lead()
    local prompt = {
        relative = "editor",
        width = math.max(4, place.width - lead - 17),
        height = 1,
        row = place.row + 1,
        col = place.col + lead,
    }
    if state.frame_win then
        api.nvim_win_set_config(state.frame_win, frame)
        api.nvim_win_set_config(state.prompt_win, prompt)
    else
        require("pi.notes").clear()
        frame.zindex, frame.focusable = 60, false
        prompt.zindex = 61
        state.frame_win = float(state.frame_buf, false, frame)
        vim.w[state.frame_win].pi_frame = true
        state.prompt_win = float(state.prompt_buf, true, prompt)
    end
    if state.only_preview and place.beside then
        state.only_preview = false
    end
    if not preview_shown() then
        hide_preview()
    end
end

local function placeholder()
    api.nvim_buf_clear_namespace(state.prompt_buf, NS, 0, -1)
    if (api.nvim_buf_get_lines(state.prompt_buf, 0, 1, false)[1] or "") == "" then
        api.nvim_buf_set_extmark(state.prompt_buf, NS, 0, 0, {
            virt_text = { { state.source.placeholder, "PiFaint" } },
            virt_text_pos = "overlay",
        })
    end
end

local function tear_down()
    local old = state
    if not old then
        return
    end
    state = nil
    pcall(api.nvim_del_augroup_by_name, "pi.find")
    if old.run then
        old.run.stop()
    end
    old.engine:close()
    for _, timer in ipairs({ old.preview_timer, old.search_timer }) do
        timer:stop()
        timer:close()
    end
    for _, win in ipairs({ old.preview_win or -1, old.prompt_win, old.frame_win }) do
        if api.nvim_win_is_valid(win) then
            pcall(api.nvim_win_close, win, true)
        end
    end
    for _, buf in ipairs({ old.preview_buf, old.prompt_buf, old.frame_buf }) do
        util.drop(buf)
    end
    if api.nvim_win_is_valid(old.from) then
        api.nvim_set_current_win(old.from)
    end
    require("pi.notes").settle()
end

-- Closes, and does `action` in the window the user came from. The windows go only when
-- insert mode has ended, or the cursor there would step to the left.
local function leave(action)
    if not state or state.leaving then
        return
    end
    state.leaving = true
    local function go()
        tear_down()
        if action then
            action()
        end
    end
    if api.nvim_get_mode().mode:sub(1, 1) == "i" then
        api.nvim_create_autocmd("InsertLeave", { buffer = state.prompt_buf, once = true, nested = true, callback = go })
        vim.cmd.stopinsert()
    else
        go()
    end
end

function M.close()
    leave()
end

function M.is_open()
    return state ~= nil
end

local function open_target(target, how)
    if target.keys then
        api.nvim_feedkeys(vim.keycode(target.keys), "m", false)
        return
    end
    if how then
        vim.cmd(({ vsplit = "vsplit", split = "split", tab = "tab split" })[how])
    end
    vim.cmd("normal! m'")
    if target.buf then
        if api.nvim_win_get_buf(0) ~= target.buf then
            api.nvim_win_set_buf(0, target.buf)
        end
    elseif api.nvim_buf_get_name(0) ~= target.path then
        local ok, problem = pcall(util.edit, target.path)
        if not ok then
            util.error(util.plain_error(problem))
            return
        end
    end
    if target.line then
        local line = math.min(target.line, api.nvim_buf_line_count(0))
        local text = api.nvim_buf_get_lines(0, line - 1, line, false)[1] or ""
        api.nvim_win_set_cursor(0, { line, math.min((target.col or 1) - 1, #text) })
        vim.cmd("normal! zz")
    end
end

local function target_of(entry)
    return state.source.target({ text = state.engine.raw[entry], data = state.engine.data[entry] })
end

local function open_picked(how)
    local entry = state.ranked[state.picked]
    if not entry then
        return
    end
    local target = target_of(entry)
    if target.keys == nil and not target.path and not target.buf then
        return -- a key that only works elsewhere
    end
    leave(function()
        open_target(target, how)
    end)
end

local function chosen()
    local entries = {}
    for nth, entry in ipairs(state.ranked) do
        if state.marked[entry] then
            entries[#entries + 1] = entry
        end
        if nth == #state.ranked and #entries == 0 then
            return state.ranked, false
        end
    end
    return entries, true
end

local function scroll_preview(lines)
    if state.preview_win then
        api.nvim_win_call(state.preview_win, function()
            vim.cmd(("normal! %d%s"):format(math.abs(lines), lines > 0 and vim.keycode("<C-e>") or vim.keycode("<C-y>")))
        end)
        return true
    end
end

-- Moves the list under the pointer; the picked row stays inside the window.
local function scroll_list(lines)
    local rows = state.place.rows
    state.top = math.max(0, math.min(state.top + lines, #state.ranked - rows))
    state.picked = math.max(state.top + 1, math.min(state.picked, state.top + rows))
    state.moved = true
    clamp()
    draw()
    preview_soon()
end

-- Which part of the finder is under the pointer, and which entry.
local function under_mouse()
    local mouse, place = vim.fn.getmousepos(), state.place
    local row, col = mouse.screenrow - 1 - place.row, mouse.screencol - 1 - place.col
    if row < 0 or row >= place.height or col < 0 or col >= place.width then
        return "outside"
    elseif row < 3 or row >= 3 + place.rows then
        return "frame"
    elseif state.only_preview or (place.beside and col > place.list) then
        return "preview"
    end
    local nth = state.top + row - 2
    return "list", state.ranked[nth] and nth or nil
end

local actions = {}
M.actions = actions

function actions.enter()
    open_picked()
end
function actions.vertical()
    open_picked("vsplit")
end
function actions.horizontal()
    open_picked("split")
end
function actions.tab()
    open_picked("tab")
end
function actions.down()
    pick(state.picked >= #state.ranked and 1 or state.picked + 1)
end
function actions.up()
    pick(state.picked <= 1 and #state.ranked or state.picked - 1)
end
function actions.first()
    pick(1)
end
function actions.page_down()
    pick(math.min(#state.ranked, state.picked + state.place.rows))
end
function actions.page_up()
    pick(math.max(1, state.picked - state.place.rows))
end
function actions.forward()
    if not scroll_preview(math.floor(state.place.rows / 2)) then
        actions.page_down()
    end
end
function actions.back()
    if not scroll_preview(-math.floor(state.place.rows / 2)) then
        actions.page_up()
    end
end
function actions.preview()
    if state.source.no_preview then
        return
    end
    if state.place.width >= PREVIEW_FROM then
        state.preview_wanted = not state.preview_wanted
    else
        state.only_preview = not state.only_preview
    end
    arrange()
    clamp()
    draw()
    show_preview()
end
function actions.mark()
    local entry = state.ranked[state.picked]
    if entry then
        state.marked[entry] = not state.marked[entry] or nil
        if state.picked < #state.ranked then
            pick(state.picked + 1)
        else
            draw()
        end
    end
end
function actions.mark_all()
    catch_up(true)
    local all = true
    for _, entry in ipairs(state.ranked) do
        all = all and state.marked[entry]
    end
    for _, entry in ipairs(state.ranked) do
        state.marked[entry] = not all or nil
    end
    draw()
end
function actions.open_marked()
    local entries, marked = chosen()
    if not marked then
        return open_picked()
    end
    local targets = vim.tbl_map(target_of, entries)
    leave(function()
        for nth = #targets, 1, -1 do
            open_target(targets[nth])
        end
    end)
end
function actions.quickfix()
    if state.source.no_preview then
        return
    end
    if not next(state.marked) then
        catch_up(true)
    end
    local list = {}
    for _, entry in ipairs((chosen())) do
        local target = target_of(entry)
        list[#list + 1] = {
            filename = target.path, bufnr = target.buf, lnum = target.line or 1, col = target.col or 1,
            text = util.no_nul(target.line and state.engine.raw[entry] or ""),
        }
    end
    if #list == 0 then
        return
    end
    local title = state.source.placeholder
    leave(function()
        vim.fn.setqflist({}, " ", { title = title, items = list })
        vim.cmd("botright copen")
    end)
end
function actions.help()
    require("pi.ask").tell("Finder", util.key_lines(require("pi.find.keys")))
end
function actions.cancel()
    leave()
end

local function map_keys()
    local buf = state.prompt_buf
    local function map(lhs, action, desc, waits)
        vim.keymap.set({ "i", "n" }, lhs, function()
            if state and not state.leaving then
                if waits then
                    catch_up()
                end
                action()
            end
        end, { buffer = buf, nowait = true, desc = desc })
    end
    for _, key in ipairs(require("pi.find.keys")) do
        map(key[1], actions[key[2]], key[3], key[2] ~= "cancel" and key[2] ~= "help")
    end
    map("<LeftMouse>", function()
        local part, nth = under_mouse()
        if part == "outside" then
            util.end_click()
            leave()
        elseif nth then
            pick(nth)
            if require("pi.host").touch() then
                open_picked()
            end
        end
    end, "Pick")
    map("<2-LeftMouse>", function()
        local _, nth = under_mouse()
        if nth then
            state.picked = nth
            util.end_click()
            open_picked()
        end
    end, "Open")
    -- One normal command would run in here: :bn would show a file in this one row
    for _, lhs in ipairs({ "<C-o>", "<LeftDrag>", "<LeftRelease>", "<RightMouse>", "<RightRelease>", "<MiddleMouse>", "<3-LeftMouse>" }) do
        map(lhs, function() end, "Nothing")
    end
    for lhs, lines in pairs({ ["<ScrollWheelDown>"] = 1, ["<ScrollWheelUp>"] = -1 }) do
        map(lhs, function()
            if under_mouse() == "preview" then
                scroll_preview(lines)
            else
                scroll_list(lines)
            end
        end, "Scroll")
    end
end

function M.open(name)
    if state then
        tear_down()
    end
    local source = require("pi.find.sources")[name]()
    local from = util.main_window()
    state = {
        source = source,
        folder = vim.fn.getcwd(),
        from = from,
        ranked = {}, marked = {},
        picked = 1, top = 0,
        moved = false,
        preview_wanted = true,
        only_preview = false,
        preview_timer = assert(vim.uv.new_timer()),
        search_timer = assert(vim.uv.new_timer()),
        frame_buf = api.nvim_create_buf(false, true),
        prompt_buf = api.nvim_create_buf(false, true),
        preview_buf = require("pi.preview").buffer(),
    }
    vim.bo[state.frame_buf].undolevels = -1
    vim.bo[state.prompt_buf].filetype = "pi-find"
    state.engine = Engine.new({
        mode = source.mode or "names",
        keep_order = source.keep_order,
        whole = source.whole,
        first = source.first,
    }, changed)
    arrange()
    placeholder()
    draw()
    map_keys()

    local group = api.nvim_create_augroup("pi.find", { clear = true })
    api.nvim_create_autocmd({ "TextChangedI", "TextChanged" }, {
        group = group,
        buffer = state.prompt_buf,
        callback = function()
            if api.nvim_buf_line_count(state.prompt_buf) > 1 then
                -- A paste of several lines
                local text = table.concat(api.nvim_buf_get_lines(state.prompt_buf, 0, -1, false), " ")
                api.nvim_buf_set_lines(state.prompt_buf, 0, -1, false, { text })
                api.nvim_win_set_cursor(state.prompt_win, { 1, #text })
            end
            placeholder()
            search()
        end,
    })
    api.nvim_create_autocmd("VimResized", {
        group = group,
        callback = function()
            arrange()
            clamp()
            draw()
            show_preview()
        end,
    })
    api.nvim_create_autocmd("WinLeave", {
        group = group,
        buffer = state.prompt_buf,
        callback = function()
            if state and not state.leaving then
                vim.schedule(tear_down)
            end
        end,
    })
    vim.cmd.startinsert()
    if source.live then
        state.engine:finish()
    else
        start_run()
    end
end

-- For the tests
function M.peek()
    return state
end

return M
