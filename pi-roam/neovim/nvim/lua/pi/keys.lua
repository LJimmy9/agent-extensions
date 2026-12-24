-- Every global key. One line per key: modes, key, what it does, description.
-- Change, add or remove them here; <leader>fk shows this list.
-- The keys inside the file viewer, the finder and a command's output are in
-- files/keys.lua, find/keys.lua and compile/keys.lua.
local M = { list = {} }

local group = ""

local function section(name)
    group = name
end

local function key(modes, lhs, rhs, desc, options)
    options = vim.tbl_extend("force", { desc = desc }, options or {})
    vim.keymap.set(vim.split(modes, ""), lhs, rhs, options)
    M.list[#M.list + 1] = { group = group, modes = modes, key = lhs, desc = desc }
end

-- Loads the module only when the key is pressed.
local function call(module, name, ...)
    local arguments = { ... }
    return function()
        require(module)[name](unpack(arguments))
    end
end

-- M: * with capitals taken exactly, whatever 'ignorecase' says, also by the n and N after it.
-- * itself may stop at Foo already, so it only gives the pattern here, and n does the jump.
local function next_match()
    local count, at = vim.v.count1, vim.fn.getpos(".")
    vim.cmd("normal! m'")
    local selected = vim.fn.mode():find("^[vV\22]") ~= nil
    -- "N" goes back to the start of this word. Neovim maps * itself in a selection
    local ok, problem = pcall(vim.cmd, "silent keepjumps normal" .. (selected and " *" or "! *N"))
    if ok then
        if selected then
            vim.fn.setpos(".", at)
        end
        vim.fn.setreg("/", "\\C" .. vim.fn.getreg("/"))
        ok, problem = pcall(vim.cmd, "keepjumps normal! " .. count .. "n")
    end
    if not ok then
        vim.api.nvim_echo({ { (problem:gsub("^.-(E%d+:)", "%1")) } }, true, { err = true })
    end
end

-- <Esc> in normal mode: takes the extra cursors away, if there are any.
local function one_cursor()
    local cursors = vim.api.nvim_create_namespace("nvim.multicursor")
    -- What Neovim repeats at each cursor, and a macro, may have an <Esc> of its own
    if vim.v.cascading or vim.fn.reg_executing() ~= "" or #vim.api.nvim_buf_get_extmarks(0, cursors, 0, -1, { limit = 1 }) == 0 then
        return "<Esc>"
    elseif vim.fn.mode(1):find("^ni") then
        -- After <C-o> it goes back to insert mode. From a mapping, Neovim would then run the
        -- text typed next as commands at the other cursors; so it comes as a typed key.
        vim.api.nvim_feedkeys("\27", "nti", false)
        return ""
    end
    return ("<Cmd>call nvim_buf_clear_namespace(0, %d, 0, -1)<CR>"):format(cursors)
end

function M.setup()
    M.list = {}

    section("Moving")
    key("nx", "H", "_", "First non-blank")
    key("nx", "L", "g_", "Last non-blank")
    key("nx", "j", "v:count == 0 ? 'gj' : 'j'", "Down a screen line", { expr = true })
    key("nx", "k", "v:count == 0 ? 'gk' : 'k'", "Up a screen line", { expr = true })
    key("n", "<C-d>", "<C-d>zz", "Half a page down")
    key("n", "<C-u>", "<C-u>zz", "Half a page up")
    key("nxo", "M", next_match, "Next match of this word")
    key("nxo", "m", call("pi.pairs", "go"), "Other bracket or quote") -- remove this line to have m set marks again

    section("Editing")
    key("x", "p", "P", "Paste, keep the copy")
    -- "2q=" keeps the search from moving the cursors already there, "*N" goes to the start of this word
    key("n", "gl", "<Cmd>execute 'normal! 2q=*N' .. repeat('1Qn', v:count1)<CR>", "Cursor here, next match")
    key("x", "gl", "Q", "A cursor on every line")
    key("n", "gL", "zq*", "Cursors on this word")
    key("x", "gL", "zq*", "Cursors on the selection")
    key("n", "<Esc>", one_cursor, "Back to one cursor", { expr = true })

    section("Files")
    key("n", "-", call("pi.files", "open_here"), "The folder of this file")
    key("n", "<leader>er", call("pi.files", "open_here"), "The folder of this file")
    key("n", "<leader>ss", call("pi.edit", "save"), "Save")
    key("n", "<leader>qq", "<cmd>q<cr>", "Quit this window")

    section("Finding")
    key("n", "<leader>ff", call("pi.find", "open", "files"), "Find files")
    key("n", "<leader>fb", call("pi.find", "open", "buffers"), "Find open files")
    key("n", "<leader>fo", call("pi.find", "open", "outline"), "Outline of this file")
    key("n", "<leader>fg", call("pi.find", "open", "text"), "Search in files")
    key("n", "<leader>fr", call("pi.find", "open", "recent"), "Recent files")
    key("n", "<leader>fc", call("pi.find", "open", "changed"), "Files changed in git")
    key("n", "<leader>fk", call("pi.find", "open", "keys"), "All keys")

    section("Running")
    key("n", "<leader>rr", call("pi.compile", "again"), "Run it again")
    key("n", "<leader>rc", call("pi.compile", "prompt"), "Run a command")
    key("n", "<leader>rs", call("pi.compile", "stop"), "Stop the command")
    key("n", "<leader>ro", call("pi.compile", "toggle"), "Show or hide the output")
    key("n", "]q", call("pi.compile", "next"), "Next place in the list")

    section("Chat")
    key("n", "<leader>cq", call("pi.quote", "normal"), "Quote this line")
    key("x", "<leader>cq", call("pi.quote", "visual"), "Quote the selection")
    key("n", "<leader>cm", call("pi.quote", "message"), "Message to the chat")
    key("n", "<leader>cc", call("pi.host", "leave"), "Back to the message box")

    section("Changed on disk")
    key("n", "<leader>dd", call("pi.disk", "diff"), "Compare with the disk")
    key("n", "<leader>dr", call("pi.disk", "reload"), "Take the file on disk")
    key("n", "<leader>dk", call("pi.disk", "keep"), "Keep my text")

    section("Neovim")
    key("nx", "<C-f>", "q:", "Command history")
    vim.keymap.set("x", "<C-f>", ":<C-f>", { desc = "Command history" }) -- with the selection's range
    key("t", "<Esc>", "<C-\\><C-n>", "Leave terminal mode")
    key("n", "ZR", call("pi.host", "restart"), "Restart Neovim")

    -- The Cmd keys the page hands over
    section("Mac")
    key("nxsoict", "<D-s>", call("pi.edit", "save"), "Save")
    key("nxsoict", "<D-c>", call("pi.edit", "copy"), "Copy selection or line")
    key("nxsoict", "<D-x>", call("pi.edit", "cut"), "Cut selection or line")
    key("nxsoict", "<D-z>", call("pi.edit", "undo"), "Undo")
    key("nxsoict", "<D-S-z>", call("pi.edit", "redo"), "Redo")
end

return M
