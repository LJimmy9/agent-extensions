-- Quotes to the chat. The format:
--
--   > `src/foo.ts:12-15`
--   >
--   > ```ts
--   > const x = 1
--   > ```
--
--   the message
local api = vim.api
local util = require("pi.util")
local M = {}

local CANCELLED = "\1"

local LANGUAGE = {
    typescript = "ts",
    typescriptreact = "tsx",
    javascript = "js",
    javascriptreact = "jsx",
    help = "text",
    qf = "text",
}

local NS = api.nvim_create_namespace("pi.quote")

-- first, last: the lines it will be about, marked while the user writes
local function ask_message(first, last)
    local buf = api.nvim_get_current_buf()
    if first then
        for row = first, last do
            api.nvim_buf_set_extmark(buf, NS, row - 1, 0, { line_hl_group = "Visual" })
        end
        vim.cmd.redraw()
    end
    local ok, value = pcall(vim.fn.input, { prompt = "Message: ", cancelreturn = CANCELLED })
    if api.nvim_buf_is_valid(buf) then
        api.nvim_buf_clear_namespace(buf, NS, 0, -1)
    end
    if not ok or value == CANCELLED then
        return nil
    end
    return vim.trim(value)
end

local function send(text, note)
    if require("pi.host").notify("chat", { text = text }) then
        util.say(note .. " for the message box")
        return
    end
    util.set_clipboard(text)
    util.say(note .. " copied: no chat is attached")
end

local function code(text)
    if text:find("`", 1, true) then
        return "`` " .. text .. " ``"
    end
    return "`" .. text .. "`"
end

local function place(buf, first, last)
    local range = first == last and tostring(first) or ("%d-%d"):format(first, last)
    local name = api.nvim_buf_get_name(vim.b[buf].pi_disk_of or buf)
    if name == "" or (not util.is_file(buf) and not vim.b[buf].pi_disk_of) then
        local server = vim.v.servername ~= "" and "?server=" .. vim.uri_encode(vim.v.servername, "rfc2396") or ""
        return ("nvim://buffer/%d:%s%s"):format(buf, range, server)
    end
    return util.relative(name) .. ":" .. range .. (vim.b[buf].pi_disk_of and " (on disk)" or "")
end

local function language(buf)
    local kind = vim.bo[buf].filetype
    kind = LANGUAGE[kind] or kind
    return kind:match("^[%w_+%-]+$") or ""
end

function M.lines(first, last)
    local buf = api.nvim_get_current_buf()
    local quote, note
    if vim.bo[buf].filetype == "pi-files" then
        local paths = require("pi.files").paths(buf, first, last)
        quote = {}
        for _, path in ipairs(paths) do
            quote[#quote + 1] = "> " .. code(path)
        end
        note = #paths == 1 and paths[1] or util.plural(#paths, "path")
    else
        local lines = api.nvim_buf_get_lines(buf, first - 1, last, false)
        local longest = 0
        for _, line in ipairs(lines) do
            for run in line:gmatch("`+") do
                longest = math.max(longest, #run)
            end
        end
        local fence = ("`"):rep(math.max(3, longest + 1))
        quote = { "> " .. code(place(buf, first, last)), ">", "> " .. fence .. language(buf) }
        for _, line in ipairs(lines) do
            quote[#quote + 1] = line == "" and ">" or "> " .. line
        end
        quote[#quote + 1] = "> " .. fence
        note = util.plural(#lines, "line")
    end
    local message = ask_message(first, math.min(last, api.nvim_buf_line_count(0)))
    if not message then
        return
    end
    local text = table.concat(quote, "\n")
    if message ~= "" then
        text = text .. "\n\n" .. message
    end
    send(text, note)
end

function M.normal()
    local first = api.nvim_win_get_cursor(0)[1]
    M.lines(first, math.min(api.nvim_buf_line_count(0), first + vim.v.count1 - 1))
end

function M.visual()
    local a, b = vim.fn.line("v"), vim.fn.line(".")
    vim.cmd.normal({ "\27", bang = true })
    M.lines(math.min(a, b), math.max(a, b))
end

function M.message()
    local message = ask_message()
    if message and message ~= "" then
        send(message, "Message")
    end
end

return M
