-- What an empty Neovim shows: the folder's name and the few keys that matter,
-- as virtual text. Gone as soon as there is anything else to see.
local api = vim.api
local util = require("pi.util")
local M = {}

local NS = api.nvim_create_namespace("pi.intro")
local shown_in = nil

local KEYS = {
    { "-", "Files in this folder" },
    { "Space f f", "Find a file" },
    { "Space f g", "Search in files" },
    { "Space f r", "Recent files" },
    { "Space c q", "Quote to the chat" },
    { "Space f k", "All keys" },
}
local GAP = 4

local function fits(win, buf)
    return api.nvim_buf_get_name(buf) == ""
        and util.is_file(buf)
        and not vim.bo[buf].modified
        and api.nvim_buf_line_count(buf) == 1
        and api.nvim_buf_get_lines(buf, 0, 1, false)[1] == ""
        and api.nvim_win_get_width(win) >= 38
        and api.nvim_win_get_height(win) >= 14
end

local function lines(width, height)
    local rows = vim.deepcopy(KEYS)
    local rescued = require("pi.rescue").names()
    local key_width, label_width = 0, 0
    if rescued then
        rows[#rows + 1] = { ":Rescued", "Bring back unsaved " .. rescued, "PiWarn" }
    end
    for _, row in ipairs(rows) do
        key_width = math.max(key_width, util.width(row[1]))
    end
    for _, row in ipairs(rows) do
        row[2] = util.cut(row[2], width - key_width - GAP - 4)
        label_width = math.max(label_width, util.width(row[2]))
    end
    local left = (" "):rep(math.max(0, math.floor((width - key_width - GAP - label_width) / 2)))
    local out = {}
    for _ = 1, math.max(1, math.floor((height - #rows - 3) * 0.42)) do
        out[#out + 1] = { { "" } }
    end
    out[#out + 1] = { { left }, { util.cut(vim.fs.basename(vim.fn.getcwd()), width - #left), "PiTitleMuted" } }
    out[#out + 1] = { { "" } }
    for _, row in ipairs(rows) do
        out[#out + 1] = {
            { left },
            { row[1] .. (" "):rep(key_width - util.width(row[1]) + GAP), row[3] or "PiTitleMuted" },
            { row[2], "PiTitleFaint" },
        }
    end
    return out
end

function M.update()
    local win = util.main_window()
    local buf = api.nvim_win_get_buf(win)
    if shown_in and api.nvim_buf_is_valid(shown_in) then
        api.nvim_buf_clear_namespace(shown_in, NS, 0, -1)
        shown_in = nil
    end
    if not fits(win, buf) or #vim.tbl_filter(function(other)
        return not util.is_float(other)
    end, api.nvim_tabpage_list_wins(0)) > 1 then
        return
    end
    api.nvim_buf_set_extmark(buf, NS, 0, 0, {
        virt_lines = lines(api.nvim_win_get_width(win), api.nvim_win_get_height(win)),
        virt_lines_leftcol = true,
    })
    shown_in = buf
end

function M.setup()
    api.nvim_create_autocmd({ "UIEnter", "VimResized", "WinResized", "BufEnter", "TextChanged", "TextChangedI", "InsertEnter", "WinNew", "DirChanged" }, {
        group = api.nvim_create_augroup("pi.intro", { clear = true }),
        callback = function()
            if #api.nvim_list_uis() > 0 then
                M.update()
            end
        end,
    })
end

return M
