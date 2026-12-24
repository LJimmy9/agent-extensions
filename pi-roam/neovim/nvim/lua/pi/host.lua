-- What the page calls, and what it is told.
-- Without any page everything here is harmless.
local api = vim.api
local util = require("pi.util")
local M = {}

local DAY = 24 * 60 * 60
local pages = {} -- channel -> what the page said when it attached
local current = nil -- the channel of the page that has the keyboard
local alone_since = os.time()
local last_state = nil

M.idle_seconds = DAY

local function prune()
    for channel in pairs(pages) do
        if not next(api.nvim_get_chan_info(channel)) then
            pages[channel] = nil
        end
    end
    if current and not pages[current] then
        current = next(pages)
    end
end

function M.connected()
    prune()
    return current ~= nil
end

function M.touch()
    return current ~= nil and pages[current] ~= nil and pages[current].touch == true
end

-- To the page with the keyboard. Answers whether there was one.
function M.notify(name, payload)
    prune()
    if not current then
        return false
    end
    return (pcall(vim.rpcnotify, current, "pi", name, payload or vim.empty_dict()))
end

-- State -----------------------------------------------------------------------

-- Buffers with changes that are nowhere else: files, texts without a name, and
-- folders whose edits were not applied.
function M.unsaved()
    local found = {}
    for _, buf in ipairs(api.nvim_list_bufs()) do
        if api.nvim_buf_is_loaded(buf) and vim.bo[buf].modified then
            local kind = vim.bo[buf].buftype
            if kind == "" or kind == "acwrite" then
                found[#found + 1] = buf
            end
        end
    end
    return found
end

local function state()
    local buf = api.nvim_win_get_buf(util.main_window())
    local path, name = "", ""
    if vim.bo[buf].filetype == "pi-files" then
        path = util.relative(require("pi.files").folder_of(buf))
        name = vim.fs.basename(require("pi.files").folder_of(buf)) .. "/"
    elseif util.is_file(buf) and api.nvim_buf_get_name(buf) ~= "" then
        path = util.relative(api.nvim_buf_get_name(buf))
        name = vim.fs.basename(path)
    end
    return { path = path, name = name, modified = vim.bo[buf].modified, unsaved = #M.unsaved() }
end

local function send_state(channel)
    local now = state()
    if not channel and vim.deep_equal(now, last_state) then
        return
    end
    last_state = now
    for page in pairs(pages) do
        if not channel or channel == page then
            pcall(vim.rpcnotify, page, "pi", "state", now)
        end
    end
end

local state_waiting = false

function M.state_changed()
    if state_waiting or not next(pages) then
        return
    end
    state_waiting = true
    vim.schedule(function()
        state_waiting = false
        prune()
        send_state()
    end)
end

-- Called by the page ----------------------------------------------------------

local function choose(channel)
    current = channel
    require("pi.clipboard").use(pages[channel].here ~= false)
end

function M.attach(page)
    page = page or {}
    local channel = page.channel
    if type(channel) ~= "number" then
        return false
    end
    local fresh = pages[channel] == nil
    pages[channel] = { touch = page.touch == true, here = page.here ~= false }
    if not current or fresh then
        choose(channel)
    end
    local icons = require("pi.icons")
    if (page.icons == true) ~= icons.shown then
        icons.shown = page.icons == true
        if package.loaded["pi.files"] then
            require("pi.files").redraw()
        end
    end
    require("pi.clipboard").entered()
    M.theme(page.colors)
    send_state(channel)
    require("pi.disk").awake()
    return true
end

function M.focus(channel)
    if pages[channel] and channel ~= current then
        choose(channel)
    end
    require("pi.clipboard").entered()
    return true
end

function M.theme(colors)
    if type(colors) == "table" and next(colors) then
        local theme = require("pi.theme")
        theme.from_page = true
        theme.set(colors)
        if api.nvim_get_mode().mode ~= "n" then
            -- While the user answers a prompt nothing else would draw the text anew
            pcall(api.nvim__redraw, { valid = false, statusline = true, winbar = true, flush = true })
        end
    end
    return true
end

function M.clipboard(text)
    require("pi.clipboard").set(text)
    return true
end

function M.puts(keys)
    return require("pi.clipboard").puts(keys)
end

function M.copied(text)
    require("pi.clipboard").copied(text)
    return true
end

-- Runs `action` once Neovim is back in normal mode, whatever the user was doing.
local function in_normal_mode(action, tries)
    local mode = api.nvim_get_mode()
    if mode.mode == "n" and not require("pi.ask").open then
        return action()
    elseif (tries or 0) > 40 then
        return
    end
    if not tries then
        api.nvim_input(require("pi.ask").open and "<Esc>" or "<C-\\><C-n>")
    end
    vim.defer_fn(function()
        in_normal_mode(action, (tries or 0) + 1)
    end, 10)
end

function M.open(target)
    if type(target) ~= "table" or type(target.path) ~= "string" or target.path == "" then
        return false
    end
    local line = type(target.line) == "number" and target.line or nil
    local col = type(target.col) == "number" and target.col or 1
    if package.loaded["pi.find"] then
        require("pi.find").close()
    end
    in_normal_mode(function()
        M.show(target.path, line, col)
    end)
    return true
end

-- Shows a file, or a folder in the viewer, in a window meant for files.
function M.show(path, line, col)
    path = vim.fs.normalize(vim.fn.fnamemodify(path, ":p"))
    local win = util.main_window()
    local kind = vim.bo[api.nvim_win_get_buf(win)].buftype
    if kind ~= "" and kind ~= "acwrite" then
        for _, other in ipairs(api.nvim_tabpage_list_wins(0)) do
            if not util.is_float(other) and util.is_file(api.nvim_win_get_buf(other)) then
                win = other
                break
            end
        end
    end
    api.nvim_set_current_win(win)
    if vim.fn.isdirectory(path) == 1 then
        require("pi.files").open(path)
        return
    end
    if api.nvim_buf_get_name(0) ~= path then
        local ok, problem = pcall(util.edit, path)
        if not ok and not tostring(problem):find("E325") then
            util.error(util.plain_error(problem))
            return
        end
    end
    if line then
        vim.cmd("normal! m'")
        line = math.max(1, math.min(line, api.nvim_buf_line_count(0)))
        local text = api.nvim_buf_get_lines(0, line - 1, line, false)[1] or ""
        api.nvim_win_set_cursor(0, { line, math.max(0, math.min((col or 1) - 1, #text)) })
        vim.cmd("normal! zz")
    end
end

-- Answers how many buffers are unsaved; with 0 Neovim is on its way out.
function M.quit()
    local count = #M.unsaved()
    if count == 0 then
        vim.schedule(function()
            vim.cmd("qall!")
        end)
    end
    return count
end

-- ZR
function M.restart()
    local unsaved = M.unsaved()
    if #unsaved > 0 then
        local names = {}
        for _, buf in ipairs(unsaved) do
            local name = api.nvim_buf_get_name(buf)
            names[#names + 1] = name == "" and "a text without a name" or vim.fs.basename((name:gsub("/$", "")))
        end
        util.error("Not restarted. Unsaved: " .. table.concat(names, ", "))
    elseif not M.notify("restart") then
        util.error("Only the page can restart Neovim. Quit with :q")
    end
end

function M.leave()
    if not M.notify("leave") then
        util.say("No chat is attached")
    end
end

-- The end ---------------------------------------------------------------------

local function attached()
    prune()
    return next(pages) ~= nil or #api.nvim_list_uis() > 0
end

-- Nobody has looked for a day and nothing would be lost.
function M.check_idle()
    if attached() then
        alone_since = os.time()
    elseif os.time() - alone_since >= M.idle_seconds and #M.unsaved() == 0 then
        vim.cmd("qall!")
    end
end

function M.setup()
    local group = api.nvim_create_augroup("pi.host", { clear = true })
    api.nvim_create_autocmd({ "BufEnter", "BufFilePost", "BufWritePost", "BufDelete", "WinEnter", "FileType" }, {
        group = group,
        callback = M.state_changed,
    })
    api.nvim_create_autocmd("OptionSet", { group = group, pattern = "modified", callback = M.state_changed })
    api.nvim_create_autocmd({ "UILeave", "ChanClose" }, {
        group = group,
        callback = function()
            alone_since = os.time()
            vim.schedule(function()
                prune()
                if not attached() then
                    pcall(vim.cmd.wshada)
                end
            end)
        end,
    })
    local timer = assert(vim.uv.new_timer())
    timer:start(10 * 60 * 1000, 10 * 60 * 1000, vim.schedule_wrap(M.check_idle))
end

return M
