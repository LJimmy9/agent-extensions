-- Runs the configuration in a Neovim of its own, the way the plugin's server
-- starts it, with a screen attached. Everything lives in a temporary folder:
-- home, state and clipboard included.
local M = {}

local here = vim.fs.dirname(vim.fs.normalize(vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p")))
M.config = os.getenv("PI_TEST_CONFIG") or vim.fs.normalize(here .. "/../../nvim")
M.nvim = vim.v.progpath
M.temp = vim.uv.fs_realpath(vim.fs.dirname(vim.fn.tempname()))

-- However this run ends, even by SIGKILL: the Neovims under test end with it. A shell
-- gets their numbers through a pipe, which is closed when we are gone.
local guard = assert(vim.uv.new_pipe())
assert(vim.uv.spawn("/bin/sh", {
    args = { "-c", [[trap "" TERM HUP INT
all=" "
while read -r what pid; do
    case $what in
    +) all="$all$pid " ;;
    -) all="${all%% $pid *} ${all#* $pid }" ;;
    esac
done
[ "$all" = " " ] || kill -9 $all 2>/dev/null]] },
    stdio = { guard, nil, nil },
    detached = true,
}))

local count = 0

function M.folder(files)
    count = count + 1
    local path = ("%s/%d"):format(M.temp, count)
    vim.fn.mkdir(path, "p")
    for name, text in pairs(files or {}) do
        M.write(path .. "/" .. name, text)
    end
    return path
end

function M.write(path, text)
    if vim.endswith(path, "/") then
        vim.fn.mkdir(path, "p")
        return
    end
    vim.fn.mkdir(vim.fs.dirname(path), "p")
    local file = assert(io.open(path, "wb"))
    file:write(text)
    file:close()
end

function M.read(path)
    local file = io.open(path, "rb")
    if not file then
        return nil
    end
    local text = file:read("*a")
    file:close()
    return text
end

function M.exists(path)
    return vim.uv.fs_lstat(path) ~= nil
end

local function program(path, text)
    M.write(path, text)
    vim.uv.fs_chmod(path, 493)
end

-- A folder of programs with a clipboard that reaches only a temporary file.
local function clipboard_programs(home)
    local bin, file = home .. "/bin", home .. "/clipboard"
    M.write(file, "")
    for _, name in ipairs({ "pbcopy", "wl-copy" }) do
        program(bin .. "/" .. name, ("#!/bin/sh\nexec cat > '%s'\n"):format(file))
    end
    for _, name in ipairs({ "pbpaste", "wl-paste" }) do
        program(bin .. "/" .. name, ("#!/bin/sh\nexec cat '%s'\n"):format(file))
    end
    program(bin .. "/xclip", ("#!/bin/sh\ncase \"$*\" in *-o*) exec cat '%s';; *) exec cat > '%s';; esac\n"):format(file, file))
    return bin
end

local Editor = {}
Editor.__index = Editor

-- options: cwd, columns, lines, home, state (false: none), path (PATH without
-- the clipboard programs), args, page (what attach gets; false: no page), clean
function M.start(options)
    options = options or {}
    local home = options.home or M.folder()
    local state = options.state
    if state == nil then
        state = home .. "/state"
    end
    if state then
        vim.fn.mkdir(state, "p") -- the server makes it before it starts Neovim
    end
    local cwd = options.cwd or M.folder()
    local socket = ("%s/s%d"):format(M.temp, vim.uv.hrtime() % 1e9)
    local bin = clipboard_programs(home)
    local command = { M.nvim, "--headless", "--clean", "--listen", socket }
    if not options.clean then
        vim.list_extend(command, { "--cmd", "let &rtp = $PI_NVIM_CONFIG . ',' . &rtp", "-u", M.config .. "/init.lua" })
    end
    vim.list_extend(command, options.args or {})
    local env = {
        HOME = home,
        PATH = bin .. ":" .. (options.path or "/usr/bin:/bin"),
        PI_NVIM_CONFIG = M.config,
        PI_NVIM_STATE = state or nil,
        XDG_CONFIG_HOME = home .. "/config", XDG_DATA_HOME = home .. "/data",
        XDG_STATE_HOME = home .. "/xdgstate", XDG_CACHE_HOME = home .. "/cache",
        TMPDIR = M.temp, LANG = "en_US.UTF-8", TERM = "xterm-256color", WAYLAND_DISPLAY = "x",
        NVIM_LOG_FILE = state and state .. "/log" or M.temp .. "/log",
    }
    for name, value in pairs(options.env or {}) do
        env[name] = value
    end
    local self = setmetatable({ home = home, state = state, cwd = cwd, socket = socket }, Editor)
    self.output = {}
    self.job = vim.fn.jobstart(command, {
        cwd = cwd, env = env, clear_env = true,
        on_stderr = function(_, data) vim.list_extend(self.output, data) end,
        on_exit = function(_, code)
            self.code = code
            guard:write(("- %d\n"):format(self.pid))
        end,
    })
    self.pid = vim.fn.jobpid(self.job)
    guard:write(("+ %d\n"):format(self.pid))
    assert(vim.wait(5000, function()
        local ok, channel = pcall(vim.fn.sockconnect, "pipe", socket, { rpc = true })
        self.channel = ok and channel or nil
        return ok
    end, 2), "Neovim started")
    self:lua("PI_SENT = {} local real = vim.rpcnotify vim.rpcnotify = function(c, e, n, p) if e == 'pi' then PI_SENT[#PI_SENT + 1] = { n, p } else return real(c, e, n, p) end end")
    if options.screen ~= false then
        self:attach(options)
    end
    return self
end

-- The screen is a second connection whose drawing is thrown away: one Neovim
-- cannot be another's screen over its own channel.
function Editor:attach(options)
    options = options or {}
    self.pipe = assert(vim.uv.new_pipe(false))
    local connected = false
    self.pipe:connect(self.socket, function() connected = true end)
    vim.wait(2000, function() return connected end, 1)
    self.pipe:read_start(function() end)
    self.screen_calls = 0
    if options.page ~= false and not options.clean then
        local page = vim.tbl_extend("force", { icons = true, here = true, touch = false }, options.page or {})
        self:to_screen("nvim_exec_lua", "local p = ... p.channel = 0 for _, c in ipairs(vim.api.nvim_list_chans()) do p.channel = math.max(p.channel, c.id) end require('pi.host').attach(p) PI_PAGE = p.channel", { page })
    end
    self:to_screen("nvim_ui_attach", options.columns or 100, options.lines or 30, { rgb = true, ext_linegrid = true })
    vim.wait(2000, function() return #self:request("nvim_list_uis") > 0 end, 2)
    self:settle()
end

function Editor:to_screen(method, ...)
    self.screen_calls = self.screen_calls + 1
    self.pipe:write(vim.mpack.encode({ 0, self.screen_calls, method, { ... } }))
end

function Editor:resize(columns, lines)
    self:to_screen("nvim_ui_try_resize", columns, lines)
    self:settle(60)
end

function Editor:detach()
    self.pipe:close()
    self.pipe = nil
    vim.wait(2000, function() return #self:request("nvim_list_uis") == 0 end, 2)
end

-- Neovim answers most requests only when it is not in the middle of a command:
-- while it waits for a key, asking would wait for ever.
local ALWAYS = { nvim_get_mode = true, nvim_input = true, nvim_input_mouse = true }

function Editor:request(method, ...)
    if not ALWAYS[method] and vim.rpcrequest(self.channel, "nvim_get_mode").blocking then
        error("Neovim waits for a key, after typing " .. (self.typed or "nothing"), 2)
    end
    if method == "nvim_input" then
        self.typed = ...
    end
    return vim.rpcrequest(self.channel, method, ...)
end

function Editor:lua(code, ...)
    return self:request("nvim_exec_lua", code, { ... })
end

-- Types keys as the user would, and waits until they were handled.
function Editor:type(keys, wait)
    self:request("nvim_input", keys)
    self:settle(wait)
end

function Editor:settle(wait)
    vim.wait(wait or 30)
    for _ = 1, 200 do
        local mode = self:request("nvim_get_mode")
        if mode.blocking or self:lua("return vim.fn.getchar(1)") == 0 then
            break
        end
        vim.wait(5)
    end
end

function Editor:blocked()
    return self:request("nvim_get_mode").blocking
        or self:lua("return package.loaded['pi.ask'] ~= nil and package.loaded['pi.ask'].open")
end

function Editor:mode()
    return self:request("nvim_get_mode").mode
end

function Editor:lines()
    return self:request("nvim_buf_get_lines", 0, 0, -1, false)
end

function Editor:name()
    return self:lua("return vim.api.nvim_buf_get_name(0)")
end

function Editor:cursor()
    return self:request("nvim_win_get_cursor", 0)
end

function Editor:sent(name)
    return vim.tbl_filter(function(each)
        return each[1] == name
    end, self:lua("return PI_SENT"))
end

-- What stands on the screen, as rows of text.
function Editor:screen()
    return self:lua([[
        vim.cmd.redraw()
        local rows = {}
        for row = 1, vim.o.lines do
            local cells = {}
            for col = 1, vim.o.columns do cells[col] = vim.fn.screenstring(row, col) end
            rows[row] = table.concat(cells)
        end
        return rows
    ]])
end

-- Errors of our own code, wherever a test did not look for them
function Editor:no_surprises()
    if self.code or self.stopped then
        return
    end
    local ok, messages = pcall(self.lua, self, "return vim.fn.execute('messages')")
    for _, sign in ipairs({ "No matching autocommands", "stack traceback", "E5108", "E5113" }) do
        if ok and messages:find(sign, 1, true) then
            error("an error was shown:\n" .. messages, 0)
        end
    end
end

function Editor:shows(text)
    return table.concat(self:screen(), "\n"):find(text, 1, true) ~= nil
end

function Editor:wait_for(check, what, timeout)
    local ok = vim.wait(timeout or 4000, function()
        return check(self)
    end, 10)
    if not ok then
        error((what or "it") .. " did not happen\n" .. table.concat(self:blocked() and { "(waits for a key)" } or self:screen(), "\n"), 2)
    end
end

function Editor:stop()
    if self.code == nil then
        pcall(vim.fn.jobstop, self.job)
        vim.wait(2000, function()
            return self.code ~= nil
        end, 5)
    end
end

function Editor:ended(timeout)
    return vim.wait(timeout or 3000, function()
        return self.code ~= nil
    end, 5)
end

-- Tests ----------------------------------------------------------------------------

M.passed, M.failed = 0, 0
M.seconds = 25 -- for one test

function M.test(name, run)
    if M.only and not name:find(M.only, 1, true) then
        return
    end
    local editors = {}
    local start = M.start
    M.start = function(options)
        local editor = start(options)
        editors[#editors + 1] = editor
        return editor
    end
    -- Whatever hangs: the Neovims under test are ended, which fails the request
    local late = false
    local deadline = assert(vim.uv.new_timer())
    deadline:start(M.seconds * 1000, 0, function()
        late = true
        for _, editor in ipairs(editors) do
            pcall(vim.uv.kill, editor.pid, "sigkill")
        end
    end)
    local ok, problem = xpcall(function()
        run()
        for _, editor in ipairs(editors) do
            editor:no_surprises()
        end
    end, debug.traceback)
    deadline:stop()
    deadline:close()
    if late then
        ok, problem = false, ("longer than %d seconds\n%s"):format(M.seconds, problem or "")
    end
    M.start = start
    for _, editor in ipairs(editors) do
        editor:stop()
    end
    if ok then
        M.passed = M.passed + 1
        io.write("  ok    ", name, problem and " (" .. problem .. ")" or "", "\n")
    else
        M.failed = M.failed + 1
        io.write("  FAIL  ", name, "\n        ", (problem:gsub("\n", "\n        ")), "\n")
    end
    io.flush()
end

-- Something measured, for the reader.
function M.note(text)
    io.write("        ", text, "\n")
end

function M.equal(got, wanted, what)
    if not vim.deep_equal(got, wanted) then
        error(("%s\n  wanted: %s\n  got:    %s"):format(what or "not equal", vim.inspect(wanted), vim.inspect(got)), 2)
    end
end

return M
