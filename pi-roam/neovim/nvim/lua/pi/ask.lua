-- A question in a float of our own: a title, what it is about, and the answers
-- with their keys. Waits for the answer (keyboard or click) and returns its key.
local api = vim.api
local util = require("pi.util")
local M = { open = false }

local NS = api.nvim_create_namespace("pi.ask")
local GAP = "   "

-- Lines are lists of { text, highlight }.
local function draw(buf, lines)
    local texts = {}
    for nth, chunks in ipairs(lines) do
        local text = {}
        for _, chunk in ipairs(chunks) do
            text[#text + 1] = chunk[1]
        end
        texts[nth] = table.concat(text)
    end
    api.nvim_buf_set_lines(buf, 0, -1, false, texts)
    for nth, chunks in ipairs(lines) do
        local col = 0
        for _, chunk in ipairs(chunks) do
            if chunk[2] and chunk[1] ~= "" then
                api.nvim_buf_set_extmark(buf, NS, nth - 1, col, { end_col = col + #chunk[1], hl_group = chunk[2] })
            end
            col = col + #chunk[1]
        end
    end
end

local function line_width(chunks)
    local width = 0
    for _, chunk in ipairs(chunks) do
        width = width + util.width(chunk[1])
    end
    return width
end

-- Cuts the last chunk that does not fit, and drops what comes after it.
local function fit(chunks, width)
    local kept, left = {}, width
    for _, chunk in ipairs(chunks) do
        local wide = util.width(chunk[1])
        if wide > left then
            if left > 0 then
                kept[#kept + 1] = { util.cut(chunk[1], left), chunk[2] }
            end
            return kept
        end
        kept[#kept + 1] = chunk
        left = left - wide
    end
    return kept
end

-- Where to put a frame of this outer size: the middle, unless one of our frames
-- under it would then show an edge within two cells of an edge of ours. Two frames
-- that close look like a mistake: then the new one covers the old one.
local function place_for(width, height)
    local box = {
        top = math.max(0, math.floor((vim.o.lines - height - 1) * 0.4)),
        left = math.max(0, math.floor((vim.o.columns - width) / 2)),
    }
    box.bottom, box.right = box.top + height, box.left + width
    for _, win in ipairs(api.nvim_tabpage_list_wins(0)) do
        if vim.w[win].pi_frame then
            local config = api.nvim_win_get_config(win)
            local edge = config.border and config.border ~= "none" and 2 or 0
            local under = { top = config.row, left = config.col }
            under.bottom, under.right = under.top + config.height + edge, under.left + config.width + edge
            local close, larger = false, {}
            for side, at in pairs(under) do
                close = close or math.abs(at - box[side]) <= 2
                larger[side] = ((side == "top" or side == "left") and math.min or math.max)(at, box[side])
            end
            if close then
                box = larger
            end
        end
    end
    return box
end

local last_key = nil

-- spec.title, spec.lines, spec.buttons = { { key, label }, … }, spec.cancel = key
-- An error of something in the background does not end the waiting for a key: it comes
-- out with the next one, which is lost. While one is pending no function in an
-- expression runs, and that shows it. A key of ours is then lost in place of the user's.
local WAKE = "<F37>"

local function wake_on_errors()
    local timer = assert(vim.uv.new_timer())
    local watch = { waiting = false }
    timer:start(25, 25, vim.schedule_wrap(function()
        if not watch.waiting then
            return
        end
        local ok, drawn = pcall(api.nvim_eval_statusline, "%{len([])}", {})
        if ok and drawn.str == "" then
            watch.waiting = false
            api.nvim_feedkeys(vim.keycode(WAKE), "int", false)
        end
    end))
    function watch.stop()
        watch.waiting = false
        timer:stop()
        timer:close()
    end
    return watch
end

function M.ask(spec)
    require("pi.notes").clear()
    local buttons = spec.buttons
    local widest = util.width(spec.title) + 2
    for _, chunks in ipairs(spec.lines) do
        widest = math.max(widest, line_width(chunks))
    end
    local bar, places, at = {}, {}, 1
    for nth, button in ipairs(buttons) do
        if nth > 1 then
            bar[#bar + 1] = { GAP }
            at = at + #GAP
        end
        bar[#bar + 1] = { button[1], "PiKey" }
        bar[#bar + 1] = { " " .. button[2], "PiMuted" }
        local wide = util.width(button[1]) + 1 + util.width(button[2])
        places[#places + 1] = { key = button[1], first = at, last = at + wide - 1 }
        at = at + wide
    end
    widest = math.max(widest, line_width(bar), 24)
    local width = math.min(widest + 2, vim.o.columns - 4)
    local room = math.max(1, vim.o.lines - 9)
    local box = place_for(width + 2, math.min(#spec.lines, room) + 5)
    width = box.right - box.left - 2
    local height = box.bottom - box.top - 2
    local shown = math.min(#spec.lines, height - 3)

    local text = api.nvim_create_buf(false, true)
    vim.bo[text].bufhidden = "wipe"
    local win = api.nvim_open_win(text, false, {
        relative = "editor",
        width = width,
        height = height,
        row = box.top,
        col = box.left,
        style = "minimal",
        border = "rounded",
        title = { { " " .. util.cut(spec.title, width - 2) .. " ", "PiFloatTitle" } },
        zindex = 180,
        noautocmd = true,
    })
    vim.w[win].pi_frame = true
    vim.w[win].pi_question = true
    vim.wo[win].wrap = false
    vim.wo[win].winhighlight = "Normal:NormalFloat"

    local top = 0
    local function render()
        local lines = { {} }
        for nth = 1, shown do
            local chunks = vim.list_extend({ { " " } }, spec.lines[top + nth])
            lines[nth + 1] = fit(chunks, width - 1)
        end
        if top + shown < #spec.lines then
            lines[shown + 1] = { { (" … %d more, j shows them"):format(#spec.lines - top - shown + 1), "PiFaint" } }
        end
        while #lines < height - 1 do
            lines[#lines + 1] = {}
        end
        lines[height] = vim.list_extend({ { " " } }, bar)
        api.nvim_buf_clear_namespace(text, NS, 0, -1)
        draw(text, lines)
        vim.cmd.redraw()
    end

    local function clicked()
        local mouse = vim.fn.getmousepos()
        if mouse.winid ~= win or mouse.line ~= height then
            return nil
        end
        for _, place in ipairs(places) do
            if mouse.wincol - 1 >= place.first and mouse.wincol - 1 <= place.last + 1 then
                return place.key
            end
        end
    end

    M.open = true
    local answer
    local errors = {}
    local watch = wake_on_errors()
    while not answer do
        render()
        watch.waiting = true
        local ok, key = pcall(vim.fn.getcharstr, -1, { cursor = "hide" })
        watch.waiting = false
        if not ok and not tostring(key):find("Keyboard interrupt") and #errors < 20 then
            -- An error of something in the background, which ends the waiting
            errors[#errors + 1] = tostring(key)
            goto continue
        end
        local name = ok and vim.fn.keytrans(key) or "<C-C>"
        if name == WAKE then
            goto continue
        end
        last_key = ok and key or nil
        if name == "<Esc>" or name == "<C-C>" or name == "q" then
            answer = spec.cancel
        elseif name == "j" or name == "<Down>" or name == "<ScrollWheelDown>" then
            top = math.max(0, math.min(top + 1, #spec.lines - shown))
        elseif name == "k" or name == "<Up>" or name == "<ScrollWheelUp>" then
            top = math.max(0, top - 1)
        elseif name == "<LeftMouse>" then
            answer = clicked()
        else
            for _, button in ipairs(buttons) do
                if name == button[1] or name:lower() == button[1] then
                    answer = button[1]
                end
            end
            if not answer and #buttons == 1 and not name:find("Mouse") then
                answer = buttons[1][1]
            end
        end
        ::continue::
    end
    watch.stop()
    M.open = false
    if last_key and vim.fn.keytrans(last_key):find("Left") then
        util.end_click()
    end
    pcall(api.nvim_win_close, win, true)
    require("pi.notes").settle()
    vim.schedule(function()
        for _, problem in ipairs(errors) do
            api.nvim_echo({ { (problem:gsub("^Vim:", "")), "ErrorMsg" } }, false, {}) -- :messages has it
        end
    end)
    vim.cmd.redraw()
    return answer
end

-- Something to read, closed by any key. A key that begins a command also does what
-- it does: without its ":" the letters of :bd would change the text below.
-- Nothing of it is cut off: long lines go on below.
function M.tell(title, lines)
    local room, all = math.max(20, vim.o.columns - 7), {}
    for _, chunks in ipairs(lines) do
        local text, group = chunks[1] and chunks[1][1] or "", chunks[1] and chunks[1][2]
        if #chunks ~= 1 or util.width(text) <= room then
            all[#all + 1] = chunks
        else
            local line = ""
            local function add(part)
                if line ~= "" and vim.trim(line) ~= "" and util.width(line .. part) > room then
                    all[#all + 1] = { { (line:gsub("%s+$", "")), group } }
                    line = "  "
                end
                line = line .. part
            end
            for word in text:gmatch("%s*%S+") do
                if vim.trim(line) == "" then
                    word = line == "" and word or vim.trim(word)
                end
                if util.width(word) > room - 2 then
                    for _, letter in ipairs(vim.fn.split(word, "\\zs")) do
                        add(letter)
                    end
                else
                    local before = #all
                    add(word)
                    if #all > before then
                        line = "  " .. vim.trim(word)
                    end
                end
            end
            all[#all + 1] = { { line, group } }
        end
    end
    lines = all
    M.ask({ title = title, lines = lines, buttons = { { "q", "Close" } }, cancel = "q" })
    local key = last_key and vim.fn.keytrans(last_key) or ""
    if key:find("^[:/?]$") or (key:find("^<[CDM]%-") and key ~= "<C-C>") then
        api.nvim_feedkeys(last_key, "mit", false)
    end
end

return M
