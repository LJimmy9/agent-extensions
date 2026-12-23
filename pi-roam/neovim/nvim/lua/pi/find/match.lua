-- Our own fuzzy matcher. A query is words; every word must be found. A word
-- counts most as a piece of the file name, then as a piece of the folders, then
-- as letters in order. Starts of words, runs of letters and short paths win.
local M = {}

local byte, find, sub = string.byte, string.find, string.sub
local SLASH = 47

local function is_separator(b)
    -- / _ - . space \ : ( [ " ' @ #
    return b == 47 or b == 95 or b == 45 or b == 46 or b == 32 or b == 92 or b == 58 or b == 40 or b == 91 or b == 34 or b == 39 or b == 64 or b == 35
end

-- Whether a word starts at `at`: after a separator, or at a capital (fooBar).
local function starts_word(raw, at)
    if at == 1 then
        return true
    end
    local before, here = byte(raw, at - 1, at)
    if is_separator(before) then
        return true
    end
    return here >= 65 and here <= 90 and before >= 97 and before <= 122
end

-- { words = { { text, letters }, … }, exact_case }
function M.parse(query, ignorecase, smartcase)
    query = query:gsub("%z", " ")
    local exact_case = not ignorecase or (smartcase and find(query, "%u") ~= nil)
    if not exact_case then
        query = vim.fn.tolower(query)
    end
    local words = {}
    for text in query:gmatch("%S+") do
        words[#words + 1] = { text = text, letters = vim.fn.split(text, "\\zs") }
    end
    return { words = words, exact_case = exact_case, text = query }
end

-- Letters in order from `from`, each one at the next word start when there is
-- one that still leaves room for the rest. Fills `into` with the places.
local function in_order(text, raw, letters, from, into)
    local at = from
    for nth = 1, #letters do
        local place = find(text, letters[nth], at, true)
        if not place then
            return nil
        end
        into[nth] = place
        at = place + #letters[nth]
    end
    -- From the end back: the narrowest stretch that ends there
    local last = into[#letters]
    for nth = #letters - 1, 1, -1 do
        local letter = letters[nth]
        local place = into[nth + 1] - #letter
        while place > into[nth] and sub(text, place, place + #letter - 1) ~= letter do
            place = place - 1
        end
        into[nth] = place
    end
    -- Letters that also start a word further left in the free room are better there
    local score, previous = 0, nil
    for nth = 1, #letters do
        local place = into[nth]
        if starts_word(raw, place) then
            score = score + 22
        end
        if previous then
            local gap = place - previous
            if gap == 0 then
                score = score + 16
            else
                score = score - (gap < 12 and gap or 12)
            end
        end
        previous = place + #letters[nth]
    end
    return score, last
end

-- The same, trying every start of a word that has the first letter, because the
-- leftmost letters are often not the ones that are meant.
local scratch, best_places = {}, {}

local function letters_in_order(text, raw, letters, from, keep)
    local score = in_order(text, raw, letters, from, scratch)
    if not score then
        return nil
    end
    if keep then
        for nth = 1, #letters do
            best_places[nth] = scratch[nth]
        end
    end
    local at, tries = scratch[1] + 1, 0
    while tries < 6 do
        at = find(text, letters[1], at, true)
        if not at then
            break
        end
        if starts_word(raw, at) then
            tries = tries + 1
            local other = in_order(text, raw, letters, at, scratch)
            if not other then
                break
            end
            if other > score then
                score = other
                if keep then
                    for nth = 1, #letters do
                        best_places[nth] = scratch[nth]
                    end
                end
            end
        end
        at = at + 1
    end
    return score
end

-- A piece of the text at the best place: at a word start if there is one.
local function piece(text, raw, word, from)
    local first = find(text, word, from, true)
    if not first then
        return nil
    end
    local at = first
    for _ = 1, 8 do
        if starts_word(raw, at) then
            return at, true
        end
        at = find(text, word, at + 1, true)
        if not at then
            break
        end
    end
    return first, false
end

-- raw: as written; text: raw, or lower case; name: where the file name starts.
-- Answers a score, or nil. With `marks`, notes every matched byte there.
function M.score(raw, text, name, words, marks)
    local total = 0
    for nth = 1, #words do
        local word = words[nth]
        local wanted = word.text
        local at, start = piece(text, raw, wanted, name)
        local score
        if at then
            score = 1000 + (at == name and 200 or start and 120 or 0)
            local after = byte(text, at + #wanted)
            if at == name and (not after or after == 46) then
                score = score + 150
            end
        elseif name > 1 then
            at, start = piece(text, raw, wanted, 1)
            if at then
                score = start and 600 or 480
            end
        end
        if at then
            if marks then
                for place = at, at + #wanted - 1 do
                    marks[place] = true
                end
            end
        else
            local letters = word.letters
            score = letters_in_order(text, raw, letters, name, marks)
            if score then
                score = 300 + score
            elseif name > 1 then
                score = letters_in_order(text, raw, letters, 1, marks)
                score = score and 100 + score
            end
            if not score then
                return nil
            end
            if marks then
                for letter = 1, #letters do
                    for place = best_places[letter], best_places[letter] + #letters[letter] - 1 do
                        marks[place] = true
                    end
                end
            end
        end
        total = total + score
    end
    return total - #raw * 0.4
end

-- For text in files: every word as it is, the whole query as one piece first.
function M.score_line(text, words, whole, marks)
    local score = 0
    if #words > 1 then
        local at = find(text, whole, 1, true)
        if at then
            score = 500
            if marks then
                for place = at, at + #whole - 1 do
                    marks[place] = true
                end
                return score
            end
        end
    end
    for nth = 1, #words do
        local wanted = words[nth].text
        local at = find(text, wanted, 1, true)
        if not at then
            return nil
        end
        while marks and at do
            for place = at, at + #wanted - 1 do
                marks[place] = true
            end
            at = find(text, wanted, at + #wanted, true)
        end
    end
    return score
end

function M.name_start(path)
    local at = #path
    if byte(path, at) == SLASH then
        at = at - 1
    end
    while at > 0 and byte(path, at) ~= SLASH do
        at = at - 1
    end
    return at + 1
end

return M
