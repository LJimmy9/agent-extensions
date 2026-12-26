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

-- gL on a selection: a cursor on every place of its text in the file, with that text selected.
local function selected_text()
    local mode, from, to = vim.fn.mode(), vim.fn.getpos("v"), vim.fn.getpos(".")
    local lines = vim.fn.getregion(from, to, { type = mode })
    local problem = table.concat(lines) == "" and "There is no text in the selection"
        or mode == "\22" and #lines > 1 and "A block of several lines is not one text to look for. Select it with v or V"
    if problem then
        vim.api.nvim_echo({ { problem } }, true, { err = true })
        return "<Esc>"
    end
    local last = (from[2] > to[2] or from[2] == to[2] and from[3] > to[3]) and from or to
    if mode == "v" and last[3] > #vim.fn.getline(last[2]) and last[2] < vim.fn.line("$") then
        lines[#lines + 1] = "" -- the line break at the end is selected too
    end
    local text = table.concat(vim.tbl_map(function(line)
        return (vim.fn.escape(line, "\\"):gsub("\n", "\\%%x00"))
    end, lines), "\\n")
    -- "\V" takes the text as it is, "\C" its capitals too. V means whole lines
    local pattern = "\\C\\V" .. (mode == "V" and "\\^" .. text .. "\\$" or text)
    vim.fn.setreg("/", pattern)
    vim.fn.histadd("/", pattern)
    vim.v.searchforward = 1
    if mode ~= "V" and vim.fn.search("\\C\\V" .. text .. text, "nw") > 0 then
        -- Neovim merges cursors that come together, before each has done its part
        vim.api.nvim_echo({ { "Some of these touch each other: a change can leave some of them out", "WarningMsg" } }, true, {})
    end
    -- Cursors from before are on other text, which the next command would change too
    vim.api.nvim_buf_clear_namespace(0, vim.api.nvim_create_namespace("nvim.multicursor"), 0, -1)
    local follow = vim.bo.follow
    vim.bo.follow = false -- or the way to the first place would move them
    return "<Esc>`<zqn" .. (follow and "<Cmd>setlocal follow<CR>" or "") .. "gv"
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
    -- Without 'follow' the search moves no cursors already there; "*N" goes to the start of this word
    -- "\C" makes the pattern match capitals exactly, whatever 'ignorecase' says, also for the n and N that follow
    local exact = [[*N:let @/ = '\\C' .. @/\<lt>CR>]]
    key("n", "gl", '<Cmd>setlocal nofollow<Bar>execute "normal! ' .. exact .. [[" .. repeat('1Qn', v:count1)<CR>]], "Cursor here, next match")
    key("x", "gl", "Q", "A cursor on every line")
    key("n", "gL", '<Cmd>let b:pi_follow = &follow<Bar>setlocal nofollow<Bar>execute "normal! ' .. exact .. 'zqn"<Bar>let &l:follow = b:pi_follow<CR>', "Cursors on this word")
    key("x", "gL", selected_text, "Cursors on this text", { expr = true })
    key("n", "<Esc>", one_cursor, "Back to one cursor", { expr = true })

    -- Remove these five lines to have brackets and quotes typed one by one again
    for _, char in ipairs({ "(", ")", "[", "]", "{", "}", '"', "'", "`", "“", "”", "‘", "’" }) do
        key("i", char, call("pi.autopairs", "char", char), "Both ends, or over it")
    end
    key("i", "<BS>", call("pi.autopairs", "backspace"), "Delete, both of a pair")
    key("i", "<CR>", call("pi.autopairs", "enter"), "New line, also in a pair")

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
