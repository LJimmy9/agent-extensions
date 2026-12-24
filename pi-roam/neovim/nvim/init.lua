-- The built-in Neovim configuration of the Pi Roam plugin "Neovim".
-- Nothing here is downloaded, and nothing of the user's own Neovim is read.
--
--   lua/pi/keys.lua       every global key: change them there
--   lua/pi/options.lua    options
--   lua/pi/theme.lua      colours, built from the page's own
--   lua/pi/files/         the file viewer
--   lua/pi/find/          the fuzzy finder
--   lua/pi/compile/       running a command, its errors in the quickfix list

local env = require("pi.env")
env.read()

require("pi.options").setup()
require("pi.theme").setup()
require("pi.keys").setup()
require("pi.clipboard").setup()
require("pi.statusline").setup()
require("pi.host").setup()
require("pi.disk").setup()
require("pi.compile").setup()
require("pi.start").setup()
