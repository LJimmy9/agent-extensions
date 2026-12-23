-- The small habits: messages without prompts, the last place in a file, q to
-- close helpers, folders opened in the viewer.
local api = vim.api
local M = {}

-- 0.13's own message area: no "Press ENTER", no empty row at the bottom.
-- Messages stand in the corner for a moment; the command line covers the
-- status line while it is used.
local function messages()
    vim.o.cmdheight = 0 -- before it is loaded: it reads the height once
    local ok, ui2 = pcall(require, "vim._core.ui2")
    if not ok then
        vim.o.cmdheight = 1
        return
    end
    vim.o.messagesopt = "hit-enter,history:10000,timeout:3500"
    local taken, notes = pcall(require, "pi.notes")
    -- Neovim hands its messages to the callback given here: ours looks at them first
    local attach = vim.ui_attach
    vim.ui_attach = function(ns, options, callback)
        return attach(ns, options, taken and notes.before(callback) or callback)
    end
    ok = pcall(ui2.enable, { enable = true, msg = { targets = { default = "msg", list_cmd = "pager" } } })
    vim.ui_attach = attach
    if not ok then
        vim.o.cmdheight = 1
        return
    end
    pcall(function()
        require("pi.lists").setup(ui2)
        notes.setup(ui2)
    end)
end

local function last_place(event)
    if vim.b[event.buf].pi_placed or event.buf ~= api.nvim_get_current_buf() then
        return
    end
    vim.b[event.buf].pi_placed = true
    local name = api.nvim_buf_get_name(event.buf)
    if name:match("/%.git/") or name:match("COMMIT_EDITMSG$") or vim.bo[event.buf].filetype:match("commit") then
        return
    end
    local place = api.nvim_buf_get_mark(event.buf, '"')
    if place[1] > 0 and place[1] <= api.nvim_buf_line_count(event.buf) and api.nvim_win_get_cursor(0)[1] == 1 then
        api.nvim_win_set_cursor(0, place)
        vim.cmd("normal! zz")
    end
end

function M.setup()
    local group = api.nvim_create_augroup("pi.start", { clear = true })
    local function on(event, callback, pattern)
        api.nvim_create_autocmd(event, { group = group, pattern = pattern, callback = callback, nested = event == "BufEnter" or event == "VimEnter" })
    end

    on("UIEnter", function()
        messages()
        return true -- once
    end)
    on("BufReadPost", last_place)
    -- Tells the pane that the user ended it, and that it did not die
    on("VimLeavePre", function()
        local path = vim.env.PI_NVIM_QUIT
        if path and path ~= "" and vim.v.dying == 0 then
            pcall(function()
                local file = vim.uv.fs_open(path, "w", 384) -- 0600
                if file then
                    vim.uv.fs_close(file)
                end
            end)
        end
    end)

    local function q_closes(event)
        vim.keymap.set("n", "q", "<cmd>quit<cr>", { buffer = event.buf, nowait = true, desc = "Close window" })
    end
    on("FileType", q_closes, { "help", "qf" })
    on("CmdwinEnter", q_closes)

    -- Neovim's message windows are no code: no marks where a line goes on
    on("FileType", function(event)
        for _, win in ipairs(vim.fn.win_findbuf(event.buf)) do
            vim.wo[win].showbreak = "NONE"
            vim.wo[win].breakindent = false
        end
    end, { "msg", "pager", "dialog", "cmd" })

    -- Wrapped lines break the drawing of floats
    on("WinNew", function()
        local win = api.nvim_get_current_win()
        if api.nvim_win_get_config(win).relative ~= "" then
            vim.wo[win].wrap = false
        end
    end)

    -- A folder opens in the file viewer, however it was asked for.
    local function folder(event)
        local name = api.nvim_buf_get_name(event.buf)
        if name ~= "" and require("pi.util").is_file(event.buf) and vim.fn.isdirectory(name) == 1 then
            if vim.bo[event.buf].modified then
                require("pi.disk").look(event.buf) -- unsaved text of a file that stood here
                return
            end
            require("pi.files").take_over(event.buf)
        end
    end
    on("BufEnter", function(event)
        if vim.v.vim_did_enter == 1 then
            folder(event)
        end
    end)
    on("VimEnter", function()
        folder({ buf = api.nvim_get_current_buf() })
    end)

    require("pi.recent").setup()
    require("pi.rescue").setup()
    require("pi.intro").setup()
end

return M
