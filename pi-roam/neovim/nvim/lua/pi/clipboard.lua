-- The system clipboard. On the machine the page runs on, Neovim's own way
-- (pbcopy, wl-copy, xclip, …). Otherwise the page keeps it: it is told what is
-- yanked, and p gives what was last yanked, deleted or pasted: the page hands the
-- clipboard over only when the user pastes. Neovim never waits for it.
local api = vim.api
local M = {}

local last = { { "" }, "v" }
local by_page = false
local deleted = false -- the text on its way was deleted, not yanked

-- Neovim hands over whole lines with an empty one at the end; we keep them so.
local function joined(lines)
    return table.concat(lines, "\n")
end

local function copy(lines, kind)
    last = { lines, kind }
    vim.schedule(function()
        if deleted then
            return
        end
        require("pi.host").notify("clipboard", { text = joined(lines) })
    end)
end

local function paste()
    return last
end

local PROVIDER = { name = "pi", copy = { ["+"] = copy, ["*"] = copy }, paste = { ["+"] = paste, ["*"] = paste } }

local function load(provider)
    vim.g.clipboard = provider
    vim.g.loaded_clipboard_provider = nil
    vim.cmd.runtime("autoload/provider/clipboard.vim")
end

-- here: Neovim and the page share a clipboard.
function M.use(here)
    local want_page = not here
    if here and vim.fn.has("mac") == 0 then
        load(nil)
        want_page = vim.g.loaded_clipboard_provider ~= 2
        by_page = false
    end
    if want_page == by_page then
        return
    end
    by_page = want_page
    load(want_page and PROVIDER or nil)
end

-- What the user just pasted in the page.
function M.set(text)
    if type(text) ~= "string" or text == joined(last[1]) then
        return
    end
    local lines = vim.split((text:gsub("\r\n", "\n")), "\n", { plain = true })
    local kind = "v"
    if #lines > 1 and lines[#lines] == "" then
        kind = "V"
    end
    last = { lines, kind }
end

function M.setup()
    api.nvim_create_autocmd("TextYankPost", {
        group = api.nvim_create_augroup("pi.clipboard", { clear = true }),
        callback = function()
            local event = vim.v.event
            if not by_page or event.operator == "y" or event.regname == "+" or event.regname == "*" then
                return
            end
            deleted = true
            vim.schedule(function()
                deleted = false
            end)
        end,
    })
end

return M
