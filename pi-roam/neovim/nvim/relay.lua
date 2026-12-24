-- Run by `nvim -l` in a terminal on a machine that Pi reaches only through its daemon: copies bytes between the terminal
-- and a Neovim's socket (`other-machine.ts` is the other end). It says so once it is connected; until then nothing is
-- sent, as the terminal would still change it.
local uv = vim.uv
local JOINED = "pi-neovim-joined\n"
-- More than this on its way pauses the other side
local HIGH = 1024 * 1024

local keys, screen = assert(uv.new_tty(0, true)), assert(uv.new_tty(1, false))
assert(keys:set_mode("io")) -- every byte as it is, both ways
local socket = assert(uv.new_pipe())
local over = false

local function finish()
    over = true
end

local function copy(from, to)
    local read
    local function start()
        from:read_start(read)
    end
    read = function(problem, bytes)
        if problem or not bytes then
            from:read_stop()
            -- What is on its way still arrives
            if to:is_closing() or not to:write("", finish) then
                finish()
            end
            return
        end
        to:write(bytes, function(failed)
            if failed then
                finish()
            elseif from:is_active() == false and to:get_write_queue_size() < HIGH then
                start()
            end
        end)
        if to:get_write_queue_size() > HIGH then
            from:read_stop()
        end
    end
    start()
end

socket:connect(arg[1], function(problem)
    if problem then
        return finish()
    end
    screen:write(JOINED)
    copy(keys, socket)
    copy(socket, screen)
end)

while not over do
    vim.wait(1000, function()
        return over
    end)
end
