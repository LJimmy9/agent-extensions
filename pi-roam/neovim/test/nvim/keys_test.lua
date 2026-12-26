-- Every key, by typing it, and that the list of keys is complete.
local t = require("lib")

local tried = {}

-- Text and cursor in, keys, then what must hold.
local function with(e, lines, cursor)
    e:type("<Esc>")
    e:lua("vim.cmd('silent! only | enew!') vim.bo.filetype = '' vim.api.nvim_buf_set_lines(0, 0, -1, false, ...)", lines)
    e:request("nvim_win_set_cursor", 0, cursor or { 1, 0 })
end

local function try(e, key, typed)
    tried[key] = true
    e:type(typed or (key:gsub("<leader>", "<Space>")))
end

local function cursors(e)
    return e:lua("return #vim.api.nvim_buf_get_extmarks(0, vim.api.nvim_create_namespace('nvim.multicursor'), 0, -1, {})")
end

local function many(count, text)
    local lines = {}
    for n = 1, count do
        lines[n] = (text or "line") .. " " .. n
    end
    return lines
end

t.test("keys: every one does what it says", function()
    local folder = t.folder({ ["a.lua"] = "local one = 1\nprint(one)\n", ["src/b.txt"] = "b\n" })
    local e = t.start({ cwd = folder, columns = 90, lines = 30 })
    with(e, { "   hello world  " }, { 1, 8 })
    try(e, "H")
    t.equal(e:cursor(), { 1, 3 })
    try(e, "L")
    t.equal(e:cursor(), { 1, 13 })

    with(e, { ("word "):rep(60), "second" })
    try(e, "j")
    t.equal(e:cursor()[1], 1, "j goes a screen line down")
    try(e, "k")
    t.equal(e:cursor(), { 1, 0 })
    e:type("1j")
    t.equal(e:cursor()[1], 2, "with a count by real lines")

    with(e, many(200))
    try(e, "<C-d>")
    local line, middle = e:cursor()[1], e:lua("return vim.fn.winline() / vim.fn.winheight(0)")
    assert(line > 10 and middle > 0.35 and middle < 0.65, "half a page, centred")
    e:type("<C-d>")
    try(e, "<C-u>")
    t.equal(e:cursor()[1], line)

    with(e, { "foo bar", "bar foo", "foo" })
    try(e, "M")
    t.equal(e:cursor(), { 2, 4 }, "the next foo")
    with(e, { "a-b x", "y a-b" })
    e:type("vll")
    try(e, "M")
    t.equal(e:cursor()[1], 2, "the next place of the selection")

    with(e, { "f(a, (b))" }, { 1, 1 })
    try(e, "m")
    t.equal(e:cursor(), { 1, 8 })

    with(e, { "one", "two" })
    e:type("yiwjviw")
    try(e, "p")
    t.equal(e:lines(), { "one", "one" })
    t.equal(e:lua("return vim.fn.getreg('+')"), "one", "the clipboard keeps what was copied")

    with(e, { "aa aa", "aa" })
    try(e, "gL")
    e:type("ciwxx<Esc>")
    t.equal(e:lines(), { "xx xx", "xx" }, "a cursor on every match")
    e:type("<C-l>")
    with(e, { "aa", "bb", "cc" })
    e:type("Vj")
    try(e, "gl")
    e:type("Ix<Esc>")
    t.equal(e:lines(), { "xaa", "xbb", "cc" }, "a cursor on every selected line")
    e:type("<C-l>")

    with(e, { "aa", "aa" })
    try(e, "gl")
    t.equal({ cursors(e), e:cursor() }, { 1, { 2, 0 } }, "a cursor here, on to the next match")
    try(e, "<Esc>")
    t.equal(cursors(e), 0)

    for _, pair in ipairs({ { "(", ")" }, { "[", "]" }, { "{", "}" }, { '"', '"' }, { "'", "'" }, { "`", "`" }, { "“", "”" }, { "‘", "’" } }) do
        with(e, { "" })
        e:type("i")
        try(e, pair[1])
        t.equal(e:lines(), { pair[1] .. pair[2] })
        try(e, pair[2])
        t.equal({ e:lines(), e:cursor()[2] }, { { pair[1] .. pair[2] }, #pair[1] + #pair[2] })
    end
    with(e, { "" })
    e:type("i(")
    try(e, "<CR>")
    t.equal(e:lines(), { "(", "    ", ")" })
    with(e, { "" })
    e:type("i(")
    try(e, "<BS>")
    t.equal(e:lines(), { "" })
    e:type("<Esc>")

    for _, key in ipairs({ "-", "<leader>er" }) do
        with(e, { "" })
        e:type(":e src/b.txt<CR>")
        try(e, key)
        t.equal(e:lua("return vim.bo.filetype"), "pi-files")
        t.equal(e:request("nvim_get_current_line"), "b.txt")
    end
    e:type(":e src/b.txt<CR>x")
    try(e, "<leader>ss")
    t.equal(t.read(folder .. "/src/b.txt"), "\n")
    e:type(":split<CR>")
    try(e, "<leader>qq")
    t.equal(e:lua("return vim.fn.winnr('$')"), 1)

    for key, words in pairs({
        ["<leader>ff"] = "Find files", ["<leader>fb"] = "Find open files", ["<leader>fo"] = "utline", ["<leader>fg"] = "Search in files",
        ["<leader>fr"] = "Recent files", ["<leader>fc"] = "changed in git", ["<leader>fk"] = "keys",
    }) do
        try(e, key)
        assert(e:shows(words), key .. " shows " .. words .. "\n" .. table.concat(e:screen(), "\n"))
        e:type("<Esc>")
    end

    with(e, { "x" })
    try(e, "<leader>rs")
    assert(e:shows("No command is running"))
    try(e, "<leader>rc", " rcecho ran >> ran.txt<CR>")
    e:wait_for(function() return e:shows("Ok, ") end, "the run")
    try(e, "<leader>rr")
    e:wait_for(function() return t.read(folder .. "/ran.txt") == "ran\nran\n" end, "the second run")
    e:lua("vim.fn.setqflist({ { bufnr = 1, lnum = 1 }, { bufnr = 1, lnum = 1, col = 2 } })")
    try(e, "]q")
    t.equal(e:lua("return vim.fn.getqflist({ idx = 0 }).idx"), 2)
    try(e, "<leader>ro")
    t.equal(e:lua("return vim.fn.winnr('$')"), 1, "hidden")

    with(e, { "one", "two", "three" })
    try(e, "<leader>cq", " cqlook<CR>")
    e:type("j2 cq<CR>")
    e:type("Vj cqboth<CR>")
    try(e, "<leader>cm", " cmplain words<CR>")
    e:type(" cq<C-c>")
    e:type(" cm<CR>")
    t.equal(#e:sent("chat"), 4, "a cancelled quote and an empty message send nothing")
    t.equal(e:sent("chat")[4][2].text, "plain words")
    try(e, "<leader>cc")
    t.equal(#e:sent("leave"), 1)

    with(e, { "x" })
    for _, key in ipairs({ "<leader>dd", "<leader>dr", "<leader>dk" }) do
        try(e, key)
        assert(e:shows("did not change on disk"), key .. "\n" .. table.concat(e:screen(), "\n"))
    end

    try(e, "<C-f>")
    t.equal(e:lua("return vim.fn.getcmdwintype()"), ":")
    e:type("q")
    t.equal(e:lua("return vim.fn.getcmdwintype()"), "", "q closes it")
    e:type("V<C-f>")
    assert(e:request("nvim_get_current_line"):find("'<,'>", 1, true), "with the selection's range")
    e:type("<Esc>q")

    e:type(":help<CR>q")
    t.equal(e:lua("return vim.fn.winnr('$')"), 1, "q closes help")

    e:type(":terminal cat<CR>i")
    t.equal(e:mode(), "t")
    try(e, "<Esc>")
    t.equal(e:mode(), "nt")
    e:type(":bdelete!<CR>")

    with(e, { "changed" })
    try(e, "ZR")
    assert(e:shows("Not restarted. Unsaved"), "ZR says what is unsaved")
    e:lua("for _, b in ipairs(vim.api.nvim_list_bufs()) do vim.bo[b].modified = false end")
    e:type("ZR")
    t.equal(#e:sent("restart"), 1)

    for _, key in ipairs({ "<D-s>", "<D-c>", "<D-x>", "<D-z>", "<D-S-z>" }) do
        tried[key] = true -- the test below
    end
    for _, each in ipairs(e:lua("return require('pi.keys').list")) do
        assert(tried[each.key], each.key .. " was not tried")
        assert(each.desc ~= "", each.key .. " says what it does")
    end
end)

t.test("keys: m goes between brackets and between quotes", function()
    local e = t.start()
    -- From `from` to `to` (columns from 0) and back with a second m
    local function goes(line, from, to, back, filetype)
        with(e, type(line) == "table" and line or { line }, type(from) == "table" and from or { 1, from })
        e:lua("vim.bo.filetype = ...", filetype or "")
        local what = vim.inspect(line) .. " from " .. vim.inspect(from)
        e:type("m")
        t.equal(e:cursor(), type(to) == "table" and to or { 1, to }, what)
        if back then
            e:type("m")
            t.equal(e:cursor(), type(back) == "table" and back or { 1, back }, what .. ", and back")
        end
    end
    -- The quotes themselves
    for _, quote in ipairs({ '"', "'", "`" }) do
        goes(("x = %sabc%s y"):format(quote, quote), 4, 8, 4)
        goes(("x = %sabc%s y"):format(quote, quote), 8, 4, 8)
        goes(("x = %s%s y"):format(quote, quote), 4, 5, 4)
    end
    goes("x “abc” y", 2, 8, 2)
    goes("x ‘abc’ y", 8, 2, 8)
    goes("“a “b” c”", 0, 14, 0)
    goes("“a “b” c”", 5, 9, 5)
    goes("“don’t”", 0, 10, 0)
    goes("‘don’t’", 0, 10, 0)
    -- Elsewhere: the first end at the cursor or after it
    goes('x = "abc" y', 0, 8, 4)
    goes('x = "abc" y', 6, 4, 8)
    goes('f("a", "b")', 0, 10, 1)
    goes('f("a", "b")', 2, 4, 2)
    goes('f("a", "b")', 5, 9, 7)
    goes('"a" + "b"', 4, 8, 6)
    goes('x = "a (b) c"', 0, 12, 4)
    goes('x = "a (b) c"', 5, 9, 7)
    goes('x = "a (b) c"', 10, 4, 12)
    goes([[sh -c "echo 'hi' x"]], 6, 18, 6)
    goes([[sh -c "echo 'hi' x"]], 7, 15, 12)
    -- What is no end of a string
    goes([[x = "a \" b" "c"]], 4, 11, 4)
    goes([[x = "a \\" "c"]], 4, 9, 4)
    goes([[x = "a \" b"]], 8, 4, 11)
    goes("it's 'one' don't", 0, 9, 5)
    goes("'it's' don't", 0, 5, 0)
    goes("l'été d'un 'an'", 0, 16, 13)
    goes("the dogs' (bowl)", 0, 15, 10)
    goes("f'one' rb'two'", 1, 5, 1)
    goes("'\"' (\"a\")", 0, 2, 0)
    goes("'\"' (\"a\")", 5, 7, 5)
    goes("fn f<'a>(x: &'a str, c: 'b')", 0, 7, 4, "rust")
    goes("fn f<'a>(x: &'a str, c: 'b')", 8, 27, 8, "rust")
    goes("fn f<'a>(x: &'a str, c: 'b')", 20, 26, 24, "rust")
    goes('say 5" (abc)', 0, 11, 7)
    goes('say 5" (abc)', 5, 11, 7)
    goes('say 5" abc', 0, 0)
    goes("plain", 2, 2)
    -- Three of them; a string over more lines is left to %
    goes('x = """a "b" c""" y', 4, 16, 4)
    goes('x = """a "b" c""" y', 14, 4, 16)
    goes('x = """a "b" c""" y', 7, 11, 9)
    goes({ '"""One', 'two (a)"""' }, 0, 0)
    goes({ "`one", "two (a)`" }, { 2, 0 }, { 2, 6 }, { 2, 4 })
    -- And all that % does
    goes({ "f(a, {", "  b[1]", "})" }, 0, { 3, 1 }, { 1, 1 })
    goes({ 'if x == "a" then', '  y("b")', "end" }, 0, { 3, 0 }, 0, "lua")
    goes({ 'if x == "a" then', '  y("b")', "end" }, 1, { 3, 0 }, 0, "lua")
    goes({ 'if x == "a" then', '  y("b")', "end" }, 2, 10, 8, "lua")
    goes({ 'x = "what if a" end' }, 6, 4, 14, "lua")
    goes({ '#if A == "a"', "x", "#endif" }, 0, { 3, 0 }, 0, "c")
    goes({ '/* "a"', "*/" }, 0, { 2, 0 }, 0, "c")
    goes({ '<b id="x">', "y", "</b>" }, 1, { 3, 1 }, 1, "html")
    goes({ '<b id="x">', "y", "</b>" }, 0, 9, 0, "html")
    goes({ '<b id="x">', "y", "</b>" }, 6, 8, 6, "html")
    goes({ '<b id="x">', "y", "</b>" }, 4, 8, 6, "html")
    with(e, many(200))
    e:type("50m")
    t.equal(e:cursor()[1], 100, "a count is a percentage")
    with(e, { 'x = "abc"', "", "" }, { 1, 1 })
    e:type("mjj<C-o>")
    t.equal(e:cursor(), { 1, 1 }, "<C-o> goes back to where m was pressed")

    -- Selections
    local function leaves(line, cursor, keys, wanted, filetype)
        with(e, type(line) == "table" and line or { line }, cursor)
        e:lua("vim.bo.filetype = ...", filetype or "")
        for part in keys:gmatch("%S+") do
            e:type(part)
        end
        t.equal(e:lines(), type(wanted) == "table" and wanted or { wanted }, vim.inspect(line) .. " " .. keys)
        t.equal(e:mode(), "n")
    end
    for _, how in ipairs({ "d%s", "v%sd" }) do
        local keys = how:format("m")
        leaves('x = "abc" y', { 1, 4 }, keys, "x =  y")
        leaves('x = "abc" y', { 1, 8 }, keys, "x =  y")
        leaves('x = "abc" y', { 1, 6 }, keys, 'x = c" y')
        leaves('x = "abc" y', { 1, 2 }, keys, "x  y")
        leaves("x “abc” y", { 1, 2 }, keys, "x  y")
        leaves("x “abc” y", { 1, 8 }, keys, "x  y")
        leaves("f(a, (b)) c", { 1, 1 }, keys, "f c")
        leaves("f(a, (b)) c", { 1, 8 }, keys, "f c")
        leaves({ "f({", "})", "c" }, { 1, 1 }, keys, { "f", "c" })
    end
    leaves('x = "abc" y', { 1, 4 }, "cmz<Esc>", "x = z y")
    leaves('x = "abc" y', { 1, 4 }, "ym P", 'x = "abc""abc" y')
    leaves({ 'if a == "b" then', "end z" }, { 1, 0 }, "dm", " z", "lua")
    leaves("plain", { 1, 2 }, "dm", "plain")
    leaves("a (b", { 1, 0 }, "dm", "a (b")
    leaves(many(10), { 1, 0 }, "50dm", vim.list_slice(many(10), 5)) -- as 50d%, with matchit
    -- Again: a dot, a macro, more cursors, each at its own place
    leaves({ 'a "b"', 'c d "efg" h' }, { 1, 2 }, "dm j0 .", { "a ", " h" })
    leaves({ 'a "b"', "c (d) e" }, { 1, 2 }, "cmX<Esc> j0 .", { "a X", "X e" })
    leaves({ 'a "b"', "c 'def' e", "(f)" }, { 1, 0 }, "qqmx0jq 2@q", { 'a "b', "c 'def e", "(f" })
    local rows = { 'foo "a" z', 'foo "(bcd)" z', 'foo ("efgh") z' }
    leaves(rows, { 1, 0 }, "gL 1q= wdm", { "foo  z", "foo  z", "foo  z" })
    leaves(rows, { 1, 0 }, "gL 1q= wvmd", { "foo  z", "foo  z", "foo  z" })
    leaves(rows, { 1, 0 }, "gL cmX<Esc>", { "X z", "X z", "X z" })
    leaves(rows, { 1, 0 }, "gL 1q= m x", { 'foo "a z', 'foo "(bcd) z', 'foo ("efgh" z' })
    leaves(rows, { 1, 0 }, "gL 1q= mm x", { 'foo a" z', 'foo (bcd)" z', 'foo "efgh") z' })
    leaves(rows, { 1, 0 }, "gl dm", { " z", " z", rows[3] })
    e:type("<Esc><C-l>2q=")

    -- A line as long as a file
    with(e, { "" })
    local part = 200000 * e:lua([[
        local part = '"a" + it\'s "b" ( '
        vim.api.nvim_buf_set_lines(0, 0, -1, false, { part:rep(200000) .. '"end"' })
        vim.api.nvim_win_set_cursor(0, { 1, #part * 200000 })
        return #part
    ]])
    local before = vim.uv.hrtime()
    e:type("m")
    t.equal(e:cursor()[2], part + 4)
    t.note(("%.0f ms in a line of 4 MB"):format((vim.uv.hrtime() - before) / 1e6))
    -- A long string full of words that % knows, from the blank after the first
    with(e, { 'x = "' .. ("if end "):rep(20000) .. '"' })
    e:lua("vim.bo.filetype = 'lua'")
    e:request("nvim_win_set_cursor", 0, { 1, 7 })
    before = vim.uv.hrtime()
    e:type("m")
    t.equal(e:cursor(), { 1, 4 })
    local took = (vim.uv.hrtime() - before) / 1e6
    assert(took < 2000, took .. " ms")
    t.note(("%.0f ms in a string of 40000 words"):format(took))
end)

t.test("keys: M goes on from match to match", function()
    local e = t.start()
    local lines = { "foo a", "foobar foo", "foo", "a-b", "x a-b foo" }
    local function after(keys, cursor)
        with(e, lines, cursor)
        for part in keys:gmatch("%S+") do
            e:type(part)
        end
        return e:cursor()
    end
    t.equal(after("M"), { 2, 7 }, "whole words")
    t.equal(after("MM"), { 3, 0 })
    t.equal(after("MMMM"), { 1, 0 }, "around the end")
    t.equal(after("3M"), { 5, 6 }, "a count")
    t.equal(after("Mnn"), { 5, 6 }, "n goes on")
    t.equal(after("MMN"), { 2, 7 }, "N goes back")
    t.equal(after("vllMn", { 4, 0 }), { 4, 0 }, "a selection, once around")
    after("dM")
    t.equal(e:lines()[1], "foo", "as d*")
    after("cMX<Esc>")
    t.equal(e:lines()[1], "Xfoo")

    -- Capitals count
    lines = { "Foo foo FOO foo", "Bar x.y X.y", "foo bar x.y" }
    local function left(keys, cursor)
        after(keys, cursor)
        return e:lines()
    end
    t.equal(after("M", { 1, 4 }), { 1, 12 })
    t.equal(after("MM", { 1, 6 }), { 3, 0 }, "from inside the word")
    t.equal(after("3M", { 1, 4 }), { 1, 4 }, "a count, around the end")
    t.equal(after("Mn", { 1, 4 }), { 3, 0 })
    t.equal(after("MnN", { 1, 4 }), { 1, 12 })
    t.equal(after("M", { 1, 2 }), { 1, 0 }, "the only Foo")
    t.equal(after("M", { 1, 3 }), { 1, 12 }, "between words, the next word's")
    t.equal(after("vllM", { 2, 4 }), { 3, 8 }, "a selection")
    t.equal(after("vlloMn", { 2, 4 }), { 2, 4 })
    t.equal(after("Mjj<C-o>", { 1, 5 }), { 1, 5 }, "one step back")
    for _, key in ipairs({ "*", "M" }) do
        with(e, { "foo", "foo", "foo", "foo" })
        e:lua("vim.cmd.clearjumps()")
        e:type(key .. key .. key)
        t.equal(e:lua("return #vim.fn.getjumplist()[1]"), 3, "one jump for each " .. key)
    end
    t.equal(after("/foo<CR>"), { 1, 4 })
    t.equal(after("*n"), { 1, 8 }, "* takes them all")

    lines = { "a FOO a b", "b A b a", "a" }
    t.equal(left("dM"), { "a b", "b A b a", "a" })
    t.equal(left("2dM"), { "a", "a" })
    t.equal(left("cMX<Esc>"), { "Xa b", "b A b a", "a" })
    t.equal(left("yMP"), { "a FOO a FOO a b", "b A b a", "a" })
    t.equal(left("dMj0."), { "a b", "b a", "a" }, "a dot, for the word it is on")
    -- More cursors, each at its own word
    lines = { "foo a A a", "foo B b B", "foo c C c" }
    t.equal(left("gL<Esc>"), lines)
    local function each(keys)
        e:type("<Esc><C-l>2q=")
        with(e, lines)
        e:type("gL")
        for part in keys:gmatch("%S+") do
            e:type(part)
        end
        e:type("<Esc><C-l>2q=")
        return e:lines()
    end
    t.equal(each("1q= wM rX"), { "foo a A X", "foo B b X", "foo c C X" })
    t.equal(each("1q= wdM"), { "foo a", "foo B", "foo c" })
    t.equal(each("1q= wcMX<Esc>"), { "foo Xa", "foo XB", "foo Xc" })
    t.equal(each("1q= wvM rX"), { "foo a A X", "foo B b X", "foo c C X" })

    lines = { "", "x" }
    t.equal(after("M"), { 1, 0 })
    assert(e:shows("E348: No string under cursor") and not e:shows("traceback"))
    t.equal(left("cMx"), { "", "x" }, "and c changes nothing")
    t.equal(e:mode(), "n")
end)

t.test("keys: a cursor at the next match", function()
    local e = t.start()
    local lines = { "foo a foo", "foobar foo", "foo", "", "solo" }
    local function after(keys, cursor)
        e:type("<Esc><C-l>2q=")
        with(e, lines, cursor)
        for part in keys:gmatch("%S+") do
            e:type(part)
        end
        return e:lines()
    end
    local function first(...)
        return vim.list_extend({ ... }, lines, select("#", ...) + 1)
    end
    t.equal(after("gl ciwX<Esc>"), first("X a X"))
    t.equal(after("gl gl ciwX<Esc>"), first("X a X", "foobar X"), "whole words only")
    e:type("u")
    t.equal(e:lines(), lines, "one undo for all")
    t.equal(after("gl gl gl ciwX<Esc>"), first("X a X", "foobar X", "X"))
    t.equal(after("gl gl gl gl gl gl ciwlong<Esc>"), first("long a long", "foobar long", "long"), "around the end, each once")
    t.equal(after("gl iX<Esc>", { 1, 2 }), first("Xfoo a Xfoo"), "from inside the word, at its start")
    t.equal(after("3gl ciwX<Esc>"), first("X a X", "foobar X", "X"), "a count adds so many")
    t.equal(after("gl gl ciwX<Esc>", { 5, 1 }), first("foo a foo", "foobar foo", "foo", "", "X"), "the only match")
    t.equal(after("gl gl IX<Esc>", { 1, 6 }), { "Xfoo a foo", "Xfoobar foo", "Xfoo", "", "solo" })
    t.equal(after("gl gl AX<Esc>", { 1, 6 }), { "foo a fooX", "foobar fooX", "fooX", "", "solo" })
    t.equal(after("gl gl dd", { 1, 6 }), { "", "solo" })
    e:type("u")
    t.equal(e:lines(), lines)
    t.equal(after("Vj gl gl gl ciwX<Esc>", { 2, 0 }), first("X a X", "X foo", "X"), "the cursors of a selection stay where they are")
    t.equal(after("gL 1q= gl ciwX<Esc>"), first("X a X", "foobar X", "X"), "also when they follow")
    t.equal(after("gl gl <C-l> ciwX<Esc>"), first("foo a foo", "foobar X"), "<C-l> takes them away")
    after("gl", { 4, 0 })
    t.equal(cursors(e), 0, "no word, no cursor")
end)

t.test("keys: more cursors tell capitals apart", function()
    local e = t.start()
    local lines = { "foo Foo foo", "FOO foobar foo", "Foo a.b A.b", "foo" }
    local function after(keys, cursor)
        e:type("<Esc><C-l>2q=")
        with(e, lines, cursor)
        for part in keys:gmatch("%S+") do
            e:type(part)
        end
        return e:lines()
    end
    local all = { "X Foo X", "FOO foobar X", "Foo a.b A.b", "X" }
    t.equal(after("gl gl gl ciwX<Esc>"), all)
    t.equal(after("gl gl gl gl gl ciwX<Esc>"), all, "around the end")
    t.equal(after("3gl ciwX<Esc>"), all, "with a count")
    t.equal(after("gL ciwX<Esc>"), all)
    e:type("u")
    t.equal(e:lines(), lines, "one undo for all")
    t.equal(after("gL ciwX<Esc>", { 1, 10 }), all, "from inside a word")
    t.equal(after("gL <Esc> gQ ciwX<Esc>"), all, "gQ brings them back")
    t.equal(after("1q= gL ciwX<Esc>"), all, "while cursors follow")
    t.equal(e:lua("return vim.bo.follow"), true, "and they still do")
    t.equal(after("gL ciwX<Esc>", { 1, 4 }), { "foo X foo", "FOO foobar foo", "X a.b A.b", "foo" }, "Foo takes no foo")
    t.equal(after("gl gl ciwX<Esc>", { 2, 0 }), { "foo Foo foo", "X foobar foo", "Foo a.b A.b", "foo" }, "the only FOO")
    t.equal(after("viwgL cX<Esc>"), { "X Foo X", "FOO Xbar X", "Foo a.b A.b", "X" }, "a selection, also inside words")

    for _, key in ipairs({ "gl", "gL" }) do
        after(key .. " <Esc> gg0 n")
        t.equal(e:cursor(), { 1, 8 }, "n after " .. key)
        e:type("n")
        t.equal(e:cursor(), { 2, 11 }, "n after " .. key)
        e:type("N")
        t.equal(e:cursor(), { 1, 8 }, "N after " .. key)
    end
    after("gL <Esc> gg0 /foo<CR>")
    t.equal(e:cursor(), { 1, 4 }, "/ takes capitals as it did")
    e:type("gg0/Foo<CR>n")
    t.equal(e:cursor(), { 3, 0 }, "and a capital in it counts")
    with(e, { "" })
    for _, keys in ipairs({ "gl", "gL", "vgL" }) do
        e:type(keys)
        t.equal(cursors(e), 0, "nothing here to look for")
    end
    t.equal(e:lua("return { vim.o.ignorecase, vim.o.smartcase }"), { true, true })
end)

t.test("keys: a cursor on every place of the selected text", function()
    local e = t.start()
    local function after(lines, keys, cursor)
        e:type("<Esc><Esc><C-l>2q=")
        with(e, lines, cursor)
        for part in keys:gmatch("%S+") do
            e:type(part)
        end
        return e:lines()
    end
    local lines = { "foo Foo foo", "xfooy", "foo" }
    local all = { "X Foo X", "xXy", "X" }
    t.equal(after(lines, "viwgL cX<Esc>", { 1, 9 }), all)
    e:type("u")
    t.equal(e:lines(), lines, "one undo for all")
    t.equal(after(lines, "vhhgL cX<Esc>", { 1, 2 }), all, "selected backwards")
    t.equal(after(lines, "viw3gL cX<Esc>"), all, "a count does nothing")
    t.equal(after(lines, "viwgL <Esc> gvcX<Esc>"), all, "gv selects them again")
    t.equal(after(lines, "viwgL Ax<Esc>"), { "foox Foo foox", "xfooxy", "foox" })
    t.equal(after(lines, "viwgL d"), { " Foo ", "xy", "" })
    t.equal(after(lines, "gl jviwgL cX<Esc>"), { "foo Foo foo", "X", "foo" }, "cursors from before go")
    t.equal(after(lines, "1q= viwgL cX<Esc>"), all, "while cursors follow")
    t.equal(e:lua("return vim.bo.follow"), true, "and they still do")

    after(lines, "viwgL <Esc>")
    t.equal({ e:mode(), cursors(e) }, { "n", 4 }, "the first Esc keeps the cursors")
    e:type("<Esc>")
    t.equal(cursors(e), 0)
    e:type("gQ")
    t.equal(cursors(e), 4)
    e:type("<C-l>")
    t.equal(cursors(e), 0)
    e:type("gg0n")
    t.equal(e:cursor(), { 1, 8 })
    e:type("n")
    t.equal(e:cursor(), { 2, 1 })
    e:type("N")
    t.equal(e:cursor(), { 1, 8 })

    for _, text in ipairs({ "user.name", "a/b", "\\", "*", "[", "~", "^", "$", "^a$", "\\c\\n", "é" }) do
        t.equal(after({ text .. " " .. text, "x" .. text .. "x", "username ab c" }, "v" .. ("l"):rep(vim.fn.strchars(text) - 1) .. "gL cX<Esc>"), { "X X", "xXx", "username ab c" }, text)
    end
    t.equal(after({ "aaa", "aaa aaa" }, "vlgL cX<Esc>"), { "Xa", "Xa Xa" }, "no overlaps")
    t.equal(after({ "solo", "b" }, "viwgL cX<Esc>"), { "X", "b" }, "the only one")

    local block = { "foo", "bar", "x", "foo", "bar", "xfoo", "bar y" }
    t.equal(after(block, "vjegL cX<Esc>"), { "X", "x", "X", "xX y" }, "several lines")
    t.equal(after(block, "v$gL cX<Esc>"), { "Xbar", "x", "Xbar", "xXbar y" }, "with the line break")
    t.equal(after(block, "VgL cX<Esc>"), { "X", "bar", "x", "X", "bar", "xfoo", "bar y" }, "whole lines")
    t.equal(after(block, "VjgL cX<Esc>"), { "X", "x", "X", "xfoo", "bar y" })
    t.equal(after(block, "<C-v>lgL cX<Esc>"), { "Xo", "bar", "x", "Xo", "bar", "xXo", "bar y" })
    t.equal(after({ "a", "b", "a", "b" }, "vj$gL cX<Esc>", { 3, 0 }), { "X", "X" }, "at the end of the file")
    t.equal(after({ "a", "", "b", "a", "", "b" }, "vjjgL cX<Esc>"), { "X", "X" }, "an empty line between")

    e:lua("vim.fn.setreg('/', 'before')")
    after(block, "<C-v>jgL")
    assert(e:shows("A block of several lines"))
    t.equal({ cursors(e), e:mode() }, { 0, "n" })
    for _, keys in ipairs({ "vgL", "VgL", "vjgL" }) do
        after({ "", "", "a" }, keys)
        t.equal({ cursors(e), e:mode() }, { 0, "n" }, keys .. " without text")
    end
    t.equal(e:lua("return vim.fn.getreg('/')"), "before")
    after({ "abab" }, "vlgL")
    assert(e:shows("touch each other"))
    t.equal(cursors(e), 2)
    e:lua("vim.fn.setreg('a', 'kept') vim.fn.setreg('\"', 'kept too')")
    after(lines, "viwgL")
    t.equal(e:lua("return { vim.fn.getreg('a'), vim.fn.getreg('\"'), vim.o.ignorecase, vim.o.smartcase }"), { "kept", "kept too", true, true })
end)

t.test("keys: no more cursors while recording a macro", function()
    local e = t.start()
    local lines = { "    foo", "        foo b", "  foo" }
    for _, keys in ipairs({ "gl", "gL", "viwgL" }) do
        with(e, lines, { 1, 4 })
        e:type("qq")
        e:type(keys) -- Neovim refuses; it must not end the recording and run the rest as commands
        t.equal({ e:lines(), cursors(e), e:lua("return vim.fn.reg_recording()") }, { lines, 0, "q" }, keys)
        e:type("<Esc>q")
    end
end)

t.test("keys: Esc goes back to one cursor", function()
    local e = t.start()
    local lines = { "foo a", "foo b", "foo c" }
    local function after(keys)
        e:type("<Esc><C-l>")
        with(e, lines)
        for part in keys:gmatch("%S+") do
            e:type(part)
        end
        return cursors(e)
    end
    for _, keys in ipairs({ "gl", "gL", "Vj gl" }) do
        assert(after(keys) > 0, keys)
        local at = e:cursor()
        e:type("<Esc>")
        t.equal({ cursors(e), e:cursor() }, { 0, at }, keys)
    end
    after("gl gl <Esc>")
    e:type("gQ")
    t.equal(cursors(e), 2, "gQ brings them back")

    t.equal(after("gl ciwX<Esc>"), 1, "out of insert mode they stay")
    e:type("AY<Esc>")
    t.equal(e:lines(), { "X aY", "X bY", "foo c" })
    e:type("<Esc>")
    t.equal(cursors(e), 0)
    e:type("x.")
    t.equal(e:lines(), { "X aY", "X ", "foo c" }, "then one cursor only, and . repeats")
    t.equal(after("gl viw <Esc>"), 1, "out of visual mode too")
    for _, keys in ipairs({ "gl d<Esc>", "gl f<Esc>", "gl r<Esc>", "gl g<Esc>", 'gl "<Esc>' }) do
        t.equal(after(keys), 1, keys .. " gives up the command only")
    end
    t.equal(after("gl i <C-o><Esc> dd <Esc>"), 1)
    t.equal(e:lines(), { "foo a", "ddfoo b", "foo c" }, "back to insert mode after <C-o>")

    after("qqAx<Esc><Esc>q u gl gl @q")
    t.equal({ e:lines(), cursors(e) }, { { "foo ax", "foo bx", "foo cx" }, 2 }, "a macro runs at every cursor")
    after("3<Esc> x d<Esc> x")
    t.equal(e:lines(), { "o a", "foo b", "foo c" }, "without more cursors it cancels as ever")
    after("qqix<Esc><Esc>q")
    t.equal(e:lua("return vim.fn.keytrans(vim.fn.getreg('q'))"), "ix<Esc><Esc>")
    t.equal(e:lua("return #vim.tbl_filter(function(map) return vim.startswith(map.lhs, '<Esc>') end, vim.api.nvim_get_keymap('n'))"), 1,
        "nothing makes <Esc> wait")
end)

t.test("keys: Cmd in every mode", function()
    local folder = t.folder({ ["a.txt"] = "one\ntwo\nthree\n" })
    local e = t.start({ cwd = folder })
    local function clipboard()
        return t.read(e.home .. "/clipboard")
    end
    e:type(":e a.txt<CR>")
    e:type("<D-c>", 60)
    t.equal(clipboard(), "one\n", "the line without a selection")
    e:type("jviw<D-c>", 60)
    t.equal(clipboard(), "two")
    e:type("<Esc>A!")
    e:type("<D-s>")
    t.equal(e:mode(), "i", "saving keeps the mode")
    t.equal(t.read(folder .. "/a.txt"), "one\ntwo!\nthree\n")
    e:type("<D-z>")
    t.equal({ e:lines()[2], e:mode() }, { "two", "i" })
    e:type("<D-S-z>")
    t.equal(e:lines()[2], "two!")
    e:type("<Esc>gg<D-x>", 60)
    t.equal(e:lines(), { "two!", "three" })
    t.equal(clipboard(), "one\n")
    e:type("viw<D-x>", 60)
    t.equal(e:lines(), { "!", "three" })
    e:type("<D-z><D-z>")
    t.equal(e:lines(), { "one", "two!", "three" })
    e:type("v<D-s>")
    t.equal(e:mode(), "v")
    e:type("<Esc>:abc<D-c><D-s>", 60)
    t.equal({ clipboard(), e:mode() }, { "abc", "c" })
    e:type("<Esc> ff<D-s><D-c>x")
    assert(e:shows("Nothing to save") or e:shows("There is nothing to save here"))
    e:type("<Esc>")
end)

t.test("keys: the shape of a quote", function()
    local folder = t.folder({ ["src/a.ts"] = "const x = 1\n\n// ```\n", ["b`c.txt"] = "x" })
    local e = t.start({ cwd = folder })
    local function last()
        local sent = e:sent("chat")
        return sent[#sent][2].text
    end
    e:type(":e src/a.ts<CR> cq  why?  <CR>")
    t.equal(last(), "> `src/a.ts:1`\n>\n> ```ts\n> const x = 1\n> ```\n\nwhy?")
    e:type("gg3 cq<CR>")
    t.equal(last(), "> `src/a.ts:1-3`\n>\n> ````ts\n> const x = 1\n>\n> // ```\n> ````")
    assert(e:shows("3 lines for the message box"))
    e:type("- cq<CR>")
    t.equal(last(), "> `src/a.ts`")
    e:type("- cqhm<CR>")
    t.equal(last(), "> `src/`\n\nhm")
    e:type(":enew<CR>ihi<Esc> cq<CR>")
    assert(last():match("^> `nvim://buffer/%d+:1%?server="), last())
    -- No page: to the clipboard
    local alone = t.start({ cwd = folder, page = false })
    alone:type(":e src/a.ts<CR> cq<CR>", 80)
    assert(t.read(alone.home .. "/clipboard"):find("src/a.ts:1", 1, true))
    assert(alone:shows("no chat is attached"))
end)

t.test("keys: the clipboard of a page on another machine", function()
    local e = t.start({ page = { here = false } })
    e:lua("vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'one', 'two' })")
    e:type("yy")
    t.equal(e:sent("clipboard")[1][2].text, "one\n")
    e:type("jdd")
    t.equal(#e:sent("clipboard"), 1, "a delete is not sent")
    e:type("p")
    t.equal(e:lines(), { "one", "two" }, "but p has it")
    e:type('gg"+dd')
    t.equal(#e:sent("clipboard"), 2, "an explicit + is")
    e:lua("require('pi.host').clipboard('from the page')")
    e:type("p")
    assert(table.concat(e:lines(), "\n"):find("from the page", 1, true))
    t.equal(t.read(e.home .. "/clipboard"), "", "the machine's own clipboard is not touched")
end)

t.test("keys: when a p wants the clipboard of the page", function()
    local e = t.start({ page = { here = false } })
    local function puts(keys)
        return e:lua("return require('pi.host').puts(...)", keys or "p")
    end
    local function comes(text)
        e:lua("local host = require('pi.host') host.focus(PI_PAGE) if ... then host.copied(...) end", text)
    end
    with(e, { "one", "two" }, { 1, 0 })
    t.equal({ puts("p"), puts("3P"), puts("12"), puts("gp"), puts("2]") }, { true, true, true, true, true })
    for _, each in ipairs({ { "v", true }, { "V", true }, { "<C-v>", true }, { "i", false }, { "R", false }, { ":", false }, { "d", false }, { "gh", false } }) do
        e:type("<Esc>" .. each[1])
        t.equal(puts(), each[2], "after " .. each[1])
    end
    e:type('<Esc><Esc>"a')
    t.equal(puts(), false, "a register with a name")
    e:type('<Esc>"+')
    t.equal(puts(), true)
    e:type("<Esc>:set nomodifiable<CR>")
    t.equal(puts(), false, "nothing can be put")
    e:type(":set modifiable<CR>")

    e:type("dd")
    t.equal(puts(), false, "nothing is newer than what was just deleted")
    comes()
    t.equal(puts(), true)
    comes("copied\r\nelsewhere\r\n")
    e:type("p")
    t.equal(e:lines(), { "two", "copied", "elsewhere" })
    e:type("ggdd")
    comes("copied\nelsewhere\n")
    e:type("p")
    t.equal(e:lines(), { "copied", "two", "elsewhere" }, "a text it had before is older than the delete")
    e:type("yy")
    e:type("jdd")
    comes("two\n")
    e:type("P")
    t.equal(e:lines(), { "copied", "elsewhere", "two" }, "and so is the user's own yank")
end)

t.test("keys: undo and redo while typing keep the cursor at the change", function()
    local e = t.start()
    with(e, { "one", "two", "three four", "five" }, { 3, 5 })
    e:type("anew")
    t.equal(e:lines()[3], "three newfour")
    e:type("<D-z>")
    t.equal({ e:lines()[3], e:cursor(), e:mode() }, { "three four", { 3, 6 }, "i" })
    e:type("<D-S-z>")
    t.equal({ e:lines()[3], e:cursor(), e:mode() }, { "three newfour", { 3, 9 }, "i" })
    e:type("<D-S-z>")
    t.equal(e:cursor(), { 3, 9 }, "with nothing left to redo it stays")
    e:type("X")
    t.equal(e:lines()[3], "three newXfour")
    with(e, { "one", "two" }, { 1, 0 })
    e:type("oüber")
    e:type("<D-z><D-S-z>")
    t.equal({ e:lines(), e:cursor() }, { { "one", "über", "two" }, { 2, 5 } })
end)
