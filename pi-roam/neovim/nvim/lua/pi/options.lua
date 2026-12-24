local M = {}

-- Parts of Neovim's own runtime that are switched off, and why.
local OFF = {
    loaded_netrw = 1, -- our file viewer opens folders
    loaded_netrwPlugin = 1,
    qf_disable_statusline = 1, -- there is one status line, ours
    loaded_nvim_dir_plugin = true, -- the same, 0.13's own
    loaded_autoread = 1, -- disk.lua watches files, and only while somebody looks
    loaded_nvim_net_plugin = true, -- would fetch :edit https://…
    loaded_spellfile_plugin = true, -- would download spell files
    loaded_rplugin = 1,
    loaded_remote_plugins = 1,
    loaded_tutor_mode_plugin = 1,
    loaded_shada_plugin = 1,
    loaded_python3_provider = 0,
    loaded_ruby_provider = 0,
    loaded_perl_provider = 0,
    loaded_node_provider = 0,
}

function M.setup()
    for name, value in pairs(OFF) do
        vim.g[name] = value
    end
    vim.g.mapleader = " "
    vim.g.maplocalleader = " "

    local o = vim.o
    o.termguicolors = true
    o.mouse = "a"
    o.mousemodel = "extend"
    -- The page sends one turn per row its wheel or trackpad moved
    o.mousescroll = "ver:1,hor:2"
    -- Named, or the page would draw the cursor in its letter's colour
    o.guicursor = "n-v-c-sm-t:block-Cursor,i-ci-ve:ver25-Cursor,r-cr-o:hor20-Cursor"
    o.clipboard = "unnamedplus"
    o.timeoutlen = 400
    o.updatetime = 250
    o.hidden = true
    o.confirm = false
    o.autoread = false -- it empties a buffer whose file can no longer be read
    o.fileformats = "unix,dos"
    o.switchbuf = "uselast"
    o.undolevels = 10000

    -- What a line looks like
    o.number = true
    o.relativenumber = false
    o.numberwidth = 4
    o.signcolumn = "no"
    o.foldcolumn = "0"
    o.foldenable = false
    o.cursorline = true
    o.scrolloff = 6
    o.sidescrolloff = 8
    o.wrap = true
    o.linebreak = true
    o.breakindent = true
    o.showbreak = "› " -- a sign that Pi's code font has
    o.list = false
    o.fillchars = "eob: ,diff: ,lastline: ,msgsep:─"
    o.display = "lastline"

    -- The frame around it
    o.laststatus = 3
    o.showtabline = 1
    o.showmode = false
    o.showcmd = false
    o.ruler = false
    o.winborder = "rounded"
    o.splitbelow = true
    o.splitright = true
    -- W and F: the dot in the status line already says what was saved
    o.shortmess = "aoOtTIcCFWs"
    -- Whole files side by side: nothing is folded away
    o.diffopt = "internal,filler,closeoff,indent-heuristic,algorithm:histogram,linematch:60,inline:char,context:1000000,foldcolumn:0"

    o.completeopt = "menuone,noselect"
    o.wildoptions = "pum"
    o.wildmode = "longest:full,full"
    o.pumheight = 12
    o.pumborder = "rounded"

    o.ignorecase = true
    o.smartcase = true
    o.hlsearch = false

    o.expandtab = true
    o.tabstop = 4
    o.softtabstop = 4
    o.shiftwidth = 4

    -- What is written to disk: the files the user saves, and our one state folder.
    local state = require("pi.env").state
    o.swapfile = false
    o.backup = false
    -- A disk may be full: the old text is kept in our own folder until the new one is
    -- written. The file itself stays the same one, with its links and permissions
    o.writebackup = true
    o.backupcopy = "yes"
    o.undofile = false
    -- A folder or a file from somebody else sets nothing: exrc is about the one, modeline the other
    o.exrc = false
    o.modeline = false
    if state then
        o.shada = "'300,<50,s10,h"
        o.shadafile = state .. "/main.shada"
    else
        o.shadafile = "NONE"
    end
    -- Only used by commands the user types (:mkview, zg, …). Kept out of
    -- Neovim's usual folders all the same.
    local own = state or vim.fs.dirname(vim.fn.tempname())
    o.viewdir = own .. "/view"
    o.undodir = own .. "/undo"
    o.backupdir = own .. "/backup"
    require("pi.env").make_folder(o.backupdir)
    o.directory = own .. "/swap"
    o.spellfile = own .. "/spell.utf-8.add"
end

return M
