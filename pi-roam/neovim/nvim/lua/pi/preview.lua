-- Puts a file or a folder into a scratch buffer to look at. Never runs what a
-- file asks for: no modelines, no autocommands, and only its first part.
local api = vim.api
local M = {}

local MOST_BYTES = 256 * 1024
local MOST_LINES = 3000

local function put(buf, lines)
    vim.bo[buf].modifiable = true
    api.nvim_buf_set_lines(buf, 0, -1, false, lines)
    vim.bo[buf].modifiable = false
    vim.bo[buf].modified = false
end

local function plain(buf)
    pcall(vim.treesitter.stop, buf)
    vim.bo[buf].syntax = ""
end

local function says(buf, text)
    plain(buf)
    put(buf, { "", "  " .. text })
    api.nvim_buf_set_extmark(buf, api.nvim_create_namespace("pi.preview"), 1, 0, { end_col = #text + 2, hl_group = "PiFaint" })
    return false
end

-- Colours like in an editor window: treesitter where a parser ships, otherwise
-- Vim's syntax.
function M.color(buf, filetype)
    plain(buf)
    if not filetype or filetype == "" then
        return
    end
    local language = vim.treesitter.language.get_lang(filetype) or filetype
    if not pcall(vim.treesitter.start, buf, language) then
        vim.bo[buf].syntax = filetype
    end
end

local function folder(buf, path)
    local names = {}
    local handle, _, code = vim.uv.fs_scandir(path) -- vim.fs.dir would say nothing
    if not handle then
        return says(buf, code == "EACCES" and "No permission to read this folder" or "Cannot read this folder")
    end
    for name, kind in vim.uv.fs_scandir_next, handle do
        names[#names + 1] = kind == "directory" and name .. "/" or name
        if #names >= MOST_LINES then
            break
        end
    end
    if #names == 0 then
        return says(buf, "Empty folder")
    end
    table.sort(names, function(a, b)
        local x, y = vim.endswith(a, "/"), vim.endswith(b, "/")
        if x ~= y then
            return x
        end
        return a:lower() < b:lower()
    end)
    plain(buf)
    for nth, name in ipairs(names) do
        names[nth] = " " .. name:gsub("\n", " ")
    end
    put(buf, names)
    return true
end

function M.from_buffer(buf, source)
    put(buf, api.nvim_buf_get_lines(source, 0, -1, false))
    M.color(buf, vim.bo[source].filetype)
    vim.bo[buf].tabstop = vim.bo[source].tabstop
    return true
end

-- Answers whether there is text to look at.
function M.fill(buf, path)
    api.nvim_buf_clear_namespace(buf, api.nvim_create_namespace("pi.preview"), 0, -1)
    -- What is open shows as it is there, with changes not yet saved
    local open = vim.fn.bufnr("^" .. vim.fn.escape(path, "\\*?[]{},^$~") .. "$")
    if open > 0 and api.nvim_buf_is_loaded(open) and api.nvim_buf_get_name(open) == path and require("pi.util").is_file(open) then
        put(buf, api.nvim_buf_get_lines(open, 0, MOST_LINES, false))
        M.color(buf, vim.bo[open].filetype)
        return true
    end
    local stat = vim.uv.fs_stat(path)
    if not stat then
        return says(buf, "This file is gone")
    elseif stat.type == "directory" then
        return folder(buf, path)
    elseif stat.type ~= "file" then
        return says(buf, ("This is %s"):format(require("pi.util").not_a_file(path) or "not a file"))
    end
    local file = io.open(path, "rb")
    if not file then
        return says(buf, "No permission to read this file")
    end
    local text = file:read(MOST_BYTES) or ""
    file:close()
    if text == "" then
        return says(buf, "Empty file")
    elseif text:sub(1, 8000):find("\0", 1, true) then
        return says(buf, "Not a text file")
    end
    local lines = vim.split((text:gsub("\r\n", "\n")), "\n", { plain = true })
    if lines[#lines] == "" then
        table.remove(lines)
    end
    if #lines > MOST_LINES then
        lines = vim.list_slice(lines, 1, MOST_LINES)
    end
    local longest = 0
    for _, line in ipairs(lines) do
        longest = math.max(longest, #line)
    end
    put(buf, lines)
    -- A minified file would take seconds to colour
    M.color(buf, longest < 2000 and vim.filetype.match({ filename = path, contents = vim.list_slice(lines, 1, 50) }) or nil)
    return true
end

function M.buffer()
    local buf = api.nvim_create_buf(false, true)
    vim.bo[buf].bufhidden = "hide"
    vim.bo[buf].undolevels = -1
    vim.bo[buf].modeline = false
    vim.bo[buf].tabstop = 4
    vim.bo[buf].modifiable = false
    return buf
end

return M
