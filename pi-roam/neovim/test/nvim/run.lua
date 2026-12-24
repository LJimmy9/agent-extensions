-- All tests of the built-in configuration:
--     nvim --clean --headless -l test/nvim/run.lua [words of test names]
-- They run in temporary folders, with a home folder and a clipboard of their own. Each test is a
-- process of its own, several at the same time: PI_TEST_JOBS says how many. Those that measure
-- how fast something is come last, one after another.
local here = vim.fs.dirname(vim.fs.normalize(vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p")))
package.path = here .. "/?.lua;" .. here .. "/../../nvim/lua/?.lua;" .. here .. "/../../nvim/lua/?/init.lua;" .. package.path

local uv = vim.uv
local t = require("lib")
local files = vim.fn.sort(vim.fn.glob(here .. "/*_test.lua", true, true))
for _, file in ipairs(files) do
    require(vim.fs.basename(file):sub(1, -5))
end

-- One test, in a process that the run below started ---------------------------------

-- Printed after the result: without it the test did not come to its end
local function ending(name)
    return "\1the end of " .. name
end

if _G.arg[1] == "--one" then
    local name = _G.arg[2]
    local test = assert(vim.iter(t.tests):find(function(each)
        return each.name == name
    end), "no test has this name")
    -- When the run is gone, this ends too, and with it the Neovims under test
    local run = assert(uv.new_pipe())
    run:open(0)
    run:read_start(function(problem, data)
        if problem or not data then
            uv.kill(uv.os_getpid(), "sigkill")
        end
    end)
    local ok = t.run(test)
    io.write(ending(name), "\n")
    t.leave(ok)
end

-- The run ---------------------------------------------------------------------------

-- The longest first, so that none of them starts when all others are done. Only the order
-- depends on this list: a wrong one costs time, nothing else.
local LONGEST = {
    "safe: killed in the middle of a large :w", "safe: a file deleted after Keep mine", "start: no empty box is left",
    "start: a message of one character", "safe: written as a plain Neovim writes it: read-only",
    "safe: written as a plain Neovim writes it: no permission", "start: a message does not cover",
    "compile: a flood", "disk: a hidden file follows too", "safe: an error in the background costs",
}

local function rank(test)
    for nth, words in ipairs(LONGEST) do
        if vim.startswith(test.name, words) then
            return nth
        end
    end
    return #LONGEST + 1
end

local only = #_G.arg > 0 and table.concat(_G.arg, " ") or nil
local together, alone, names = {}, {}, {}
for _, test in ipairs(t.tests) do
    assert(not names[test.name], "two tests have the name " .. test.name)
    names[test.name] = true
    if not only or test.name:find(only, 1, true) then
        table.insert(test.alone and alone or together, test)
    end
end
table.sort(together, function(a, b)
    if rank(a) ~= rank(b) then
        return rank(a) < rank(b)
    end
    return a.number < b.number
end)

local selected = #together + #alone
if selected == 0 then
    io.write("no test has these words in its name: ", only or "", "\n")
    t.leave(false)
end

local jobs = tonumber(vim.env.PI_TEST_JOBS) or math.min(uv.available_parallelism(), 16)
jobs = math.max(1, math.floor(jobs))
local began = uv.hrtime()
local running, passed, failures = 0, 0, {}

local function finish(test, result, output, late, seconds)
    running = running - 1
    local text, found = output:gsub("\n" .. vim.pesc(ending(test.name)), result.code == 0 and (", %.1f s"):format(seconds) or "")
    local ok = found == 1 and result.code == 0 and result.signal == 0 and not late
    if ok then
        passed = passed + 1
        -- Neovim's own words may stand before it, without a line end
        io.write((text:gsub("([^\n])(  ok    )", "%1\n%2")))
    else
        if late then
            text = text .. ("        ended after %d seconds\n"):format(t.seconds + 15)
        elseif found == 0 then
            text = text .. ("        its process ended in the middle: exit %d, signal %d\n"):format(result.code, result.signal)
        end
        if not text:find("  FAIL  ", 1, true) then
            text = "  FAIL  " .. test.name .. "\n" .. text
        end
        failures[#failures + 1] = text
        io.write(("  FAIL  %s, %.1f s\n"):format(test.name, seconds))
    end
    io.flush()
end

local function start(test)
    running = running + 1
    local output, late, from = {}, false, uv.hrtime()
    local function hears(_, data)
        output[#output + 1] = data
    end
    local limit = assert(uv.new_timer())
    local process
    process = vim.system({ t.nvim, "--clean", "--headless", "-l", here .. "/run.lua", "--one", test.name }, {
        stdin = true, stdout = hears, stderr = hears,
    }, vim.schedule_wrap(function(result)
        limit:stop()
        limit:close()
        finish(test, result, table.concat(output), late, (uv.hrtime() - from) / 1e9)
    end))
    -- A test ends itself after t.seconds; this is for one that can't
    limit:start((t.seconds + 15) * 1000, 0, function()
        late = true
        process:kill("sigkill")
    end)
end

local function run_all(tests, most)
    local next_one = 1
    while next_one <= #tests or running > 0 do
        while running < most and next_one <= #tests do
            start(tests[next_one])
            next_one = next_one + 1
        end
        local before = running
        vim.wait(1000, function()
            return running < before
        end, 5)
    end
end
run_all(together, jobs)
run_all(alone, 1)

if #failures > 0 then
    io.write("\n", table.concat(failures, "\n"))
end
local count = passed + #failures
io.write(("\n%d passed, %d failed, in %.0f s\n"):format(passed, #failures, (uv.hrtime() - began) / 1e9))
if count ~= selected then
    io.write(("but %d tests were to run\n"):format(selected))
end
t.leave(#failures == 0 and count == selected)
