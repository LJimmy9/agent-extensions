-- Collects entries from a source and matches them, in short steps, so that a key
-- is never waited for: each step ends after a few milliseconds, and a new query
-- drops the work of the old one.
local match = require("pi.find.match")
local uv = vim.uv
local M = {}
M.__index = M

local STEP_NS = 5 * 1e6
local PAINT_MS = 30
M.MOST_SHOWN = 1000

-- options.mode: "names" (fuzzy) or "lines" (text in files)
-- options.keep_order: entries stay in the order they came
-- options.first: raw text -> rank, for entries that go first
-- on_change(engine): there is something new to draw
function M.new(options, on_change)
    local self = setmetatable({
        options = options,
        on_change = on_change,
        raw = {}, low = {}, name = {}, data = {},
        count = 0,
        incoming = {}, incoming_at = 1, -- batches not taken in yet
        reading = true,
        timer = assert(uv.new_timer()),
        longest = 0, -- the longest step so far in ms, for the tests
        painted = 0,
    }, M)
    self:query("")
    return self
end

function M:reset()
    self.raw, self.low, self.name, self.data, self.count = {}, {}, {}, {}, 0
    self.incoming, self.incoming_at = {}, 1
    self.reading = true
    self:query(self.text)
end

-- Entries: strings, or tables with `text`. Safe to call from a callback of libuv.
function M:add(entries)
    if #entries > 0 and not self.closed then
        self.incoming[#self.incoming + 1] = entries
        self:wake()
    end
end

function M:finish(problem)
    self.reading = false
    self.problem = problem
    self.dirty = true
    self:wake()
end

function M:query(text)
    local parsed = match.parse(text, vim.o.ignorecase, vim.o.smartcase)
    local before = self.parsed
    -- A longer query can only match what the shorter one matched
    local narrower = before
        and self.scanned == self.count
        and not self.pool
        and #before.words > 0
        and before.exact_case == parsed.exact_case
        and vim.startswith(text, self.text)
    self.pool = narrower and self.hits or nil
    self.pool_at, self.scanned = 0, narrower and self.scanned or 0
    self.text, self.parsed = text, parsed
    self.hits = {}
    self.best, self.scores, self.sorted = {}, {}, nil -- a heap, the worst on top
    self.fresh = true -- nothing of this query was drawn yet
    self.dirty = true
    self:wake()
end

function M:busy()
    return self.reading or self.incoming_at <= #self.incoming or self.pool ~= nil or self.scanned < self.count
end

-- Whether entries that are here were not looked at with this query yet.
function M:unjudged()
    return self.incoming_at <= #self.incoming or self.pool ~= nil or self.scanned < self.count
end

function M:wake()
    if self.closed or self.awake then
        return
    end
    self.awake = true
    self.timer:start(0, 0, vim.schedule_wrap(function()
        self:step()
    end))
end

-- Whether entry a is worse than entry b.
function M:worse(a, b)
    local x, y = self.scores[a], self.scores[b]
    if x ~= y then
        return x < y
    elseif self.options.keep_order then
        return a > b
    end
    local p, q = self.raw[a], self.raw[b]
    if self.options.mode == "lines" then
        -- File by file, from top to bottom
        local first, second = self.data[a], self.data[b]
        p, q = first.path, second.path
        if p == q then
            return first.line > second.line or (first.line == second.line and a > b)
        end
    end
    if p ~= q then
        return p > q
    end
    return a > b
end

function M:offer(entry, score)
    self.hits[#self.hits + 1] = entry
    local heap, scores = self.best, self.scores
    scores[entry] = score
    local size = #heap
    if size >= M.MOST_SHOWN then
        if not self:worse(heap[1], entry) then
            scores[entry] = nil
            return
        end
        scores[heap[1]] = nil
        -- Put it on top and let it sink
        local at = 1
        while true do
            local child = at * 2
            if child > size then
                break
            end
            if child < size and self:worse(heap[child + 1], heap[child]) then
                child = child + 1
            end
            if not self:worse(heap[child], entry) then
                break
            end
            heap[at] = heap[child]
            at = child
        end
        heap[at] = entry
    else
        local at = size + 1
        while at > 1 do
            local parent = math.floor(at / 2)
            if not self:worse(entry, heap[parent]) then
                break
            end
            heap[at] = heap[parent]
            at = parent
        end
        heap[at] = entry
    end
    self.sorted = nil
end

function M:judge(entry, marks)
    local raw = self.raw[entry]
    local words = self.parsed.words
    local first = self.options.first and self.options.first[raw]
    if #words == 0 then
        return first and 1000 - first or 0
    end
    local text = self.parsed.exact_case and raw or self.low[entry]
    if self.options.mode == "lines" then
        return match.score_line(text, words, self.parsed.text, marks)
    end
    local score = match.score(raw, text, self.name[entry], words, marks)
    if score and first then
        score = score + math.max(0, 30 - first)
    end
    return score
end

local function lower(text)
    -- string.lower knows only ASCII
    if text:find("[\128-\255]") then
        local low = vim.fn.tolower((text:gsub("%z", " ")))
        return #low == #text and low or text:lower()
    end
    return text:lower()
end

function M:take_in(until_ns)
    local whole = self.options.mode == "lines" or self.options.whole
    while self.incoming_at <= #self.incoming do
        local batch = self.incoming[self.incoming_at]
        local at = self.batch_at or 1
        while at <= #batch do
            local entry = batch[at]
            local nth = self.count + 1
            local raw = type(entry) == "string" and entry or entry.text
            self.raw[nth] = raw
            self.low[nth] = lower(raw)
            self.name[nth] = whole and 1 or match.name_start(raw)
            self.data[nth] = type(entry) == "table" and entry or false
            self.count = nth
            at = at + 1
            if at % 64 == 0 and uv.hrtime() > until_ns then
                self.batch_at = at
                return false
            end
        end
        self.batch_at = nil
        self.incoming[self.incoming_at] = false
        self.incoming_at = self.incoming_at + 1
    end
    return true
end

function M:match_some(until_ns)
    local done = 0
    local pool = self.pool
    while pool do
        local at = self.pool_at + 1
        if at > #pool then
            self.pool, pool = nil, nil
            break
        end
        self.pool_at = at
        local score = self:judge(pool[at])
        if score then
            self:offer(pool[at], score)
        end
        done = done + 1
        if done % 32 == 0 and uv.hrtime() > until_ns then
            return false
        end
    end
    while self.scanned < self.count do
        local entry = self.scanned + 1
        self.scanned = entry
        local score = self:judge(entry)
        if score then
            self:offer(entry, score)
        end
        done = done + 1
        if done % 32 == 0 and uv.hrtime() > until_ns then
            return false
        end
    end
    return true
end

function M:step()
    self.awake = false
    if self.closed then
        return
    end
    local started = uv.hrtime()
    local limit = started + STEP_NS
    local before = #self.hits
    local all = self:match_some(limit)
    if all then
        all = self:take_in(limit) and self:match_some(limit)
        if not all or self.scanned < self.count then
            all = false
        end
    end
    if #self.hits ~= before then
        self.dirty = true
    end
    -- The old list stays until the new one has something to show
    local ready = all or not self.fresh or #self.best >= 200
    local now = uv.now()
    if self.dirty and ready and (now - self.painted >= PAINT_MS or (all and not self.reading) or self.fresh) then
        self.dirty, self.fresh, self.painted = false, false, now
        self.on_change(self)
    end
    self.longest = math.max(self.longest, (uv.hrtime() - started) / 1e6)
    if not all then
        self.awake = true
        self.timer:start(1, 0, vim.schedule_wrap(function()
            self:step()
        end))
    elseif self.dirty then
        self.awake = true
        self.timer:start(PAINT_MS, 0, vim.schedule_wrap(function()
            self:step()
        end))
    end
end

-- The best entries, best first.
function M:ranked()
    if not self.sorted then
        local list = {}
        for nth, entry in ipairs(self.best) do
            list[nth] = entry
        end
        table.sort(list, function(a, b)
            return self:worse(b, a)
        end)
        self.sorted = list
    end
    return self.sorted
end

-- Which bytes of an entry matched.
function M:marks(entry)
    local marks = {}
    if #self.parsed.words > 0 then
        self:judge(entry, marks)
    end
    return marks
end

function M:close()
    self.closed = true
    self.timer:stop()
    self.timer:close()
end

return M
