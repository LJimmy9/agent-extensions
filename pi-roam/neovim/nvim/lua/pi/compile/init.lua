-- :Compile runs a command beside Neovim, shows what it writes, and puts the places it
-- names into the quickfix list while it runs.
local api = vim.api
local util = require("pi.util")
local output = require("pi.compile.output")
local M = {}

local MOST_PLACES = 2000

-- The last run: { command, folder, state = "running" | "ok" | "failed" | "stopped",
-- code, signal, started, clock, seconds, errors, warnings, reader, program, after }
local run = nil
local list = nil -- the id of its quickfix list, one for all runs
local home = nil -- the folder Neovim started in, whatever :cd says since

local function seconds(count)
    if count < 60 then
        return ("%.1f s"):format(count)
    end
    return ("%d min %d s"):format(math.floor(count / 60), math.floor(count % 60))
end

-- The current folder, as :cd, :tcd and :lcd set it. Where the output or another list has the
-- keyboard, that of the window the user edits in: a list keeps the folder it was opened with.
local function current_folder()
    local win = util.main_window()
    local buf = api.nvim_win_get_buf(win)
    if not util.is_file(buf) and vim.bo[buf].filetype ~= "pi-files" then
        win = output.editing_window() or win
    end
    return vim.fn.getcwd(win)
end

-- The last command ---------------------------------------------------------------------

-- By folder, over restarts, as in rescue.lua
local function memory(folder)
    local state = require("pi.env").state
    return state and state .. "/compile/" .. vim.fn.sha256(folder):sub(1, 16)
end

local function keep(command, folder)
    local path = memory(folder)
    if path then
        pcall(function()
            require("pi.env").make_folder(vim.fs.dirname(path))
            local new = ("%s.%d.new"):format(path, vim.fn.getpid())
            local file = assert(vim.uv.fs_open(new, "w", 384)) -- 0600
            vim.uv.fs_write(file, command)
            vim.uv.fs_close(file)
            vim.uv.fs_rename(new, path)
        end)
    end
end

-- The last one in this folder, or nil
local function kept(folder)
    local path = memory(folder)
    local file = path and io.open(path, "rb")
    if file then
        local command = file:read("*a")
        file:close()
        return command ~= "" and command or nil
    end
end

-- The quickfix list --------------------------------------------------------------------

-- Empties our list, or makes one after the user's own, and makes it the current one.
local function begin_list(title)
    local there = list and vim.fn.getqflist({ id = list, nr = 0 })
    if there and there.id == list then
        vim.fn.setqflist({}, "r", { id = list, items = {}, title = title })
    else
        vim.fn.setqflist({}, " ", { nr = "$", title = title })
        list = vim.fn.getqflist({ nr = "$", id = 0 }).id
    end
    M.show_list()
end

function M.show_list()
    local nr = vim.fn.getqflist({ id = list, nr = 0 }).nr
    if nr > 0 and vim.fn.getqflist({ nr = 0 }).nr ~= nr then
        vim.cmd(("silent %dchistory"):format(nr))
    end
end

-- Opens the place with this number in the current window.
function M.go(index)
    run.visited = true
    M.show_list()
    local ok, problem = pcall(vim.cmd, ("silent cc %d"):format(index))
    if not ok then
        util.error(util.plain_error(problem))
        return
    end
    vim.cmd("normal! zz")
end

-- ]q: as Neovim's own, but the first one after a run is the run's first place, not its second:
-- nothing went there by itself.
function M.next()
    local at = vim.fn.getqflist({ id = 0, idx = 0, size = 0 })
    if run and at.id == list and at.size > 0 and at.idx == 1 and not run.visited then
        run.visited = true
        local first = vim.fn.getqflist()[1]
        if first.bufnr ~= api.nvim_get_current_buf() or first.lnum ~= api.nvim_win_get_cursor(0)[1] then
            M.go(math.min(vim.v.count1, at.size))
            return
        end
    end
    local ok, problem = pcall(vim.cmd.cnext, { count = vim.v.count1 })
    if not ok then
        util.error(util.plain_error(problem))
    end
end

-- Running ------------------------------------------------------------------------------

local function on_lines(this, lines, rest)
    if this ~= run then
        return
    end
    local found, errors = {}, this.errors
    for nth, line in ipairs(lines) do
        local place = this.reader.size < MOST_PLACES and this.reader:read(line)
        if place then
            this.kinds[place.index] = place.type
            if place.above and nth > 1 then
                found[#found + 1] = { line = nth - 1, index = place.index, type = place.type }
            end
            found[#found + 1] = { line = nth, index = place.index, type = place.type }
            this.errors = this.errors + (place.type == "E" and 1 or 0)
            this.warnings = this.warnings + (place.type == "W" and 1 or 0)
        end
    end
    output.add(lines, rest, found)
    if this.errors ~= errors then
        require("pi.statusline").redraw()
    end
end

-- "3 errors, 1 warning", with what is not 0
local function counts(this)
    local parts = {}
    if this.errors > 0 then
        parts[1] = util.plural(this.errors, "error")
    end
    if this.warnings > 0 then
        parts[#parts + 1] = util.plural(this.warnings, "warning")
    end
    return table.concat(parts, ", ")
end

local function on_end(this, code, signal)
    this.seconds = (vim.uv.hrtime() - this.clock) / 1e9
    this.code, this.signal = code, signal
    this.state = this.program.stopped and "stopped" or (code == 0 and signal == 0) and "ok" or "failed"
    if this ~= run then
        return
    end
    local text = this.state
    if this.state == "failed" then
        text = signal ~= 0 and ("failed, ended by signal %d"):format(signal) or ("failed, exit %d"):format(code)
    end
    local many = this.reader.size >= MOST_PLACES and (", only the first %d places are listed"):format(MOST_PLACES) or ""
    local found = counts(this)
    text = ("%s%s%s, %s"):format(text, found ~= "" and ", " .. found or "", many, seconds(this.seconds))
    output.finish(text:sub(1, 1):upper() .. text:sub(2), this.state == "ok")
    require("pi.statusline").redraw()
    local say = this.state == "failed" and util.error or util.say
    if this.after then
        vim.schedule(this.after)
    elseif not output.shown_here() then -- a message would cover the same words at the output's end
        say(util.cut(this.command, 40) .. ": " .. text)
    end
end

local function start(command, folder)
    local buf = api.nvim_win_get_buf(util.main_window())
    -- A command in a subfolder may read the rest of the project too
    local problems = require("pi.disk").save_all_in({ home, folder })
    if #problems > 0 then
        util.error("Not run. " .. table.concat(problems, ". "))
        return
    end
    keep(command, folder)
    local this = {
        command = command, folder = folder, state = "running", started = os.time(), clock = vim.uv.hrtime(),
        errors = 0, warnings = 0, kinds = {}, -- by place: "E" | "W" | "I"
    }
    run = this
    begin_list(command)
    local format = require("pi.compile.format")
    this.reader = format.reader(list, folder, format.theirs(buf), command)
    output.begin(command, ("in %s, started %s"):format(util.short_home(folder), os.date("%H:%M:%S")))
    if not output.away then
        output.show()
    end
    local program, problem = require("pi.compile.run").start({
        command = command,
        folder = folder,
        on_lines = function(...)
            on_lines(this, ...)
        end,
        on_end = function(...)
            on_end(this, ...)
        end,
    })
    if not program then
        this.program = { stopped = false }
        output.add({ problem }, "", {})
        on_end(this, 127, 0)
        return
    end
    this.program = program
    require("pi.statusline").redraw()
end

-- The old one is wholly gone before the new one starts: they may want the same port.
local function start_after(command, folder)
    if run and run.state == "running" then
        run.after = function()
            start(command, folder)
        end
        run.program.stop()
    else
        start(command, folder)
    end
end

-- Puts ":Compile" into the command line, with the last command to change or take: the last one
-- in the current folder, or else the last one there was.
function M.prompt()
    local folder = current_folder()
    local command = run and (run.folder == folder and run.command or kept(folder) or run.command) or kept(folder) or ""
    api.nvim_feedkeys(":Compile " .. command:gsub("%c", "\22%0"), "ni", false) -- before what is typed already
end

function M.compile(command)
    command = vim.trim(command)
    if command == "" then
        M.prompt()
        return
    end
    if run and run.state == "running" then
        local answer = require("pi.ask").ask({
            title = "Stop what runs?",
            lines = { { { run.command, "PiMuted" } } },
            buttons = { { "s", "Stop it, run the new one" }, { "n", "Cancel" } },
            cancel = "n",
        })
        if answer ~= "s" then
            return
        end
    end
    output.away = false
    start_after(command, current_folder())
end

-- The last command again, in the folder it ran in, wherever the user is by now.
function M.again()
    local folder = run and run.folder or current_folder()
    local command = run and run.command or kept(folder)
    if not command then
        M.prompt()
        return
    end
    start_after(command, folder)
end

function M.stop()
    if not run or run.state ~= "running" then
        util.say("No command is running")
        return
    end
    run.after = nil
    run.program.stop()
end

M.toggle = output.toggle

-- For the status line: the text, and its colour
function M.status()
    if not run then
        return nil
    end
    local errors = run.errors > 0 and util.plural(run.errors, "error") or nil
    if run.state == "running" then
        return "running" .. (errors and ", " .. errors or ""), "PiBarMark"
    elseif run.state == "failed" then
        return "failed" .. (errors and ", " .. errors or ""), "PiBarLive"
    end
    return run.state, "PiBarMuted"
end

-- For the agent, which only reads --------------------------------------------------------

local LINES, MOST, BYTES, LISTED = 200, 2000, 48 * 1024, 200

-- What the last run came to. asked: { from, lines }; without `from` the end of the output.
-- Changes nothing: no window, no list, no run.
function M.report(asked)
    if not run then
        return { state = "none" }
    end
    local first, count = output.range()
    local wanted = math.max(1, math.min(asked.lines or LINES, MOST))
    local from = math.max(first, asked.from or count - wanted + 1)
    local to = math.min(count, from + wanted - 1)
    local lines, bytes = output.lines(from, to), 0
    -- What is too much goes from the side away from what was asked for
    local kept, step = {}, asked.from and 1 or -1
    for nth = asked.from and 1 or #lines, asked.from and #lines or 1, step do
        bytes = bytes + #lines[nth] + 1
        if bytes > BYTES then
            break
        end
        kept[#kept + 1] = lines[nth]
    end
    if asked.from then
        to = from + #kept - 1
    else
        from, kept = to - #kept + 1, vim.fn.reverse(kept)
    end
    local places, total = {}, 0
    for nth, item in ipairs(vim.fn.getqflist({ id = list, items = 0 }).items or {}) do
        if item.valid == 1 and item.bufnr > 0 then
            total = total + 1
            if total <= LISTED then
                places[total] = {
                    file = util.relative(api.nvim_buf_get_name(item.bufnr), run.folder),
                    line = item.lnum, column = item.col, type = run.kinds[nth] or "I",
                    text = util.cut(vim.trim((item.text:gsub("%s*\n%s*", " "))), 500),
                }
            end
        end
    end
    return {
        state = run.state, command = run.command, folder = run.folder, exitCode = run.code, signal = run.signal,
        startedAt = run.started, seconds = run.seconds or (vim.uv.hrtime() - run.clock) / 1e9,
        errors = run.errors, warnings = run.warnings, places = places, placesTotal = total,
        output = table.concat(kept, "\n"), from = from, to = to, linesTotal = count, firstKept = first,
    }
end

-- ---------------------------------------------------------------------------------------

function M.setup()
    home = vim.fn.getcwd(-1, -1)
    output.setup()
    -- Not complete = "shellcmdline": Neovim would write the file's name for each % and #
    local function complete(_, line, at)
        local command = line:sub(1, at):gsub("^%s*%a+%s*", "")
        return vim.fn.getcompletion(command, "shellcmdline")
    end
    local command = api.nvim_create_user_command
    command("Compile", function(call)
        M.compile(call.args)
    end, { nargs = "*", complete = complete, desc = "Run a command, its errors in the quickfix list" })
    command("Recompile", M.again, { desc = "Run the last command again" })
    command("CompileStop", M.stop, { desc = "Stop the command that runs" })
end

return M
