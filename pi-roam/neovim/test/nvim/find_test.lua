-- The fuzzy finder: ranking, sources with programs hidden, keys, size, speed.
local t = require("lib")
local match = require("pi.find.match")

local function rank(query, paths)
    local parsed = match.parse(query, true, true)
    local found = {}
    for _, path in ipairs(paths) do
        local text = parsed.exact_case and path or path:lower()
        local score = match.score(path, text, match.name_start(path), parsed.words)
        if score then
            found[#found + 1] = { path, score }
        end
    end
    table.sort(found, function(a, b)
        return a[2] > b[2]
    end)
    return vim.tbl_map(function(each)
        return each[1]
    end, found)
end

-- The rows that are shown, best first
local function rows(e)
    return e:lua([[
        local s = require("pi.find").peek()
        return s and vim.tbl_map(function(n) return s.engine.raw[n] end, s.ranked) or "closed"
    ]])
end

local function settled(e)
    e:wait_for(function()
        return e:lua("local s = require('pi.find').peek() return s ~= nil and not s.waiting and not s.engine:busy()")
    end, "the search ended")
    vim.wait(50)
end

local function picked(e)
    return e:lua("local s = require('pi.find').peek() return s.engine.raw[s.ranked[s.picked]]")
end

-- A folder with links to only these programs, for a PATH without the others
local function only(...)
    local folder = t.folder()
    for _, name in ipairs({ "sh", "cat", ... }) do
        local real = vim.fn.exepath(name)
        if real == "" and vim.env.PI_TEST_TOOLS then
            real = vim.env.PI_TEST_TOOLS .. "/" .. name
        end
        if not vim.uv.fs_stat(real) then
            return nil
        end
        vim.uv.fs_symlink(real, folder .. "/" .. name)
    end
    return folder
end

local function git(folder, ...)
    local result = vim.system({ "git", "-c", "user.name=t", "-c", "user.email=t@t", ... }, { cwd = folder }):wait()
    assert(result.code == 0, result.stderr)
end

local function repository(folder)
    git(folder, "init", "-q", "-b", "main")
    git(folder, "add", "-A")
    git(folder, "commit", "-q", "-m", "first")
end

t.test("find: ranking", function()
    local paths = { "src/button.ts", "src/button/index.ts", "docs/big-utterance.md", "lib/about.ts", "button.ts", "README.md" }
    local found = rank("button", paths)
    t.equal({ found[1], found[2] }, { "button.ts", "src/button.ts" }, "the name before the folders, short ones first")
    t.equal(found[3], "src/button/index.ts")
    t.equal(rank("bu ind", paths)[1], "src/button/index.ts", "every word must match")
    t.equal(rank("ind bu", paths)[1], "src/button/index.ts", "in any order")
    t.equal(rank("but zz", paths), {})
    t.equal(rank("fbb", { "xfoobarbaz.ts", "fooBarBaz.ts", "foo-bar-baz.ts" })[3], "xfoobarbaz.ts", "starts of words win")
    t.equal(rank("README", { "readme.md", "README.md" }), { "README.md" }, "a capital means exact case")
    t.equal(rank("readme", { "README.md" }), { "README.md" })
    t.equal(rank("zz", paths), {})
    t.equal(rank("grö", { "src/Größe.txt" }), { "src/Größe.txt" })
    t.equal(rank("app", { "src/app/other/deep/thing.ts", "src/app.ts" })[1], "src/app.ts")
end)

local TREE = {
    ["src/app.ts"] = "export function start() {}\nconst Needle = 1\n",
    ["src/deep/util.ts"] = "// a needle here\n",
    ["with space/größe.txt"] = "needle: 100% #1\n",
    ["README.md"] = "nothing\n",
    [".hidden"] = "needle\n",
}
local FILES = { "README.md", "src/app.ts", "src/deep/util.ts", "with space/größe.txt" }

for _, way in ipairs({ { "rg", "rg" }, { "fd", "fd" }, { "git", "git" }, { "git without a repository", "git", plain = true }, { "no program" } }) do
    t.test("find: files and text with " .. way[1], function()
        local path = only(unpack(way, 2))
        if not path then
            return "skipped: " .. way[2] .. " is not on this machine"
        end
        local folder = t.folder(TREE)
        if not way.plain then
            repository(folder)
        end
        local e = t.start({ cwd = folder, path = path })
        t.equal(e:lua("return select(2, require('pi.find.sources').files_command(vim.fn.getcwd()))"), (way.plain or not way[2]) and "lua" or way[2])
        e:type(" ff")
        settled(e)
        local shown = rows(e)
        table.sort(shown)
        t.equal(shown, FILES)
        e:type("groe<C-u>gr")
        settled(e)
        t.equal(rows(e), { "with space/größe.txt" })
        e:type("<CR>")
        t.equal(e:lines(), { "needle: 100% #1" })
        e:type(" fg")
        assert(e:shows("Type two letters"), "says how it starts")
        e:type("needle")
        settled(e)
        t.equal(#rows(e), 3, "in three files, whatever the case")
        e:type("<C-u>Needle")
        settled(e)
        t.equal(rows(e), { "const Needle = 1" }, "a capital means exact case")
        e:type("<CR>")
        t.equal({ e:name(), e:cursor() }, { folder .. "/src/app.ts", { 2, 6 } })
        e:type(" fg")
        e:type("100% #")
        settled(e)
        t.equal(rows(e), { "needle: 100% #1" })
        e:type("<C-u>qqqq")
        settled(e)
        assert(e:shows("No text matches"))
        e:type("<Esc>")
        t.equal(e:mode(), "n")
    end)
end

t.test("find: 100,000 names never block", function()
    local e = t.start({ columns = 120, lines = 40 })
    e:lua([[
        local names, words = {}, { "app", "button", "client", "data", "engine", "file", "graph", "handler", "index", "json", "kernel", "list" }
        math.randomseed(7)
        local function word() return words[math.random(#words)] end
        for n = 1, 100000 do names[n] = ("%s/%s-%d/%s%s.ts"):format(word(), word(), n % 97, word(), n) end
        local sources = require("pi.find.sources")
        local real = sources.files
        sources.files = function()
            local source = real()
            source.read = function(run)
                for at = 1, #names, 2000 do run.add(vim.list_slice(names, at, at + 1999)) end
                run.finish()
            end
            return source
        end
        -- The longest time the main loop was away
        PI_GAP, PI_LAST = 0, vim.uv.hrtime()
        local timer = vim.uv.new_timer()
        timer:start(0, 1, function() local now = vim.uv.hrtime() PI_GAP = math.max(PI_GAP, (now - PI_LAST) / 1e6) PI_LAST = now end)
        PI_KEY = 0
        vim.api.nvim_create_autocmd("TextChangedI", { callback = function() PI_KEY = vim.uv.hrtime() end })
    ]])
    e:request("nvim_input", " ff")
    local start = vim.uv.hrtime()
    settled(e)
    t.note(("100,000 names read and shown in %d ms"):format((vim.uv.hrtime() - start) / 1e6))
    local longest = 0
    for _, key in ipairs({ "b", "u", "t", "4", "2" }) do
        local from = vim.uv.hrtime()
        e:request("nvim_input", key)
        e:lua("return 1")
        longest = math.max(longest, (vim.uv.hrtime() - from) / 1e6)
        vim.wait(8)
    end
    start = vim.uv.hrtime()
    e:wait_for(function()
        return e:lua("local s = require('pi.find').peek() return not s.engine:busy()")
    end)
    t.note(("complete %d ms after the last of five fast keys"):format((vim.uv.hrtime() - start) / 1e6))
    t.note(("a key is taken after at most %.1f ms"):format(longest))
    local step, gap = unpack(e:lua("return { require('pi.find').peek().engine.longest, PI_GAP }"))
    t.note(("longest step %.1f ms, longest block of the main loop %.1f ms (with drawing)"):format(step, gap))
    vim.wait(60)
    assert(rows(e)[1]:find("button%d*42"), "the best is a button with 42: " .. rows(e)[1])
    assert(longest < 40, "keys are taken at once")
    assert(gap < 60, "the main loop is never away for long")
end, { alone = true })

t.test("find: open files and the last one go first", function()
    local e, folder = nil, t.folder({ ["a.txt"] = "", ["b.txt"] = "", ["c/z.txt"] = "" })
    e = t.start({ cwd = folder })
    e:type(":e c/z.txt<CR>:e b.txt<CR>")
    e:type(" ff")
    settled(e)
    t.equal(rows(e)[3], "a.txt", "never opened, so after the two that were")
    e:type("<Esc> fr")
    settled(e)
    t.equal(rows(e)[1], "c/z.txt", "recent: the one before this one")
    e:type("<CR> fb")
    settled(e)
    t.equal(#rows(e), 2)
    e:type("<Esc>")
end)

t.test("find: files changed in git", function()
    local folder = t.folder({ ["a.txt"] = "a", ["b.txt"] = "b", ["old.txt"] = "o" })
    repository(folder)
    t.write(folder .. "/a.txt", "changed")
    t.write(folder .. "/new file.txt", "new")
    vim.fn.delete(folder .. "/old.txt")
    local e = t.start({ cwd = folder })
    e:type(" fc")
    settled(e)
    local shown = rows(e)
    table.sort(shown)
    assert(vim.tbl_contains(shown, "a.txt") and vim.tbl_contains(shown, "new file.txt") and not vim.tbl_contains(shown, "b.txt"), vim.inspect(shown))
    e:type("<Esc>")
    local plain = t.start({ cwd = t.folder({ a = "" }) })
    plain:type(" fc", 150)
    assert(plain:shows("This folder is not in git"), table.concat(plain:screen(), "\n"))
end)

t.test("find: outline", function()
    local folder = t.folder({
        ["a.lua"] = "local M = {}\nfunction M.first() end\nlocal function second()\n  return 1\nend\nreturn M\n",
        ["b.ts"] = "export class Shop {\n  open(): void {\n  }\n}\nexport function load() {}\nexport const save = () => {}\ninterface Options {}\n",
        ["c.py"] = "class A:\n    def go(self):\n        pass\n",
        ["d.md"] = "# One\n\n## Two\n\n```sh\n# not a heading\n```\n",
        ["e.go"] = "package a\n\nfunc Run() {}\ntype Box struct {}\n",
    })
    local e = t.start({ cwd = folder })
    local function outline(file, wanted)
        e:type(":e " .. file .. "<CR> fo")
        settled(e)
        local shown = table.concat(rows(e), "|")
        for _, each in ipairs(wanted) do
            assert(shown:find(each, 1, true), file .. " lists " .. each .. "\n" .. shown)
        end
        assert(not shown:find("not a heading"), shown)
        e:type("<Esc>")
    end
    outline("a.lua", { "first", "second" })
    outline("b.ts", { "Shop", "open", "load", "save", "Options" })
    outline("c.py", { "A", "go" })
    outline("d.md", { "One", "Two" })
    outline("e.go", { "Run", "Box" })
    e:type(" foseco<Esc>")
    e:type(":e a.lua<CR> foseco<CR>")
    t.equal(e:cursor()[1], 3)
end)

t.test("find: moving, splits, marks, quickfix, mouse", function()
    local files = {}
    for n = 1, 60 do
        files[("f%02d.txt"):format(n)] = "text " .. n
    end
    local folder = t.folder(files)
    local e = t.start({ cwd = folder, columns = 80, lines = 30 })
    local function open()
        e:type(" ff")
        settled(e)
    end
    open()
    t.equal(picked(e), "f01.txt")
    e:type("<C-n><Down><C-j>")
    t.equal(picked(e), "f04.txt")
    e:type("<C-p><Up><C-k><C-k>")
    t.equal(e:lua("return require('pi.find').peek().picked"), e:lua("return #require('pi.find').peek().ranked"), "up from the first goes round")
    e:type("<C-g>")
    t.equal(picked(e), "f01.txt")
    e:type("<PageDown>")
    assert(picked(e) > "f05.txt")
    e:type("<C-c>")
    t.equal(rows(e), "closed")
    for _, each in ipairs({ { "<C-v>", "row" }, { "<C-s>", "col" }, { "<C-h>", "col" } }) do
        open()
        e:type("07" .. each[1])
        t.equal(e:lua("return { vim.fn.winlayout()[1], vim.fn.expand('%:t') }"), { each[2], "f07.txt" })
        e:type(":only<CR>")
    end
    open()
    e:type("09<C-t>")
    t.equal(e:lua("return { vim.fn.tabpagenr('$'), vim.fn.expand('%:t') }"), { 2, "f09.txt" })
    e:type(":tabclose<CR>")
    open()
    e:type("3<C-n><C-x><C-x>")
    local both = e:lua("local s = require('pi.find').peek() return vim.tbl_map(function(n) return s.engine.raw[n] end, vim.tbl_keys(s.marked))")
    t.equal(#both, 2)
    e:type("<M-CR>")
    t.equal(e:lua("return { vim.fn.bufloaded((...)), vim.fn.bufloaded((select(2, ...))) }", both[1], both[2]), { 1, 1 }, "opens all marked")
    open()
    e:type("1<C-a><C-q>")
    assert(e:lua("return #vim.fn.getqflist()") >= 10)
    t.equal(e:lua("return vim.bo.filetype"), "qf")
    e:type("q")
    open()
    e:type("<Tab>", 100)
    assert(e:shows("text "), "Tab shows the preview when it is narrow")
    e:type("<Tab>")
    -- The mouse picks, and opens on the second click
    local row
    for nth, line in ipairs(e:screen()) do
        row = row or line:find("f12.txt", 1, true) and nth - 1
    end
    local function click()
        e:request("nvim_input_mouse", "left", "press", "", 0, row, 20)
        e:request("nvim_input_mouse", "left", "release", "", 0, row, 20)
        e:type("")
    end
    click()
    t.equal(picked(e), "f12.txt")
    click()
    t.equal(e:lua("return vim.fn.expand('%:t')"), "f12.txt")
    open()
    e:request("nvim_input_mouse", "wheel", "down", "", 0, row, 20)
    e:type("")
    assert(not e:shows("f01.txt") or e:lua("return require('pi.find').peek().top") > 0, "the wheel scrolls the list")
    e:type("<Esc>")
end)

t.test("find: the frame joins at every size, also while it changes", function()
    local files = { ["src/some/deep/folder/with/a/long/name/for/this/file.txt"] = "text", ["ünï.txt"] = "" }
    for n = 1, 40 do
        files[("dir%d/file%d.lua"):format(n % 5, n)] = "local a = " .. n
    end
    local e = t.start({ cwd = t.folder(files), columns = 100, lines = 30 })
    e:type(" ff")
    settled(e)
    for _, size in ipairs({ { 45, 20 }, { 60, 24 }, { 80, 24 }, { 130, 40 }, { 160, 50 }, { 200, 60 }, { 30, 10 }, { 100, 30 } }) do
        e:resize(size[1], size[2])
        vim.wait(60)
        local screen = e:screen()
        t.equal({ #screen, vim.fn.strdisplaywidth(screen[1]) }, { size[2], size[1] })
        local text = table.concat(screen, "\n")
        for _, corner in ipairs({ "╭", "╮", "╰", "╯" }) do
            assert(select(2, text:gsub(corner, "")) == 1, corner .. " once at " .. size[1] .. "x" .. size[2] .. "\n" .. text)
        end
        -- Left and right edge stand below each other
        local left, right
        for _, line in ipairs(screen) do
            local at = line:find("[│├╭╰]", 1)
            if line:find("╭", 1, true) then
                left = vim.fn.strdisplaywidth(line:sub(1, line:find("╭", 1, true) - 1))
                right = vim.fn.strdisplaywidth(line:sub(1, line:find("╮", 1, true) - 1))
            elseif left and not line:find("╯", 1, true) and at then
                local cells = vim.fn.split(line, "\\zs")
                assert(cells[left + 1] == "│" or cells[left + 1] == "├", line)
                assert(cells[right + 1] == "│" or cells[right + 1] == "┤", line .. "|" .. right)
            elseif line:find("╯", 1, true) then
                left = nil
            end
        end
    end
    e:type("<Esc>")
end)

t.test("find: the picked row keeps its place while more arrives", function()
    local e = t.start({})
    e:lua([[
        local sources = require("pi.find.sources")
        local real = sources.files
        sources.files = function()
            local source = real()
            source.read = function(run)
                run.add({ "m1.txt", "m2.txt", "m3.txt" })
                PI_MORE = function() run.add({ "a1.txt", "a2.txt" }) run.finish() end
            end
            return source
        end
    ]])
    e:type(" ff", 80)
    e:type("<Down>")
    t.equal(picked(e), "m2.txt")
    e:lua("PI_MORE()")
    settled(e)
    t.equal(rows(e)[1], "a1.txt")
    t.equal(picked(e), "m2.txt", "still the one that was picked")
    e:type("<Esc>")
end)

t.test("find: to the quickfix list goes every match, also right after typing", function()
    local files = {}
    for n = 1, 300 do
        files[("d%d/f%d.txt"):format(n % 20, n)] = "a needle\n"
    end
    local e = t.start({ cwd = t.folder(files) })
    e:type(" fg")
    e:type("needle<C-q>", 300)
    t.equal(e:lua("return #vim.fn.getqflist()"), 300)
end)

t.test("find: files of the same name can be told apart, and the code stands in one column", function()
    local e = t.start({ columns = 100, cwd = t.folder({
        ["src/api/index.ts"] = "needle one\n", ["src/web/index.ts"] = "x\n  needle two\n", ["index.ts"] = "needle three\n",
        ["packages/server/source/controllers/users/index.ts"] = "needle " .. ("long "):rep(60) .. "\n",
    }) })
    for _, columns in ipairs({ 45, 80, 100, 160 }) do
        e:resize(columns, 24)
        e:type(" fgneedle", 300)
        local starts, screen = {}, table.concat(e:screen(), "\n")
        for _, row in ipairs(e:screen()) do
            local before = row:match("^(.-)needle.*index%.ts:%d")
            if before then
                starts[#starts + 1] = vim.fn.strdisplaywidth(before)
            end
        end
        t.equal(starts, { starts[1], starts[1], starts[1], starts[1] }, "one column at " .. columns .. "\n" .. screen)
        for _, place in ipairs({ "/api/index.ts:1", "/web/index.ts:2", "/users/index.ts:1" }) do
            local short = place:sub(-15)
            assert(e:shows(short), columns .. " shows " .. short .. "\n" .. screen)
        end
        e:type("<Esc>")
    end
end)

t.test("find: keys that do the same are one row", function()
    local e = t.start({ columns = 80, lines = 40 })
    for _, keys in ipairs({ " fkbelow", "-g?" }) do
        e:request("nvim_input", keys)
        vim.wait(150)
        assert(e:shows("Ctrl+S, Ctrl+H"), table.concat(e:screen(), "\n"))
        e:request("nvim_input", "<Esc>")
        vim.wait(50)
    end
    e:request("nvim_input", " fkfolder of this")
    vim.wait(150)
    assert(e:shows("-, Space e r"))
end)

t.test("find: the help shows one frame and no cut text, narrow too", function()
    for _, size in ipairs({ { 45, 24 }, { 80, 26 }, { 45, 60 }, { 160, 40 } }) do
        local e = t.start({ columns = size[1], lines = size[2] })
        for _, keys in ipairs({ " ff<S-Tab>", "-g?" }) do
            e:request("nvim_input", keys)
            vim.wait(200)
            local rows = e:screen()
            local screen = table.concat(rows, "\n")
            assert(e:shows("q Close"), screen)
            local corners = select(2, screen:gsub("╭", ""))
            assert(corners == 1 or size[1] > 100, screen)
            for _, row in ipairs(rows) do
                assert(not row:find("%a…"), screen)
            end
            e:request("nvim_input", "q")
            vim.wait(50)
            e:type("<Esc>")
        end
    end
    local e = t.start({ columns = 45, lines = 24 })
    for _, key in ipairs(e:lua("return vim.tbl_map(function(key) return key.desc end, require('pi.keys').list)")) do
        assert(#key <= 24, key .. " is cut in a narrow list")
    end
end)

t.test("find: no file opens in the row for the query", function()
    local folder = t.folder({ ["a.txt"] = "a\n", ["b.txt"] = "b\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a.txt<CR>:e b.txt<CR> ff", 80)
    e:type("<C-o><C-^>", 80)
    t.equal(e:lua("return vim.bo.filetype"), "pi-find")
    t.equal(e:mode(), "i")
end)

-- A folder from somebody else brings its own .git/config, and that can name programs.
t.test("find: git starts no program that a repository names", function()
    local path = only("git", "touch")
    if not path then
        return "skipped: git is not on this machine"
    end
    local library = t.folder({ ["inside.txt"] = "one\n" })
    repository(library)
    local folder = t.folder({ ["a.txt"] = "needle\n", ["b.txt"] = "two\n", [".gitattributes"] = "*.txt filter=odd\n" })
    repository(folder)
    git(folder, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", library, "library")
    git(folder, "commit", "-q", "-m", "second")
    local marks = t.folder()
    local function names(where, key, word)
        local program = marks .. "/" .. word .. ".sh"
        t.write(program, "#!/bin/sh\ntouch '" .. marks .. "/" .. word .. "-ran'\nexec cat\n")
        vim.uv.fs_chmod(program, 493)
        git(where, "config", key, program)
    end
    names(folder, "core.fsmonitor", "monitor")
    names(folder, "filter.odd.clean", "clean")
    names(folder, "filter.other.process", "process")
    names(folder .. "/library", "core.fsmonitor", "library-monitor")
    names(folder .. "/library", "filter.within.clean", "library-clean")
    t.write(vim.trim(vim.system({ "git", "rev-parse", "--absolute-git-dir" }, { cwd = folder .. "/library" }):wait().stdout) .. "/info/attributes", "* filter=within\n")
    t.write(folder .. "/.gitattributes", "a.txt filter=odd\nb.txt filter=other\n")
    vim.fn.delete(marks .. "/monitor-ran")
    -- The same size, another time: git has to read them
    for _, name in ipairs({ "a.txt", "b.txt", "library/inside.txt" }) do
        assert(vim.uv.fs_utime(folder .. "/" .. name, 1000000000, 1000000000))
    end
    for _, name in ipairs(vim.fn.glob(marks .. "/*-ran", true, true)) do
        vim.fn.delete(name)
    end
    local e = t.start({ cwd = folder, path = path })
    for _, keys in ipairs({ " ff", " fgneedle", " fc" }) do
        e:type(keys)
        settled(e)
        assert(#rows(e) > 0, keys .. " finds something")
        e:type("<Esc><Esc>")
    end
    t.equal(vim.tbl_map(vim.fs.basename, vim.fn.glob(marks .. "/*-ran", true, true)), {})
    e:stop()
end)

t.test("find: git fetches nothing for a repository with parts missing", function()
    local path = only("git", "touch")
    if not path then
        return "skipped: git is not on this machine"
    end
    local folder = t.folder({ ["a.txt"] = "one\n" })
    repository(folder)
    local tree = vim.trim(vim.system({ "git", "rev-parse", "HEAD^{tree}" }, { cwd = folder }):wait().stdout)
    local mark = t.folder()
    t.write(mark .. "/fetch.sh", "#!/bin/sh\ntouch '" .. mark .. "/ran'\n")
    vim.uv.fs_chmod(mark .. "/fetch.sh", 493)
    for key, value in pairs({
        ["core.repositoryformatversion"] = "1", ["extensions.partialClone"] = "far", ["remote.far.url"] = mark,
        ["remote.far.promisor"] = "true", ["remote.far.uploadpack"] = mark .. "/fetch.sh",
    }) do
        git(folder, "config", key, value)
    end
    assert(vim.uv.fs_unlink(folder .. "/.git/objects/" .. tree:sub(1, 2) .. "/" .. tree:sub(3)))
    local e = t.start({ cwd = folder, path = path })
    e:type(" fc")
    settled(e)
    vim.wait(200)
    t.equal(t.exists(mark .. "/ran"), false)
    e:stop()
end)
