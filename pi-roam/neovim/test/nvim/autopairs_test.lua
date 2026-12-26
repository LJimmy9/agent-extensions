-- Brackets and quotes that come in pairs while typing.
local t = require("lib")

-- Two ways to try keys, split at blanks, on some lines, or on one: typed in insert mode, and as
-- commands. "|" is where the cursor starts, and where it must be afterwards.
local function tries(e)
    local function marked(lines, start)
        lines = type(lines) == "table" and { unpack(lines) } or { lines }
        for nth, line in ipairs(lines) do
            local at = line:find("|", 1, true)
            if at then
                lines[nth] = line:sub(1, at - 1) .. line:sub(at + 1)
                return lines, { nth, at - 1 }
            end
        end
        return lines, start
    end
    local function press(keys)
        for part in keys:gmatch("%S+") do
            e:type(part)
        end
    end
    local function fresh(lines, filetype)
        local text, cursor = marked(lines, { 1, 0 })
        e:type("<Esc><Esc><C-l>")
        e:lua("vim.cmd('silent! only | enew!') vim.api.nvim_buf_set_lines(0, 0, -1, false, ...)", text)
        e:lua("vim.bo.filetype = ... vim.bo.expandtab = ... ~= 'go'", filetype or "")
        return cursor
    end
    local function check(wanted, what)
        local text, cursor = marked(wanted)
        t.equal(e:lines(), text, what)
        if cursor then
            t.equal(e:cursor(), cursor, what .. ", the cursor")
        end
    end
    local function typed(lines, keys, wanted, filetype)
        local cursor = fresh(lines, filetype)
        e:type("i")
        e:request("nvim_win_set_cursor", 0, cursor)
        press(keys)
        check(wanted, vim.inspect(lines) .. " " .. keys)
    end
    local function commands(lines, keys, wanted, filetype)
        e:request("nvim_win_set_cursor", 0, fresh(lines, filetype))
        press(keys)
        check(wanted, vim.inspect(lines) .. " " .. keys)
    end
    return typed, commands
end

local ALL = { { "(", ")" }, { "[", "]" }, { "{", "}" }, { '"', '"' }, { "'", "'" }, { "`", "`" }, { "“", "”" }, { "‘", "’" } }

t.test("autopairs: both come, the second is stepped over, and <BS> takes both", function()
    local e = t.start()
    local typed = tries(e)
    for _, pair in ipairs(ALL) do
        local open, close = pair[1], pair[2]
        typed("x = |", open, "x = " .. open .. "|" .. close)
        typed("x = |", open .. "ab" .. close .. ";", "x = " .. open .. "ab" .. close .. ";|")
        typed("x = |", open .. close, "x = " .. open .. close .. "|")
        typed("x = |", open .. "<BS>", "x = |")
        typed("x = |", open .. "ab<BS><BS><BS>", "x = |")
        typed("a |) b", open, "a " .. open .. "|" .. close .. ") b")
        typed("a |word", open, "a " .. open .. "|word")
        typed("a |été", open, "a " .. open .. "|été")
        typed("a |(b)", open, "a " .. open .. "|(b)")
        typed("a \\|", open, "a \\" .. open .. "|")
        typed("a \\\\|", open, "a \\\\" .. open .. "|" .. close)
    end
    typed("|", "f([{ a", "f([{a|}])")
    typed("f(|)", "[1])", "f([1])|")
    typed("f(a|, b)", "(", "f(a(|), b)")
    typed("(\\|)", ")", "(\\)|)")
    typed("a|", ")", "a)|")
    typed('print("|")', "(", 'print("(|)")')
    typed('print(|"a")', "(", 'print((|"a")')
    typed("<p>|</p>", '"', '<p>"|"</p>')
    typed("<a href=|>", '"', '<a href="|">')
    typed("a(|b)", "<BS>", "a|b)")
    typed("(\\(|)", "<BS>", "(\\|)")
    typed('"a"|"b"', "<BS>", '"a|"b"')
    typed("a|", "<BS>", "|")
    typed({ "a", "|b" }, "<BS>", "a|b")
end)

t.test("autopairs: quotes that begin nothing stay alone", function()
    local e = t.start()
    local typed = tries(e)
    typed("|", "don't", "don't|")
    typed("|", "l'été", "l'été|")
    typed("é|", "'", "é'|")
    typed("|", "“don’t”", "“don’t”|")
    typed("don't say |", "'x'", "don't say 'x'|")
    typed('x = "abc |', '"', 'x = "abc "|')
    typed('x = f"{a}|', '"', 'x = f"{a}"|')
    typed('x = "a \\" |', '"', 'x = "a \\" "|')
    typed('x = "it |"', "'", "x = \"it '|'\"")
    for _, quote in ipairs({ '"', "'", "`" }) do
        local three = quote:rep(3)
        typed("|", three, three .. "|")
        typed("|", three .. "ab" .. three, three .. "ab" .. three .. "|")
        typed("|", three .. "ab." .. three, three .. "ab." .. three .. "|")
        typed({ three .. "ab", "|" }, three, { three .. "ab", three .. "|" })
        typed("|", three .. "<BS>", quote:rep(2) .. "|")
    end
    typed("|", "```lua<CR>x<CR>```", { "```lua", "x", "```|" }, "markdown")
    typed("|", "&'a", "&'a|", "rust")
    typed("f<|>", "'a", "f<'a|>", "rust")
    typed("|", "&\"a\"", "&\"a\"|", "rust")
end)

t.test("autopairs: <CR> between brackets", function()
    local e = t.start()
    local typed, commands = tries(e)
    for nth = 1, 3 do
        local open, close = unpack(ALL[nth])
        for _, filetype in ipairs({ "", "lua", "json", "javascript", "sh", "rust", "markdown", "css" }) do
            typed("x = |", open .. "<CR>b", { "x = " .. open, "    b|", close }, filetype)
        end
        typed("    x |;", open .. "<CR>", { "    x " .. open, "        |", "    " .. close .. ";" })
        typed("|", open .. "<CR>b", { open, "        b|", close }, "python") -- as Neovim indents it there
        typed("|", open .. "<CR>b", { open, "\tb|", close }, "go")
        commands("", "i" .. open .. "<CR>b<Esc> u", "")
        commands({ "", "" }, "i" .. open .. "<CR>b<Down>;<Esc> j.", { open, "    b", close .. ";", open, "    b", close .. ";" })
    end
    typed("|", "f({<CR>a", { "f({", "    a|", "})" })
    typed("|", "{<CR>{<CR>a", { "{", "    {", "        a|", "    }", "}" })
    typed("  # |", "{<CR>a", { "  # {", "  # a|", "  # }" }, "conf")
    typed("  x = |", "(<CR>a", { "  x = (", "          a|", "  )" }, "python")
    typed("    x = |", "(<CR>a", { "    x = (", "            a|", "    )" }, "python")
    -- As ever
    typed("  a|b", "<CR>", { "  a", "  |b" })
    typed("(a|)", "<CR>", { "(a", "|)" })
    typed("(|a)", "<CR>", { "(", "|a)" })
    typed('"|"', "<CR>", { '"', '|"' })
end)

t.test("autopairs: again, back, and at more cursors", function()
    local e = t.start()
    local _, commands = tries(e)
    commands("x", "A(a)b<Esc> u", "x")
    commands({ "x", "y" }, "A(a)b<Esc> j.", { "x(a)b", "y(a)b" })
    commands({ "x a", "y b" }, "ciw(“a”)<Esc> j0.", { "(“a”) a", "(“a”) b" })
    commands({ "x", "y" }, "A(<BS>z<Esc> j.", { "xz", "yz" })
    commands("", "3i()<Esc>", "()()()")
    commands("", "3i[a]<Esc>", "[a][a][a]")
    commands("", "2i'a'<Space><Esc>", "'a' 'a' ")
    commands({ "x", "y", "z" }, "qqA(\"a\")<Esc>jq 2@q", { 'x("a")', 'y("a")', 'z("a")' })
    t.equal(e:lua("return vim.fn.getreg('q')"), 'A("a")\27j', "a macro has what was typed")
    -- All at once, as keys come from a macro or when Neovim was busy
    commands("", 'if(a,"b"){<CR>x="don\'t"<CR>y[1]<BS><BS><BS><BS><Esc>', { 'f(a,"b"){', '    x="don\'t"', "    ", "}" })
    commands({ "aa", "bb" }, "<C-v>jI(x)<Esc>", { "(x)aa", "(x)bb" })

    local rows = { "foo a", "foo b", "x foo" }
    commands(rows, "gL ciw(a)b<Esc>", { "(a)b a", "(a)b b", "x (a)b" })
    e:type("u")
    t.equal(e:lines(), rows, "one undo for all")
    commands(rows, "gL cw(<BS>'z", { "'z|' a", "'z' b", "x 'z'" })
    commands(rows, "gL cw{<CR>a<Esc>", { "{", "    a", "} a", "{", "    a", "} b", "x {", "    a", "}" })
    e:type("u")
    t.equal(e:lines(), rows, "one undo for all")
    commands(rows, "gL i(", { "(|foo a", "(foo b", "x (foo" })
    commands(rows, "gL 2i()<Esc>", { "()()foo a", "()()foo b", "x ()()foo" })
    commands({ "foo foo", "foo" }, "gL ciw[a]b", { "[a]b| [a]b", "[a]b" })
    commands(rows, 'viwgL c("b")', { '("b")| a', '("b") b', 'x ("b")' })
    commands({ "a", "b" }, "Vjgl A“a”(<Esc>", { "a“a”()", "b“a”()" })
    -- What is right here but not at another cursor is done nowhere
    commands({ "foo", "foo", "foo)" }, "Vjj<Esc>gg0 gL ea<Esc>", { "foo", "foo", "foo)" })
    commands({ "foo()", "foo(b)" }, "gL 1q= f( a<BS>", { "foo|)", "foob)" })
    commands({ "foo()", "foo(b)" }, "gL 1q= f( a)", { "foo()|)", "foo()b)" })
    commands({ "foo ", "foo b" }, "gL 1q= f<Space> a(", { "foo (|", "foo (b" })
end)

t.test("autopairs: what is not typed text stays as it was", function()
    local e = t.start()
    local typed, commands = tries(e)
    typed("|", "<C-v>(<C-v>\"", '("|')
    typed("|", "<C-k><lt><lt>", "«|")
    e:lua("vim.fn.setreg('a', '([\"')")
    typed("|", "<C-r>a", '(["|')
    typed("|b", "", "|b")
    e:request("nvim_paste", "f({\n'", true, -1)
    t.equal(e:lines(), { "f({", "'b" }, "a paste")
    typed("|", "(", "(|)")
    e:request("nvim_paste", "[\"", true, -1)
    t.equal(e:lines(), { '([")' }, "a paste between two")
    commands("abcd", "R(\"<Esc>", '("cd')
    commands("abcd", "R(<BS>", "|abcd")
    commands("abcd", "gR[<Esc>", "[bcd")
    commands("a b", "r(", "( b")

    e:lua("vim.cmd('inoreabbrev teh the')")
    typed("|", "teh(", "the(|)")
    typed("|", '(teh)', "(the)|")
    typed("|", "teh\"", 'the"|')
    typed("|", "teh<CR>", { "the", "|" })
    typed("|", "(teh<BS>", "(te|)")

    typed({ "word work", "|" }, "(w<C-n><C-n>)", { "word work", "(word)|" })
    typed({ "word work", "|" }, "w<C-n><C-n>(", { "word work", "word(|)" })
    -- <BS> and <CR> with the menu of words: exactly as without us
    local menu = {}
    for _, step in ipairs({ "with us", "without" }) do
        local got = {}
        for _, keys in ipairs({ "w<C-n><CR>", "w<C-n><C-n><CR>", "w<C-n><Down><CR>", "w<C-n><BS>", "w<C-n><C-n><BS>", "<C-n><BS>", "<C-n><CR>", "w<C-x><C-l><CR>" }) do
            for _, line in ipairs({ "", "()" }) do
                e:type("<Esc><Esc>")
                e:lua("vim.cmd('enew!') vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'word work', ... })", line)
                e:type("ji<Right>" .. (line == "" and "" or "<Left>"))
                e:type(keys)
                got[#got + 1] = { keys, e:lines(), e:cursor(), e:lua("return vim.fn.pumvisible()") }
            end
        end
        menu[step] = got
        e:lua("pcall(vim.keymap.del, 'i', '<BS>') pcall(vim.keymap.del, 'i', '<CR>')")
    end
    t.equal(menu["with us"], menu["without"])

    e:type("<Esc>:let g:x = '('<CR>")
    t.equal(e:lua("return vim.g.x"), "(", "the command line")
end)

t.test("autopairs: only in the text of files", function()
    local folder = t.folder({ ["a.txt"] = "a\n", ["b.txt"] = "b\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a.txt<CR>A(")
    t.equal(e:lines(), { "a()" })
    e:type("<Esc>:w<CR>")
    e:lua("vim.bo.buftype = 'acwrite' vim.b.pi_adopted = true")
    e:type("A[")
    t.equal(e:lines(), { "a()[]" }, "a file renamed and not yet written")
    e:type("<Esc>:w<CR>-A(")
    t.equal(e:lua("return vim.bo.filetype"), "pi-files")
    assert(vim.endswith(e:request("nvim_get_current_line"), "("), "the file viewer")
    e:type("<BS><Esc>")
    for _, kind in ipairs({ "nofile", "prompt" }) do
        e:lua("vim.cmd('enew!') vim.bo.buftype = ...", kind)
        e:type("i(\"<BS>")
        assert(vim.endswith(e:request("nvim_get_current_line"), "("), kind)
        e:type("<Esc>")
        e:lua("vim.cmd('bwipeout!')")
    end
    e:type(" ff(\"")
    t.equal(e:request("nvim_get_current_line"), '("', "the finder")
    e:type("<Esc><Esc>q:i(")
    t.equal({ e:lua("return vim.fn.getcmdwintype()"), e:request("nvim_get_current_line") }, { ":", "(" }, "the command history")
end)
