-- All tests of the built-in configuration:
--     nvim --clean --headless -l test/nvim/run.lua [words of test names]
-- They run in temporary folders, with a home folder and a clipboard of their own.
local here = vim.fs.dirname(vim.fs.normalize(vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p")))
package.path = here .. "/?.lua;" .. here .. "/../../nvim/lua/?.lua;" .. here .. "/../../nvim/lua/?/init.lua;" .. package.path

local t = require("lib")
t.only = #_G.arg > 0 and table.concat(_G.arg, " ") or nil
-- The whole run ends too, even if a wait in the tests themselves goes wrong
assert(vim.uv.new_timer()):start(10 * 60 * 1000, 0, function()
    io.write("\nended after ten minutes\n")
    os.exit(1)
end)
for _, name in ipairs({ "plan", "apply", "files", "find", "keys", "disk", "safe", "start", "theme", "compile" }) do
    if vim.uv.fs_stat(here .. "/" .. name .. "_test.lua") then
        io.write(name, "\n")
        require(name .. "_test")
    end
end
io.write(("\n%d passed, %d failed\n"):format(t.passed, t.failed))
vim.cmd(t.failed > 0 and "cquit 1" or "qall!")
