-- The system clipboard. On the machine the page runs on, Neovim's own way
-- (pbcopy, wl-copy, xclip, …). Otherwise the page keeps it: it is told what is
-- yanked, and hands the clipboard over only when the user pastes or presses p: it
-- keeps the p until the text is here. So p always gives `last`, and Neovim waits for
-- nothing. A p that nobody pressed (a macro, a dot) gives what Neovim has.
local api = vim.api
local M = {}

local last = { { "" }, "v" }
local by_page = false
local seen = nil -- the clipboard's text, as far as Neovim was told
local own = false -- `last` was yanked or deleted here, not copied elsewhere
local entered = false -- the user came into the pane since then, maybe with a new copy
local deleted = false -- the text on its way was deleted, not yanked

-- Neovim hands over whole lines with an empty one at the end; we keep them so.
local function joined(lines)
    return table.concat(lines, "\n")
end

local function copy(lines, kind)
    last = { lines, kind }
    own, entered = true, false
    vim.schedule(function()
        if deleted then
            return
        end
        if require("pi.host").notify("clipboard", { text = joined(lines) }) then
            seen = joined(lines)
        end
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
    -- v:register, which M.puts goes by, names the clipboard only after a first command
    if want_page and vim.v.register == '"' and api.nvim_get_mode().mode == "n" then
        vim.cmd("normal! \27")
    end
end

-- What the user just pasted in the page.
function M.set(text)
    if type(text) ~= "string" then
        return
    end
    text = text:gsub("\r\n", "\n")
    seen, own = text, false
    if text == joined(last[1]) then
        return -- keeps its kind: whole lines, a block
    end
    local lines = vim.split(text, "\n", { plain = true })
    local kind = "v"
    if #lines > 1 and lines[#lines] == "" then
        kind = "V"
    end
    last = { lines, kind }
end

-- What the page found in the clipboard at a p. A text it had before is older than
-- what was deleted here since.
function M.copied(text)
    if type(text) == "string" and text:gsub("\r\n", "\n") ~= seen then
        M.set(text)
    end
end

-- The user came into the pane.
function M.entered()
    entered = true
end

-- Whether a p mapped to something else begins with a put all the same.
local function still_puts(keys, mode)
    local map = vim.fn.maparg(keys, mode, false, true)
    if vim.tbl_isempty(map) then
        return true
    end
    local rhs = map.expr == 0 and map.rhs or ""
    return rhs:gsub('^"_[cdx]', ""):gsub('^"[+*]', ""):find("^[gz%[%]]?[pP]") ~= nil
end

-- Whether these keys, or a p after them, put the clipboard, and the user may have
-- copied something newer elsewhere. Asked by the page before it reads anything.
function M.puts(keys)
    local mode = api.nvim_get_mode().mode
    local visual = mode:find("^[vV\22]") ~= nil
    if not by_page or not (visual or mode:find("^n") and not mode:find("^no")) then
        return false
    elseif vim.v.register ~= "+" and vim.v.register ~= "*" then
        return false
    elseif own and not entered then
        return false
    end
    keys = keys:gsub("^%d+", "")
    return not keys:find("[pP]$") or (vim.bo.modifiable or vim.bo.buftype == "terminal") and still_puts(keys, visual and "x" or "n")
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
