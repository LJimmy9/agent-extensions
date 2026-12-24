-- Running a command: its output, the quickfix list, stopping it, and what the agent reads.
local t = require("lib")

local RUN = "require('pi.compile')"

local function report(e, asked)
    return e:lua("return " .. RUN .. ".report(...)", asked or vim.empty_dict())
end

local function wait_end(e, state)
    e:wait_for(function()
        local now = report(e).state
        return now ~= "running" and now ~= "none"
    end, "the end of the run", 8000)
    if state then
        t.equal(report(e).state, state)
    end
end

local function compile(e, command, state)
    e:lua(RUN .. ".compile(...)", command)
    if state ~= false then
        wait_end(e, state)
    end
end

-- The places as "file:line:col type text"
local function places(e)
    return vim.tbl_map(function(place)
        return ("%s:%d:%d %s %s"):format(place.file, place.line, place.column, place.type, place.text)
    end, report(e).places)
end

-- Prints `text`, which names files in the folder, and ends like a compiler that found something.
local function says(e, folder, text, state)
    t.write(folder .. "/said.txt", (text:gsub("PWD", vim.uv.fs_realpath(folder))))
    compile(e, "cat said.txt; exit " .. (state == "ok" and 0 or 1), state or "failed")
end

local function output_window(e)
    return e:lua([[for nr = 1, vim.fn.winnr('$') do
        if vim.fn.getbufvar(vim.fn.winbufnr(nr), '&filetype') == 'pi-compile' then return vim.fn.win_getid(nr) end
    end return 0]])
end

local function output_lines(e)
    return e:lua([[for _, b in ipairs(vim.api.nvim_list_bufs()) do
        if vim.bo[b].filetype == 'pi-compile' then return vim.api.nvim_buf_get_lines(b, 0, -1, false) end
    end return {}]])
end

local function alive(pid)
    return vim.uv.kill(tonumber(pid), 0) == 0
end

local function gone(path, what)
    assert(vim.wait(5000, function() return not alive(t.read(path)) end, 20), what)
end

t.test("compile: the output, its end and the status line", function()
    local folder = t.folder({ ["a.c"] = "one\ntwo\nthree\nfour\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a.c<CR>")
    local win = e:request("nvim_get_current_win")
    e:type(":Compile printf 'par'; sleep 0.3; printf 'tial\\n'; echo wrong >&2; printf '10%%\\r100%%\\r\\n'; printf '\\033[31ma.c:3:2: error: bad\\033[0m\\n'; exit 3<CR>", 100)
    t.equal(e:request("nvim_get_current_win"), win, "the cursor stays")
    e:wait_for(function() return e:shows("par") end, "a line that is not whole")
    assert(e:shows("running"), "in the status line")
    wait_end(e, "failed")
    local lines = output_lines(e)
    assert(lines[1]:find("^printf 'par'; sleep"), lines[1])
    assert(lines[2]:find("^in .* started %d+:%d+:%d+$"), lines[2])
    t.equal(vim.list_slice(lines, 4, 8), { "partial", "wrong", "100%", "a.c:3:2: error: bad", "" })
    assert(lines[9]:find("^Failed, exit 3, 1 error, [%d.]+ s$"), lines[9])
    assert(e:shows("failed, 1 error"))
    t.equal(e:lua("return vim.fn.execute('messages')"):match("failed, exit"), nil, "no message over the output that says it")
    t.equal(places(e), { "a.c:3:2 E bad" })
    t.equal(report(e).exitCode, 3)
    e:type(":Compile true<CR>")
    wait_end(e, "ok")
    assert(output_lines(e)[5]:find("^Ok, "), table.concat(output_lines(e), "\n"))
    t.equal(places(e), {})
    t.equal(e:lua("return vim.api.nvim_buf_get_name(0)"), vim.uv.fs_realpath(folder) .. "/a.c")
end)

t.test("compile: what is typed after :Compile reaches the shell as it is", function()
    local e = t.start({ cwd = t.folder({ ["src/a.txt"] = "" }) })
    e:type(":e src/a.txt<CR>")
    e:type([[:Compile echo % '#' "$((1+1))" | tr 2 3 | cat; echo é<CR>]])
    wait_end(e, "ok")
    t.equal(vim.list_slice(output_lines(e), 4, 5), { "% # 3", "é" })
    t.equal(e:lua("return vim.fn.getcompletion('Compile ls sr', 'cmdline')"), { "src/" })
end)

t.test("compile: the places that each tool names", function()
    local folder = t.folder({
        ["a.c"] = "", ["with space.c"] = "", ["src/a.ts"] = "", ["src/b.ts"] = "", ["main.go"] = "", ["test_a.py"] = "",
        ["src/main.rs"] = "", ["x.js"] = "", ["node_modules/x/i.js"] = "", ["Makefile"] = "",
    })
    local e = t.start({ cwd = folder })
    local function names(what, text, wanted)
        says(e, folder, text)
        t.equal(places(e), wanted, what)
    end
    names("gcc, clang", "a.c: In function 'main':\na.c:3:5: error: bad\n    3 |  foo;\n      |  ^~~\na.c:4:1: warning: odd [-Wx]\n"
        .. "a.c:2:1: note: declared here\nwith space.c:3:1: fatal error: gone\n",
        { "a.c:3:5 E bad", "a.c:4:1 W odd [-Wx]", "a.c:2:1 I declared here", "with space.c:3:1 E gone" })
    t.equal({ report(e).errors, report(e).warnings }, { 2, 1 })
    names("tsc", "src/a.ts(3,5): error TS2322: Type 'x' is bad.\n  Its detail.\n", { "src/a.ts:3:5 E Type 'x' is bad." })
    names("tsc --pretty", "\27[96msrc/a.ts\27[0m:\27[93m3\27[0m:\27[93m5\27[0m - \27[91merror\27[0m\27[90m TS2322: \27[0mBad.\n\n\27[7m3\27[0m const x\n  ~~~\n\n"
        .. "Found 1 error in src/a.ts:3\n", { "src/a.ts:3:5 E Bad." })
    names("eslint", "\nPWD/src/a.ts\n  12:5  error    Oops now  no-x\n  13:5  warning  Meh       no-y\n\nPWD/src/b.ts\n  1:1  error  Bad  no-z\n\n"
        .. "✖ 3 problems (2 errors, 1 warning)\n",
        { "src/a.ts:12:5 E Oops now  no-x", "src/a.ts:13:5 W Meh       no-y", "src/b.ts:1:1 E Bad  no-z" })
    names("eslint -f unix", "PWD/src/a.ts:1:5: 'x' is bad. [Error/no-x]\nPWD/src/a.ts:1:6: Hm. [Warning/no-x]\n\n2 problems\n",
        { "src/a.ts:1:5 E 'x' is bad. [Error/no-x]", "src/a.ts:1:6 W Hm. [Warning/no-x]" })
    t.equal({ report(e).errors, report(e).warnings }, { 1, 1 })
    names("node", "node:internal/modules/run_main:107\n    triggerUncaughtException(\n    ^\n\nAssertionError: 1 is not 2\n    at new X (node:assert:1:2)\n"
        .. "    at foo (file://PWD/x.js:3:9)\n    at PWD/x.js:5:1\n    at y (PWD/node_modules/x/i.js:3:4)\n",
        { "x.js:3:9 E AssertionError: 1 is not 2", "x.js:5:1 I " })
    t.equal(report(e).errors, 1, "one error, however many calls led to it")
    names("cargo", "   Compiling x v0.1.0 (/x)\nerror[E0308]: mismatched types\n --> src/main.rs:4:18\n  |\n4 |   let x: i32 = \"\";\n  |      ^^^\n\n"
        .. "warning: unused variable: `y`\n  --> src/main.rs:5:9\n   |\n   = note: x\n\nwarning: `x` generated 1 warning\n"
        .. "error: could not compile `x` due to 1 previous error\n",
        { "src/main.rs:4:18 E mismatched types", "src/main.rs:5:9 W unused variable: `y`" })
    names("a rust test", "thread 'main' panicked at src/main.rs:2:5:\nindex out of bounds\nnote: run with\n", { "src/main.rs:2:5 E index out of bounds" })
    names("go", "# x/m\n./main.go:5:2: undefined: x\nvet: ./main.go:6:2: odd\n--- FAIL: TestA (0.00s)\n    main.go:10: got 1\n",
        { "main.go:5:2 E undefined: x", "main.go:6:2 E odd", "main.go:10:0 E got 1" })
    names("pytest", "    def test_a():\n>       assert 1 == 2\nE       assert 1 == 2\n\ntest_a.py:5: AssertionError\n=== short ===\nFAILED test_a.py::test_a - assert 1 == 2\n",
        { "test_a.py:5:0 E AssertionError" })
    names("python", 'Traceback (most recent call last):\n  File "PWD/test_a.py", line 3, in <module>\n    f()\n    ~^^\n'
        .. '  File "<frozen x>", line 9, in g\n  File "test_a.py", line 1, in f\n    raise ValueError("x")\nValueError: x\n',
        { "test_a.py:3:0 I ", "test_a.py:1:0 E ValueError: x" })
    t.equal(report(e).errors, 1)
    names("biome", "src/a.ts:3:5 lint/style/useConst  FIXABLE  ━━━━━━━━━━\n\n  × This let is never assigned.\n\n  > 3 │ let x\n", { "src/a.ts:3:5 E This let is never assigned." })
    names("vitest", " FAIL  src/a.ts > x\nAssertionError: expected 1\n ❯ src/a.ts:5:17\n ❯ foo src/b.ts:6:17\n",
        { "src/a.ts:5:17 E AssertionError: expected 1", "src/b.ts:6:17 I foo" })
    names("no places", "12:30:45 started\n2024-01-02T12:30:45.123Z x\nhttp://localhost:3000\nLocal: http://localhost:3000/a:1:2: b\n[12:30:45] error x\n"
        .. "127.0.0.1:8080: ok\nsrc\nerror: nothing here\nnpm error code 1\n  12:5  error  no file  above\nmake: *** [Makefile:3: all] Error 1\ngone.c:1:2: error: x\n", {})
end)

t.test("compile: names are found from where the command runs", function()
    local folder = t.folder({ ["sub/z.c"] = "", ["build/y.c"] = "", ["z.c"] = "", ["elsewhere/"] = "" })
    local e = t.start({ cwd = folder })
    says(e, folder, "make[1]: Entering directory 'PWD/sub'\nz.c:3:1: error: in sub\nmake[1]: Leaving directory 'PWD/sub'\nz.c:4:1: error: above\n"
        .. "ninja: Entering directory `build'\ny.c:5:1: error: in build\n")
    t.equal(places(e), { "sub/z.c:3:1 E in sub", "z.c:4:1 E above", "build/y.c:5:1 E in build" })
    compile(e, "cd sub && echo 'z.c:7:1: error: there'; exit 1", "failed")
    t.equal(places(e), { "sub/z.c:7:1 E there" })
    -- Again from elsewhere: the folder of the run, not the one of now
    e:type(":cd elsewhere<CR> rr")
    wait_end(e, "failed")
    t.equal(places(e), { "sub/z.c:7:1 E there" })
    e:type(":cnext<CR>:cc 1<CR>")
    t.equal(e:name(), vim.uv.fs_realpath(folder) .. "/sub/z.c")
end)

t.test("compile: a format of the user's goes first", function()
    local folder = t.folder({ ["a.c"] = "", ["b.c"] = "" })
    local e = t.start({ cwd = folder })
    e:type(":e a.c<CR>")
    e:lua("vim.bo.errorformat = 'ODD %f @ %l %m,%-G%.%#'")
    says(e, folder, "ODD a.c @ 5 oh\nb.c:3:1: error: usual\n")
    t.equal(places(e), { "a.c:5:0 E oh", "b.c:3:1 E usual" })
end)

t.test("compile: one list for all runs, beside the user's own", function()
    local folder = t.folder({ ["a.c"] = ("x\n"):rep(9) })
    local e = t.start({ cwd = folder })
    e:type(":e a.c<CR>")
    e:lua("vim.fn.setqflist({}, ' ', { title = 'mine', items = { { filename = 'a.c', lnum = 1 } } })")
    for _ = 1, 3 do
        says(e, folder, "a.c:3:1: error: one\na.c:5:1: error: two\na.c:7:1: error: three\n")
    end
    t.equal(e:lua("return { vim.fn.getqflist({ nr = '$' }).nr, vim.fn.getqflist({ title = 0 }).title }"), { 2, "cat said.txt; exit 1" })
    e:type(":cc 1<CR>]q")
    t.equal(e:cursor()[1], 5)
    e:type("[q")
    t.equal(e:cursor()[1], 3)
    e:type(":colder<CR>")
    t.equal(e:lua("return vim.fn.getqflist({ title = 0 }).title"), "mine")
    e:type(" rr")
    wait_end(e)
    t.equal(e:lua("return vim.fn.getqflist({ nr = 0 }).nr"), 2, "the run's list is the current one again")
    -- While it comes in, the place in the list and the cursor stay
    compile(e, "echo a.c:3:1: a; echo a.c:4:1: b; sleep 0.4; echo a.c:5:1: c", false)
    e:wait_for(function() return #places(e) == 2 end, "two places")
    e:type(":cc 2<CR>")
    wait_end(e, "ok")
    t.equal({ #places(e), e:lua("return vim.fn.getqflist({ idx = 0 }).idx"), e:cursor()[1] }, { 3, 2, 4 })
end)

t.test("compile: the first ]q after a run goes to its first place, from any window", function()
    local folder = t.folder({ ["a.c"] = ("x\n"):rep(9) })
    local e = t.start({ cwd = folder })
    e:type(":e a.c<CR>")
    local file = e:request("nvim_get_current_win")
    local function at()
        return { e:request("nvim_get_current_win"), e:cursor()[1] }
    end
    local three = "a.c:3:1: error: one\na.c:5:1: error: two\na.c:7:1: error: three\n"
    says(e, folder, three)
    e:type("]q")
    t.equal(at(), { file, 3 })
    e:type("]q")
    t.equal(at(), { file, 5 })
    e:type("[qG]q")
    t.equal(at(), { file, 5 }, "the first was seen")
    says(e, folder, three)
    e:type("<C-w>j]q")
    t.equal(at(), { file, 3 })
    e:type("<C-w>j]q")
    t.equal(at(), { file, 5 })
    says(e, folder, three)
    e:type("2]q")
    t.equal(at(), { file, 5 })
    e:type("9]q]q")
    assert(e:shows("No more items"))
    -- In another list it is Neovim's own
    e:lua("vim.fn.setqflist({}, ' ', { items = { { filename = 'a.c', lnum = 1 }, { filename = 'a.c', lnum = 2 } } })")
    e:type("]q")
    t.equal(at(), { file, 2 })
end)

t.test("compile: the keys in the output", function()
    local folder = t.folder({ ["a.c"] = ("x\n"):rep(9), ["b.c"] = ("x\n"):rep(9) })
    local e = t.start({ cwd = folder })
    e:type(":e a.c<CR>")
    local file = e:request("nvim_get_current_win")
    says(e, folder, "hello\na.c:3:1: error: one\nmore\nb.c:5:1: error: two\nbye\n")
    local out = output_window(e)
    assert(out ~= 0, "shown")
    e:type("<C-w>jgg]]")
    t.equal(e:request("nvim_get_current_line"), "a.c:3:1: error: one")
    e:type("]]")
    t.equal(e:request("nvim_get_current_line"), "b.c:5:1: error: two")
    e:type("]]")
    t.equal(e:request("nvim_get_current_line"), "b.c:5:1: error: two", "the last")
    e:type("[[[[")
    t.equal(e:request("nvim_get_current_line"), "a.c:3:1: error: one")
    e:type("j<CR>")
    assert(e:shows("names no place"))
    e:type("j<CR>")
    t.equal({ e:request("nvim_get_current_win"), e:name(), e:cursor()[1] }, { file, vim.uv.fs_realpath(folder) .. "/b.c", 5 })
    t.equal(e:lua("return vim.fn.getqflist({ idx = 0 }).idx"), 2, "]q goes on from there")
    -- Another list has the keyboard before, and no window with a file is left
    e:type(":copen<CR><C-w>j")
    e:lua("vim.api.nvim_set_current_win(...)", out)
    e:type("gg]]<CR>")
    t.equal(e:request("nvim_get_current_win"), file)
    e:type(":cclose<CR>")
    e:lua("local out = ... vim.api.nvim_set_current_win(out) vim.cmd.only()", out)
    e:type("gg]]<CR>")
    t.equal({ e:cursor()[1], e:lua("return vim.fn.winnr('$')") }, { 3, 2 }, "a new window above")
    e:lua("vim.api.nvim_set_current_win(...)", out)
    e:type("g?")
    assert(e:shows("Run the command again"))
    e:type("q")
    -- q puts it away until the next :Compile, over a recompile too
    e:type("q rr")
    wait_end(e)
    t.equal(output_window(e), 0)
    assert(e:shows("failed, exit 1, 2 errors"), "said all the same")
    e:type(" ro")
    assert(output_window(e) ~= 0)
    e:type(" ro")
    t.equal(output_window(e), 0)
    compile(e, "true", "ok")
    assert(output_window(e) ~= 0)
    -- An output in another tab page is not in sight
    compile(e, "sleep 0.5; exit 7", false)
    e:type(":tabnew<CR>")
    wait_end(e, "failed")
    assert(e:shows("failed, exit 7"), "said in the other tab page")
end)

t.test("compile: the end is followed, unless the user reads further up", function()
    local folder = t.folder()
    local e = t.start({ cwd = folder })
    compile(e, "seq 60; sleep 0.5; seq 61 90; sleep 0.5; seq 91 99", false)
    e:wait_for(function() return e:shows("\n60 ") end, "the 60th")
    e:wait_for(function() return e:shows("\n90 ") end, "the 90th")
    e:lua("vim.api.nvim_win_set_cursor(..., { 10, 0 })", output_window(e))
    wait_end(e, "ok")
    t.equal(e:lua("return vim.api.nvim_win_get_cursor(...)[1]", output_window(e)), 10)
end)

t.test("compile: the last command, over a restart too", function()
    local folder, home = t.folder(), t.folder()
    local e = t.start({ cwd = folder, home = home })
    e:type(" rr")
    t.equal(e:lua("return { vim.fn.mode(), vim.fn.getcmdline() }"), { "c", "Compile " }, "none yet: asks")
    e:type("echo <C-v><Tab>one >> log<CR>")
    wait_end(e, "ok")
    e:stop()
    e = t.start({ cwd = folder, home = home })
    vim.wait(200)
    t.equal(t.read(folder .. "/log"), "one\n", "nothing runs by itself")
    e:type(":Compile<CR>")
    t.equal(e:lua("return vim.fn.getcmdline()"), "Compile echo \tone >> log", "there to be changed")
    e:type("<Esc>")
    e:type(":Recompile<CR>")
    wait_end(e, "ok")
    t.equal(t.read(folder .. "/log"), "one\none\n")
    local other = t.start({ cwd = t.folder(), home = home })
    other:type(" rc")
    t.equal(other:lua("return vim.fn.getcmdline()"), "Compile ", "each folder its own")
    other:type("<Esc>")
    local kept = vim.fn.glob(home .. "/state/compile/*", false, true)
    t.equal({ #kept, vim.uv.fs_stat(kept[1]).mode % 512, vim.uv.fs_stat(vim.fs.dirname(kept[1])).mode % 512 }, { 1, 384, 448 })
end)

t.test("compile: it runs in the current folder, and again where it ran", function()
    local folder, home = t.folder({ ["f.c"] = "x\n", ["one/f.c"] = "x\n", ["two/f.c"] = "x\n", ["three/f.c"] = "x\n" }), t.folder()
    local real = vim.uv.fs_realpath(folder)
    local e = t.start({ cwd = folder, home = home })
    local function runs_in(name, keys)
        e:type(keys)
        wait_end(e, "failed")
        t.equal(report(e).folder, name == "" and real or real .. "/" .. name, keys)
        t.equal(places(e), { "f.c:1:1 E here" })
        t.equal(e:lua("return vim.api.nvim_buf_get_name(vim.fn.getqflist()[1].bufnr)"), report(e).folder .. "/f.c")
        assert(output_lines(e)[2]:find("in " .. vim.fn.fnamemodify(report(e).folder, ":~") .. ", started", 1, true), output_lines(e)[2])
    end
    local command = "pwd; echo 'f.c:1:1: error: here'; false"
    local run = ":Compile " .. command .. "<CR>"
    e:type(":e f.c<CR>")
    local first = e:request("nvim_get_current_win")
    runs_in("", run)
    runs_in("one", ":cd one<CR>" .. run)
    e:type(":cd ../two<CR>")
    runs_in("one", " rr")
    -- From the output, which kept the folder it was opened with, or its own
    e:type("<C-w>j:lcd " .. real .. "/three<CR>")
    runs_in("one", "r")
    runs_in("two", run)
    t.equal(e:lua("return vim.bo.filetype"), "pi-compile")
    e:type(":copen<CR>:lcd " .. real .. "/three<CR>")
    runs_in("two", run)
    e:type(":cclose<CR>")
    -- A window's own, a tab page's own
    e:lua("vim.api.nvim_set_current_win(...)", first)
    runs_in("one", ":lcd " .. real .. "/one<CR>" .. run)
    e:type("<C-w>j")
    runs_in("one", run)
    e:type(":tabnew " .. real .. "/f.c<CR>")
    runs_in("three", ":tcd " .. real .. "/three<CR>" .. run)
    e:type("<C-w>j")
    runs_in("three", run)
    e:type(":tabfirst<CR>")
    e:lua("vim.api.nvim_set_current_win(...)", first)
    runs_in("three", " rr")
    runs_in("one", run)
    -- The question offers the folder's own last command, else the last there was
    runs_in("two", ":cd ../two<CR>:Compile " .. command .. " # two<CR>")
    for name, wanted in pairs({ one = command, two = command .. " # two", [""] = command, ["new"] = command .. " # two" }) do
        vim.fn.mkdir(folder .. "/new", "p")
        e:type(":cd " .. real .. "/" .. name .. "<CR> rc")
        t.equal(e:lua("return vim.fn.getcmdline()"), "Compile " .. wanted, name)
        e:type("<Esc>")
    end
    e:stop()
    e = t.start({ cwd = folder, home = home })
    e:type(":cd two<CR> rc")
    t.equal(e:lua("return vim.fn.getcmdline()"), "Compile " .. command .. " # two", "after a restart")
    e:type("<Esc>")
    runs_in("two", " rr")
end)

t.test("compile: from the file viewer it runs in the folder set there", function()
    local folder = t.folder({ ["a.txt"] = "a\n", ["sub/b.txt"] = "b\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a.txt<CR>:vsplit sub/b.txt<CR>-", 100)
    t.equal(e:lua("return vim.bo.filetype"), "pi-files")
    e:type("g~")
    compile(e, "ls", "ok")
    t.equal(report(e).output, "b.txt")
end)

t.test("compile: in a subfolder the whole project is saved, or nothing runs", function()
    local folder = t.folder({ ["lib/l.txt"] = "l\n", ["app/a.txt"] = "a\n" })
    local other = t.folder({ ["o.txt"] = "o\n" })
    local e = t.start({ cwd = folder })
    e:type(":e lib/l.txt<CR>ix<Esc>:e app/a.txt<CR>ix<Esc>:cd app<CR>")
    compile(e, "cat a.txt ../lib/l.txt", "ok")
    t.equal(report(e).output, "xa\nxl")
    -- A folder elsewhere: its files, and still the project's
    e:type(":e " .. other .. "/o.txt<CR>ix<Esc>:b l.txt<CR>ix<Esc>:cd " .. other .. "<CR>")
    compile(e, "cat o.txt", "ok")
    t.equal({ report(e).output, t.read(folder .. "/lib/l.txt") }, { "xo", "xxl\n" })
    -- One that can't be saved keeps all of them, and the command, back
    e:type(":cd " .. folder .. "/app<CR>:b a.txt<CR>ix<Esc>:b l.txt<CR>ix<Esc>")
    t.write(folder .. "/lib/l.txt", "the agent's\n")
    e:type(":Compile touch ran<CR>", 100)
    assert(e:shows("Not run.") and e:shows("changed on disk"), table.concat(e:screen(), "\n"))
    t.equal({ t.read(folder .. "/app/a.txt"), t.read(folder .. "/lib/l.txt"), t.exists(folder .. "/app/ran") }, { "xa\n", "the agent's\n", false })
end)

t.test("compile: files are saved first, or nothing runs", function()
    local folder, elsewhere = t.folder({ ["a.txt"] = "a\n", ["b.txt"] = "b\n", ["c.txt"] = "c\n" }), t.folder({ ["o.txt"] = "o\n" })
    local e = t.start({ cwd = folder })
    e:type(":e " .. elsewhere .. "/o.txt<CR>ix<Esc>:e b.txt<CR>ix<Esc>:e a.txt<CR>ix<Esc>")
    compile(e, "cat a.txt b.txt", "ok")
    t.equal(vim.list_slice(output_lines(e), 4, 5), { "xa", "xb" })
    t.equal(t.read(elsewhere .. "/o.txt"), "o\n", "only those of the folder")
    -- One changed on disk: neither that one nor another is written, and nothing runs
    e:type("ix<Esc>:e b.txt<CR>ix<Esc>")
    t.write(folder .. "/b.txt", "the agent's\n")
    e:type(":Compile touch ran<CR>", 100)
    assert(e:shows("Not run. b.txt changed on disk"), table.concat(e:screen(), "\n"))
    t.equal({ t.read(folder .. "/a.txt"), t.read(folder .. "/b.txt"), t.exists(folder .. "/ran") }, { "xa\n", "the agent's\n", false })
    t.equal(report(e).command, "cat a.txt b.txt")
    -- The user answers, and it goes
    e:type(" dr rr")
    wait_end(e, "ok")
    t.equal(t.read(folder .. "/a.txt"), "xxa\n")
    -- Deleted, or read-only
    e:type("ix<Esc>")
    os.remove(folder .. "/b.txt")
    e:type(" rr", 100)
    assert(e:shows("b.txt was deleted on disk"))
    t.equal(t.exists(folder .. "/b.txt"), false)
    e:type(":w<CR>:e c.txt<CR>:set readonly<CR>ix<Esc> rr", 100)
    assert(e:shows("c.txt is read-only"), table.concat(e:screen(), "\n"))
    t.equal(t.read(folder .. "/c.txt"), "c\n")
end)

t.test("compile: stopping ends the children too, also those that do not listen", function()
    local folder = t.folder()
    local e = t.start({ cwd = folder })
    compile(e, "sleep 100 & echo $! > child; echo $$ > own; wait", false)
    e:wait_for(function() return t.read(folder .. "/own") end, "the start")
    e:type(":CompileStop<CR>")
    wait_end(e, "stopped")
    gone(folder .. "/child", "the child ended")
    assert(e:shows("stopped"))
    t.write(folder .. "/deaf.sh", "trap '' TERM\necho $$ > deaf\nwhile :; do sleep 0.1; done\n")
    compile(e, "sh deaf.sh & wait", false)
    e:wait_for(function() return t.read(folder .. "/deaf") end, "the start")
    e:type(" rs")
    wait_end(e, "stopped")
    gone(folder .. "/deaf", "killed after a while")
    -- What is left in the background goes with the command
    compile(e, "sleep 100 & echo $! > left", "ok")
    gone(folder .. "/left", "the one left behind")
end)

t.test("compile: a new run while one runs", function()
    local folder = t.folder({ ["a.c"] = "", ["b.c"] = "" })
    local e = t.start({ cwd = folder })
    local first = "while :; do echo a.c:1:1: error: old; sleep 0.01; done"
    compile(e, first, false)
    e:wait_for(function() return #places(e) > 2 end, "output")
    e:request("nvim_input", ":Compile echo b.c:1:1: error: new; exit 1<CR>")
    vim.wait(200)
    assert(e:blocked(), "asks")
    e:request("nvim_input", "n")
    vim.wait(100)
    t.equal({ report(e).command, report(e).state }, { first, "running" })
    e:request("nvim_input", ":Compile echo b.c:1:1: error: new; exit 1<CR>")
    vim.wait(200)
    e:request("nvim_input", "s")
    e:wait_for(function() return report(e).command:find("new") end, "the new one")
    wait_end(e, "failed")
    vim.wait(200)
    t.equal(places(e), { "b.c:1:1 E new" })
    t.equal(output_lines(e)[4], "b.c:1:1: error: new")
    -- Again and again, faster than it ends: one at a time, the last one stays
    compile(e, "echo $$ >> starts; echo begin; exec sleep 100", false)
    for _ = 1, 5 do
        e:type(" rr", 20)
    end
    e:wait_for(function() return report(e).state == "running" and report(e).output == "begin" end, "the last one")
    vim.wait(300)
    local pids, living = vim.split(vim.trim(t.read(folder .. "/starts")), "\n"), 0
    for _, pid in ipairs(pids) do
        living = living + (alive(pid) and 1 or 0)
    end
    t.equal(living, 1)
end)

t.test("compile: a flood", function()
    local e = t.start({ cwd = t.folder({ ["a.c"] = "" }) })
    local started = vim.uv.hrtime()
    compile(e, "seq 200000; echo a.c:1:1: error: last; exit 1", false)
    local slowest = 0
    e:wait_for(function()
        local asked = vim.uv.hrtime()
        local state = report(e).state
        slowest = math.max(slowest, (vim.uv.hrtime() - asked) / 1e6)
        return state ~= "running"
    end, "the end", 20000)
    t.note(("200,000 lines in %.1f s, Neovim answered within %d ms"):format((vim.uv.hrtime() - started) / 1e9, slowest))
    local now = report(e)
    t.equal(now.linesTotal, 200001)
    assert(#output_lines(e) < 11100, "only the last lines are kept")
    assert(output_lines(e)[3]:find("^… %d+ earlier lines are not kept$"), output_lines(e)[3])
    e:lua("vim.api.nvim_set_current_win(...)", output_window(e))
    e:type("gg]]")
    t.equal(e:request("nvim_get_current_line"), "a.c:1:1: error: last", "places are still where they belong")
    e:type("gg")
    -- One line without an end, and one that never ends by itself
    compile(e, "head -c 3000000 /dev/zero | tr '\\0' x; echo; echo after", "ok")
    t.equal({ #output_lines(e)[4], output_lines(e)[5] }, { 2003, "after" })
    compile(e, "yes", false)
    vim.wait(1000)
    e:type(" rs")
    wait_end(e, "stopped")
    assert(e:lua("return collectgarbage('count')") < 200000)
end)

t.test("compile: quitting leaves nothing behind", function()
    for _, way in ipairs({ ":q<CR>", "kill" }) do
        local folder = t.folder({ ["a.txt"] = "a\n" })
        local e = t.start({ cwd = folder })
        e:type(":e a.txt<CR>")
        compile(e, "sleep 100 & echo $! > child; wait", false)
        e:wait_for(function() return t.read(folder .. "/child") end, "the start")
        if way == "kill" then
            vim.uv.kill(e.pid, "sigkill")
        else
            -- Unsaved text keeps Neovim, and the output, where they are
            e:type("ix<Esc>:q<CR>", 60)
            assert(e.code == nil and output_window(e) ~= 0)
            e:type("u")
            e:request("nvim_input", way)
        end
        assert(e:ended(), way .. " ends Neovim, with the output shown")
        gone(folder .. "/child", way)
    end
end)

t.test("compile: closing the output in the middle", function()
    local e = t.start({ cwd = t.folder() })
    compile(e, "echo one; sleep 0.4; echo two", false)
    e:wait_for(function() return report(e).output == "one" end, "one")
    e:lua("for _, b in ipairs(vim.api.nvim_list_bufs()) do if vim.bo[b].filetype == 'pi-compile' then vim.cmd.bwipeout(b) end end")
    wait_end(e, "ok")
    t.equal({ report(e).output, report(e).from, report(e).linesTotal }, { "two", 2, 2 })
    e:type(" ro")
    assert(e:shows("1 earlier lines are not kept"), table.concat(e:screen(), "\n"))
end)

t.test("compile: the report for the agent, which changes nothing", function()
    local folder = t.folder({ ["a.c"] = ("x\n"):rep(9) })
    local e = t.start({ cwd = folder })
    t.equal(report(e), { state = "none" })
    e:type(":e a.c<CR>")
    compile(e, "seq 500; echo a.c:3:1: error: bad; exit 2", "failed")
    e:type("3G")
    local LOOK = [[return { vim.fn.getwininfo(), vim.fn.getpos('.'), vim.fn.getqflist({ all = 0 }), vim.fn.mode(),
        #vim.api.nvim_list_bufs(), vim.fn.getreg('"'), vim.fn.execute('messages') }]]
    local before = e:lua(LOOK)
    local now = report(e)
    t.equal({ now.state, now.exitCode, now.errors, now.folder, now.from, now.to, now.linesTotal, now.firstKept, now.placesTotal },
        { "failed", 2, 1, vim.uv.fs_realpath(folder), 302, 501, 501, 1, 1 })
    t.equal(#vim.split(now.output, "\n"), 200)
    local early = report(e, { from = 10, lines = 3 })
    t.equal({ early.output, early.from, early.to }, { "10\n11\n12", 10, 12 })
    t.equal(report(e, { from = 9999 }).output, "")
    t.equal(e:lua(LOOK), before)
    compile(e, "seq -f '%0500g' 1000", "ok")
    now = report(e, { lines = 1000 })
    assert(#now.output <= 48 * 1024 and now.to == 1000 and now.from > 900, "at most 48 KB, of the end")
    now = report(e, { from = 1, lines = 1000 })
    assert(now.from == 1 and now.to < 100 and vim.startswith(now.output, "0"), "of the beginning")
end)
