-- m: to the other end of a pair. Quotes are found here, in the cursor's line only; all
-- else is what % does, with the matchit that comes with Neovim. The key runs this function
-- itself, so that a dot and more cursors run it again, each at its own place.
local M = {}

-- A letter before, or after, a place in the text: of ASCII, or one of two bytes, as é
local function letter_before(text, at)
    local before = text:sub(math.max(at - 2, 1), at - 1)
    return before:find("[%w_]$") or before:find("[\195-\223][\128-\191]$")
end

local function letter_after(text, at)
    return text:find("^[%w_\195-\223]", at)
end

-- don't, l'été
local function apostrophe(text, first, last)
    return letter_before(text, first) and letter_after(text, last + 1)
end

-- Rust's &'a str
local function lifetime(text, at)
    return text:find("^'[%a_][%w_]*%f[^%w_']", at)
end

local function opens(text, at, rust)
    if text:sub(at, at) ~= "'" then
        return true
    elseif rust and lifetime(text, at) then
        return false
    end
    local before = " " .. text:sub(math.max(at - 3, 1), at - 1)
    return not letter_before(text, at) or before:find("[^%w_][rbfuRBFU][rbfRBF]?$") -- Python's f'…'
end

local function closing(text, quote, from, rust)
    local char = quote:sub(1, 1)
    while true do
        local at = text:find("[\\" .. char .. "]", from)
        if not at then
            return nil
        elseif text:sub(at, at) == "\\" then
            from = at + 2
        elseif text:sub(at, at + #quote - 1) ~= quote
            or quote == "'" and (apostrophe(text, at, at) or rust and lifetime(text, at)) then
            from = at + 1
        else
            return at
        end
    end
end

-- The first " ' or ` at or after `col` that has a partner: where it is, its partner, and
-- whether `col` is inside a string. Strings are read from the start of the line on, as
-- only so an opening quote and a closing one can be told apart.
local function straight(text, col, rust)
    local from, alone = 1, {}
    while true do
        local at = text:find("[\\\"'`]", from)
        if not at then
            return nil
        end
        local quote = text:sub(at, at)
        if quote ~= "\\" and text:sub(at, at + 2) == quote:rep(3) then
            quote = quote:rep(3)
        end
        local close
        if quote ~= "\\" and not alone[quote] and opens(text, at, rust) then
            close = closing(text, quote, at + #quote, rust)
            alone[quote] = not close
        end
        if quote == "\\" then
            from = at + 2
        elseif not close then
            from = at + #quote
        elseif at + #quote > col then
            return at, close + #quote - 1, false
        elseif close + #quote > col then
            -- Inside: another kind of quotes may come before this one's end
            local start = at + #quote
            local inner, partner = straight(text:sub(start, close - 1), col - start + 1, rust)
            if inner then
                return inner + start - 1, partner + start - 1, true
            end
            return close, at, true
        else
            from = close + #quote
        end
    end
end

-- The same for “ ” and ‘ ’
local function curly(text, col)
    local open, from = { ["\157"] = {}, ["\153"] = {} }, 1
    local first, partner, inside
    while true do
        local at = text:find("\226\128[\152\153\156\157]", from)
        if not at then
            return first, partner, inside
        end
        local kind = text:sub(at + 2, at + 2)
        if kind == "\156" then
            table.insert(open["\157"], at)
        elseif kind == "\152" then
            table.insert(open["\153"], at)
        elseif not (kind == "\153" and apostrophe(text, at, at + 2)) then
            local start = table.remove(open[kind])
            if start and at >= col then
                local here, there = start, at
                if start < col then
                    here, there, inside = at, start, true
                end
                if not first or here < first then
                    first, partner = here, there
                end
            end
        end
        from = at + 3
    end
end

-- What % looks for here, as one pattern: matchit puts it together in the same way.
local function item_pattern()
    local words = vim.b.match_words or ""
    if words ~= "" and not words:find(":", 1, true) then
        words = vim.fn.eval(words)
    end
    local all = table.concat({
        words, vim.fn.escape(vim.bo.matchpairs, "[$^.*~\\/?]"),
        [[\/\*:\*\/,#\s*if\%(n\=def\)\=:#\s*else\>:#\s*elif\%(n\=def\)\=\>:#\s*endif\>]],
    }, ","):gsub("^,+", "")
    local plain = [[\\\@1<!\%(\\\\\)*\zs]] -- no backslash before it
    for _, each in ipairs({ { "[,:]\\+", "\\\\|" }, { "\\\\\\([:,]\\)", "\\1" }, { "\\\\(", "\\\\%(" }, { "\\\\\\d", "\\\\k\\\\+" } }) do
        all = vim.fn.substitute(all, plain .. each[1], each[2], "g")
    end
    local ignore = vim.b.match_ignorecase
    if ignore == nil then
        ignore = vim.o.ignorecase
    end
    return ((ignore == true or ignore == 1) and "\\c" or "\\C") .. "\\%(" .. all .. "\\)"
end

-- Whether % finds something of its own before the quote at `quote`. Words in the string
-- the cursor is in count only under the cursor: "what if" is no code.
local function item_before(text, col, quote, inside)
    local pattern = item_pattern()
    text = text:sub(1, quote + 200) -- of a very long line
    -- One that ends at the cursor or after it, then those after that one
    local found = vim.fn.matchstrpos(text, ("\\%%<%dc%s\\%%>%dc"):format(col + 1, pattern, col))
    while true do
        if found[2] < 0 then
            found = vim.fn.matchstrpos(text, ("\\%%>%dc%s"):format(col, pattern))
        end
        local first, last = found[2] + 1, found[3]
        if first == 0 or first > quote or first < col and last >= quote then
            return false -- the last: it stands in a tag, whose start is behind the cursor
        elseif first > col and inside and found[1]:find("^[%w_]") then
            found, col = { "", -1, -1 }, math.max(last, first)
        else
            return true
        end
    end
end

-- Where the partner of the first pair of quotes is, unless something for % comes first.
local function quote_partner()
    local text, col = vim.fn.getline("."), vim.fn.col(".")
    local first, partner, inside = straight(text, col, vim.bo.filetype == "rust")
    local other, its_partner, inside_other = curly(text, col)
    if other and (not first or other < first) then
        first, partner = other, its_partner
    end
    if first and (first <= col or not item_before(text, col, first, inside or inside_other)) then
        return partner
    end
end

function M.go()
    local pending = vim.fn.mode(1):find("^no") ~= nil
    local partner = vim.v.count == 0 and quote_partner()
    if not partner then
        local before = vim.fn.getpos(".")
        vim.fn["matchit#Match_wrapper"]("", 1, pending and "o" or "n")
        if pending and vim.v.count == 0 and vim.fn.mode() == "v" and vim.deep_equal(vim.fn.getpos("."), before) then
            vim.cmd("normal! \27") -- no partner: d% would delete the character here
        end
        return
    end
    if pending then
        vim.cmd("normal! v") -- both ends belong to it
    elseif not vim.v.cascading then
        vim.cmd("normal! m'")
    end
    vim.fn.cursor(0, partner)
    if not pending and vim.o.foldopen:find("percent") then
        vim.cmd("normal! zv")
    end
end

return M
