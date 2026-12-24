-- The clean-up after a run that was killed. Only ever on a copy in a temporary folder.
local t = require("lib")
local here = vim.fs.dirname(vim.fs.normalize(vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p")))

t.test("lib: a killed run takes away its temporary folder, and nothing else", function()
    local text = t.read(here .. "/lib.lua")
    -- Loads the copy's lib.lua in the copy, after `before`, and is killed
    local function killed(before)
        local copy, temporary = t.folder({ ["lib.lua"] = text, ["work/precious"] = "work" }), t.folder()
        t.write(copy .. "/killed.lua", before .. [[

            local ok, lib = pcall(dofile, "lib.lua")
            io.write(ok and lib.temp or "refused: " .. lib, "\n")
            io.flush()
            vim.uv.kill(vim.uv.os_getpid(), "sigkill")
        ]])
        local result = vim.system({ t.nvim, "--clean", "--headless", "-l", "killed.lua" }, {
            cwd = copy, env = { TMPDIR = temporary }, text = true,
        }):wait(10000)
        t.equal(result.signal, 9)
        return copy, vim.trim(result.stdout .. result.stderr)
    end
    local function untouched(copy)
        vim.wait(500, function() end)
        t.equal(t.read(copy .. "/work/precious"), "work")
        t.equal(t.read(copy .. "/lib.lua"), text)
    end

    local copy, said = killed("")
    assert(said:find("/t......$"), said)
    assert(vim.wait(5000, function()
        return not t.exists(said)
    end, 10), "its temporary folder is still there")
    untouched(copy)

    copy, said = killed("vim.fn.tempname = function() return '' end")
    assert(said:find("refused: .*no temporary folder"), said)
    untouched(copy)

    -- Even when lib.lua itself is wrong about its folder
    for _, wrong in ipairs({ "vim.uv.cwd()", "'.'", "''", "vim.uv.cwd() .. '/work'" }) do
        copy = killed("vim.uv.fs_mkdtemp = function() return " .. wrong .. " end")
        untouched(copy)
    end
end)
