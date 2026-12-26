-- Brackets and quotes come in pairs while typing. Each function looks at the text and gives
-- Neovim keys to take as if typed, and does nothing else: so u, a dot, a count and more
-- cursors treat the pair as any other text. "<C-g>U" keeps the insertion in one.
-- None is an <expr> mapping: Neovim asks those ahead, before what was typed quickly, or
-- comes from a macro, is in the text.
local api = vim.api
local util = require("pi.util")
local pairs_of_m = require("pi.pairs")
local M = {}

local BRACKETS = { ["("] = ")", ["["] = "]", ["{"] = "}" }
local STRAIGHT = { ['"'] = '"', ["'"] = "'", ["`"] = "`" }
local CURLY = { ["“"] = "”", ["‘"] = "’" }
local CLOSES = vim.tbl_extend("error", BRACKETS, STRAIGHT, CURLY)
local CLOSERS = {}
for _, close in pairs(CLOSES) do
    CLOSERS[close] = true
end

-- What <CR> between brackets goes on with, once Neovim has indented the line it made
local CLOSER, INSIDE = "<Plug>(pi-autopairs-closer)", "<Plug>(pi-autopairs-inside)"

-- Not in Replace mode, whose keys are those of insert mode, nor where text is no file's:
-- the finder, the file viewer, a prompt, the command history.
local function wanted()
    return vim.fn.mode() == "i" and util.is_file(api.nvim_get_current_buf()) and vim.fn.getcmdwintype() == ""
end

local function press(keys)
    api.nvim_feedkeys(vim.keycode(keys), "ni", false)
end

local function completing()
    return vim.fn.mode(1) ~= "i" or vim.fn.pumvisible() == 1
end

-- An abbreviation is not looked for before keys that come from a mapping. "<C-]>" does it.
local function after_word(typed, keys)
    return (completing() or vim.fn.match(typed, "^\\k") == 0) and keys or "<C-]>" .. keys
end

-- Whether it holds for the text before and after the cursor, and at every other cursor:
-- Neovim repeats there what was typed here, and does not ask again.
local function everywhere(check)
    local function holds(row, col)
        local line = api.nvim_buf_get_lines(0, row, row + 1, false)[1] or ""
        return check(line:sub(1, col), line:sub(col + 1))
    end
    local here = api.nvim_win_get_cursor(0)
    if not holds(here[1] - 1, here[2]) then
        return false
    elseif vim.v.count > 1 then
        return true -- with a count, the other cursors get their text only at <Esc>
    end
    for _, mark in ipairs(api.nvim_buf_get_extmarks(0, api.nvim_create_namespace("nvim.multicursor"), 0, -1, {})) do
        if not holds(mark[2], mark[3]) then
            return false
        end
    end
    return true
end

local function escaped(before)
    return #before:match("\\*$") % 2 == 1
end

-- Whether a string with these quotes is still open at the end of the text.
local function in_string(before, quote)
    local open, from = false, 1
    while true do
        local at = before:find("[\\" .. quote .. "]", from)
        if not at then
            return open
        elseif before:sub(at, at) == "\\" then
            from = at + 2
        else
            if quote ~= "'" or not pairs_of_m.apostrophe(before, at, at) then
                open = not open
            end
            from = at + 1
        end
    end
end

-- Whether a quote typed here begins something: not in don't, not at the end of a string,
-- not as the third of """ or ```, and not in Rust, where ' is mostly a lifetime
local function begins(quote, before)
    if pairs_of_m.letter_before(before, #before + 1) then
        return false
    end
    return CURLY[quote] ~= nil
        or not (quote == "'" and vim.bo.filetype == "rust") and before:sub(-1) ~= quote and not in_string(before, quote)
end

-- Whether nothing stands behind the cursor that the pair would be meant to enclose
local function free(before, after)
    local quote = after:sub(1, 1)
    return after == "" or after:find("^[%s%)%]},;:.?>]") ~= nil or after:find("^</") ~= nil
        or vim.startswith(after, "”") or vim.startswith(after, "’")
        or STRAIGHT[quote] ~= nil and in_string(before, quote)
end

-- A bracket or quote, of either end
function M.char(char)
    if wanted() then
        if CLOSERS[char] and everywhere(function(before, after)
            return vim.startswith(after, char) and not escaped(before)
        end) then
            return press(after_word(char, "<C-g>U<Right>"))
        elseif CLOSES[char] and everywhere(function(before, after)
            return not escaped(before) and (BRACKETS[char] or begins(char, before)) and free(before, after)
        end) then
            return press(after_word(char, char .. CLOSES[char] .. "<C-g>U<Left>"))
        end
    end
    press(after_word(char, char))
end

-- Whether every cursor is in an empty pair, not between two strings as in "a"|"b"
local function in_empty(kinds)
    return everywhere(function(before, after)
        for open, close in pairs(kinds) do
            if vim.endswith(before, open) and vim.startswith(after, close) then
                local rest = before:sub(1, -#open - 1)
                return not escaped(rest) and (BRACKETS[open] ~= nil or begins(open, rest))
            end
        end
        return false
    end)
end

function M.backspace()
    press(wanted() and not completing() and in_empty(CLOSES) and "<BS><Del>" or "<BS>")
end

function M.enter()
    local between = wanted() and not completing() and in_empty(BRACKETS)
    if between then
        api.nvim_feedkeys(vim.keycode(CLOSER), "mi", false) -- comes after the keys below
    end
    press(after_word("<CR>", "<CR>"))
end

-- Of this line, and of the one above it
local function indents()
    local lnum = vim.fn.line(".")
    return vim.fn.indent(lnum), vim.fn.indent(lnum - 1)
end

-- The closer goes below its opener's line, also where the file's type has it further in
vim.keymap.set("i", CLOSER, function()
    local now, above = indents()
    local step, back = vim.fn.shiftwidth(), ""
    if now > above and above % step == 0 then
        back = ("<C-d>"):rep(math.ceil((now - above) / step))
    elseif now > above and vim.fn.col(".") <= #vim.fn.getline("."):match("^%s*") + 1 then
        back = "0<C-d>" .. vim.fn.getline(vim.fn.line(".") - 1):match("^%s*") -- <C-d> knows whole steps only
    end
    api.nvim_feedkeys(vim.keycode(INSIDE), "mi", false)
    return back .. "<Up><End><CR>"
end, { expr = true })

-- The line between them goes one step in, unless the file's type did that or it is a comment
vim.keymap.set("i", INSIDE, function()
    local now, above = indents()
    return now <= above and not api.nvim_get_current_line():find("%S") and "<C-t>" or ""
end, { expr = true })

return M
