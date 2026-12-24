-- One program that runs beside Neovim, and what it writes, as clean lines.
-- It gets a process group of its own, which ends as a whole: when the program ends,
-- when it is stopped, and when Neovim ends, however that comes.
local M = {}

local PATIENCE_MS = 2000 -- from the request to end to the kill
local FLUSH_MS = 40
local WAITING_BYTES = 256 * 1024 -- not yet read lines; the program waits when there are more
local LINES_AT_ONCE = 500
local BUSY_MS, REST_MS = 10, 5 -- a flood is taken in turns with the user's keys
M.LONGEST = 2000 -- bytes of a line that are kept

-- Gets the group's number, and then nothing for as long as Neovim lives.
local GUARD = [[read -r _
[ $? -eq 0 ] && exit
kill -TERM "-$1" 2>/dev/null || exit
sleep 2
kill -KILL "-$1" 2>/dev/null]]

local function cut(line)
    if #line <= M.LONGEST then
        return line
    end
    local stop = M.LONGEST
    while stop > 0 and (line:byte(stop + 1) or 0) >= 0x80 and line:byte(stop + 1) < 0xC0 do
        stop = stop - 1 -- not in the middle of a letter
    end
    return line:sub(1, stop) .. "…"
end

-- What a terminal would show of a line: without colours, and of a progress bar that
-- writes over itself the last state.
function M.clean(line)
    if line:find("[%z\1-\8\11-\31\127]") then
        line = line:gsub("\27%][^\7\27]*\7", ""):gsub("\27%][^\7\27]*\27\\", "")
            :gsub("\27%[[0-?]*[ -/]*[@-~]", ""):gsub("\27%[[0-?]*[ -/]*$", "")
            :gsub("\27[ -/]*[0-~]?", "")
            :gsub("\r+$", ""):gsub("^.*\r", "")
            :gsub("[%z\1-\8\10-\31\127]", "")
    end
    return cut(line)
end

local function signal(group, name)
    return vim.uv.kill(-group, name) == 0
end

-- Ends what is left of the group. `now`: without asking it first.
local function end_group(group, now)
    if now or not signal(group, "sigterm") then
        signal(group, "sigkill")
        return
    end
    local timer, waited = assert(vim.uv.new_timer()), 0
    timer:start(50, 50, function()
        waited = waited + 50
        if not signal(group, 0) then
            timer:close()
        elseif waited >= PATIENCE_MS then
            signal(group, "sigkill")
            timer:close()
        end
    end)
end

-- spec: command, folder, on_lines(lines, partial): whole lines, and what stands of the
-- next one; on_end(code, signal). Answers { stop() }, or nil and why not.
function M.start(spec)
    local uv = vim.uv
    local output = assert(uv.new_pipe())
    local waiting, bytes, partial, long = {}, 0, "", false
    local code, by, closed, ended, paused = nil, nil, false, false, false
    local heard = 0 -- when it last wrote something
    local timer = assert(uv.new_timer())
    local self, group, flush = { stopped = false }, nil, nil

    local function soon(ms)
        if not timer:is_active() then
            timer:start(ms or FLUSH_MS, 0, vim.schedule_wrap(function()
                flush()
            end))
        end
    end

    local function read(_, chunk)
        heard = uv.now()
        if chunk then
            waiting[#waiting + 1] = chunk
            bytes = bytes + #chunk
            if bytes > WAITING_BYTES then
                paused = true
                output:read_stop()
            end
        else
            closed = true
        end
        soon()
    end

    local queue, first = {}, 1 -- whole lines that are not handed over yet
    local function split()
        local text = table.concat(waiting)
        waiting, bytes = {}, 0
        local at = 1
        while true do
            local stop = text:find("\n", at, true)
            local piece = text:sub(at, stop and stop - 1)
            -- The rest of an endless line is not kept, only where it begins anew
            if long then
                piece = piece:match("^.*(\r[^\r].*)$") or ""
            end
            if piece ~= "" then
                partial = long and piece or partial .. piece
                long = false
            end
            if not stop then
                break
            end
            queue[#queue + 1] = M.clean(partial)
            partial, long = "", false
            at = stop + 1
        end
        if #partial > 16 * M.LONGEST then
            partial = partial:match("^.*(\r[^\r].*)$") or partial
            if #partial > 16 * M.LONGEST then
                partial, long = partial:sub(1, 16 * M.LONGEST), true
            end
        end
    end

    flush = function()
        if ended then
            return
        end
        split()
        if closed and code ~= nil and partial ~= "" then
            queue[#queue + 1], partial = M.clean(partial), ""
        end
        local started, more, ok, problem = uv.hrtime(), nil, nil, nil
        repeat
            local last = math.min(#queue, first + LINES_AT_ONCE - 1)
            local lines = vim.list_slice(queue, first, last)
            first = last + 1
            more = first <= #queue
            ok, problem = pcall(spec.on_lines, lines, more and "" or M.clean(partial))
        until not more or not ok or (uv.hrtime() - started) / 1e6 > BUSY_MS
        if not more then
            queue, first = {}, 1
        end
        if closed and code ~= nil and not more then
            ended = true
            timer:close()
            output:close()
            self.guard:write("done\n", function()
                self.guard:close()
            end)
            spec.on_end(code, by)
        elseif more then
            soon(REST_MS)
        elseif paused then
            paused = false
            output:read_start(read)
        end
        if not ok then
            error(problem, 0)
        end
    end

    local env = vim.fn.environ()
    env.NVIM, env.VIM, env.VIMRUNTIME = nil, nil, nil
    -- No terminal is there: no colours to write, no pager to wait in, no text held back
    env.TERM, env.PAGER, env.GIT_PAGER, env.PYTHONUNBUFFERED = "dumb", "cat", "cat", "1"
    local list = {}
    for name, value in pairs(env) do
        list[#list + 1] = name .. "=" .. value
    end
    -- One pipe for both, so that errors stand where they were written
    local arguments = { "-c", [[exec "$@" 2>&1 </dev/null]], "sh" }
    vim.list_extend(arguments, vim.split(vim.o.shell, " ", { trimempty = true }))
    vim.list_extend(arguments, { "-c", spec.command })
    local process, pid = uv.spawn("/bin/sh", {
        args = arguments,
        cwd = spec.folder,
        env = list,
        stdio = { nil, output, nil },
        detached = true,
    }, function(exit, with)
        code, by, heard = exit, with, uv.now()
        -- What it left running in the background would keep the output open for ever,
        -- and what went into a group of its own may do so even now
        end_group(group, self.stopped and self.stopped > 1)
        local wait = assert(uv.new_timer())
        wait:start(250, 250, function()
            if not closed and not paused and uv.now() - heard > PATIENCE_MS + 500 then
                closed = true
                soon()
            end
            if closed then
                wait:close()
            end
        end)
        soon()
    end)
    if not process then
        timer:close()
        output:close()
        return nil, tostring(pid)
    end
    group = pid
    self.pid = pid
    self.guard = assert(uv.new_pipe())
    local guard = uv.spawn("/bin/sh", {
        args = { "-c", GUARD, "sh", tostring(pid) }, stdio = { self.guard, nil, nil }, detached = true, cwd = "/",
    }, function() end)
    if guard then
        guard:unref()
    end
    output:read_start(read)

    -- A second time: at once.
    function self.stop()
        if ended then
            return
        end
        self.stopped = (self.stopped or 0) + 1
        if code == nil then
            end_group(group, self.stopped > 1)
        end
    end
    return self
end

return M
