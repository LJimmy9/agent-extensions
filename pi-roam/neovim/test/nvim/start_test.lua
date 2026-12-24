-- Starting, the page's calls, the end, and that nothing is left elsewhere.
local t = require("lib")

t.test("start: the page's calls", function()
    local folder = t.folder({ ["a b.txt"] = "one\ntwo words\n", ["src/x"] = "" })
    local e = t.start({ cwd = folder })
    e:type("ihello<Esc>:w scratch.txt<CR>i")
    t.equal(e:lua("return require('pi.host').open({ path = ..., line = 2, col = 5 })", folder .. "/a b.txt"), true)
    e:type("", 80)
    t.equal({ e:name(), e:cursor(), e:mode() }, { folder .. "/a b.txt", { 2, 4 }, "n" }, "also out of insert mode")
    e:type(" ff")
    e:lua("require('pi.host').open({ path = ..., line = 99 })", folder .. "/a b.txt")
    e:type("", 80)
    t.equal({ e:cursor()[1], e:mode() }, { 2, "n" }, "also out of the finder, and a line too far is the last one")
    local states = e:sent("state")
    t.equal(states[#states][2], { path = "a b.txt", name = "a b.txt", modified = false, unsaved = 0 })
    e:type("x")
    states = e:sent("state")
    t.equal(states[#states][2], { path = "a b.txt", name = "a b.txt", modified = true, unsaved = 1 })
    t.equal(e:lua("return require('pi.host').quit()"), 1, "unsaved, so it stays")
    e:type("u")
    t.equal(e:lua("return require('pi.host').quit()"), 0)
    assert(e:ended(), "it ends")
    t.equal(e.code, 0)
end)

t.test("start: :q ends it, but not over unsaved text", function()
    local e = t.start({ cwd = t.folder({ ["a.txt"] = "a", ["b.txt"] = "b" }) })
    e:type(":e a.txt<CR>x:e b.txt<CR>")
    e:type(":q<CR>")
    assert(e.code == nil, "a.txt is unsaved")
    e:request("nvim_input", ":qa!<CR>")
    assert(e:ended())
    local clean = t.start({})
    pcall(clean.type, clean, " qq")
    assert(clean:ended(), "<leader>qq on the last window ends it")
end)

t.test("start: it ends by itself after a day alone", function()
    local e = t.start({})
    e:lua("require('pi.host').idle_seconds = 0 require('pi.host').check_idle()")
    vim.wait(100)
    assert(e.code == nil, "not while a page is there")
    e:type("ix<Esc>")
    e:detach()
    e:lua("require('pi.host').check_idle()")
    vim.wait(100)
    assert(e.code == nil, "not with unsaved text")
    e:lua("vim.bo.modified = false vim.schedule(require('pi.host').check_idle)")
    assert(e:ended())
end)

t.test("start: the last place in a file, remembered over a restart", function()
    local lines = ("line\n"):rep(80)
    local folder = t.folder({ ["a.txt"] = lines, [".git/COMMIT_EDITMSG"] = lines })
    local e = t.start({ cwd = folder })
    e:type(":e .git/COMMIT_EDITMSG<CR>30G:e a.txt<CR>42G")
    pcall(e.type, e, ":qa<CR>")
    assert(e:ended())
    local again = t.start({ cwd = folder, home = e.home })
    again:type(":e a.txt<CR>")
    t.equal(again:cursor()[1], 42)
    again:type(":e .git/COMMIT_EDITMSG<CR>")
    t.equal(again:cursor()[1], 1, "not in a commit message")
    again:type(" fr", 80)
    assert(again:shows("a.txt"))
    again:type("<Esc>")
end)

t.test("start: messages need no Enter", function()
    local e = t.start({ columns = 60, lines = 20 })
    e:type(":echo 'one'<CR>:nosuchcommand<CR>:lua print(('x'):rep(300))<CR>")
    assert(not e:blocked())
    t.equal(e:mode(), "n")
    assert(e:shows("Not an editor command"))
    t.equal(e:lua("return vim.o.cmdheight"), 0)
    assert(e:screen()[20]:find("NORMAL"), "the status line is the last row")
    e:type(":set all<CR>")
    e:type("q")
    t.equal({ e:mode(), e:lua("return vim.fn.winnr('$')") }, { "n", 1 })
end)

t.test("start: the environment is not handed on, and there is no page needed", function()
    local e = t.start({ page = false })
    t.equal(e:lua("return { vim.env.PI_NVIM_STATE or '', vim.env.PI_NVIM_CONFIG or '', vim.env.NVIM_LOG_FILE or '' }"), { "", "", "" })
    e:type(" cc")
    e:type(" ff<Esc>-")
    t.equal(e:lua("return vim.v.errmsg"), "")
    local bare = t.start({ state = false, page = false })
    bare:type(" fr<Esc>")
    t.equal(bare:lua("return vim.v.errmsg"), "", "also without a state folder")
end)

t.test("start: nothing is written outside the state folder", function()
    local folder = t.folder({ ["a.txt"] = "a\n", ["b.lua"] = "local a = 1\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a.txt<CR>ox<Esc>:w<CR>:e b.lua<CR>yyp:w<CR> ff<Esc> fg", 60)
    e:type("local", 200)
    e:type("<Esc>-")
    e:type(":messages<CR>q:help<CR>q:e http://localhost:1/x<CR>")
    pcall(e.type, e, ":qa!<CR>")
    e:ended()
    local found = {}
    for name in vim.fs.dir(e.home, { depth = 20 }) do
        if not vim.startswith(name, "state") and not vim.startswith(name, "bin") and name ~= "clipboard" then
            found[#found + 1] = name
        end
    end
    t.equal(found, {})
    t.equal(vim.fn.sort(vim.fn.readdir(folder)), { "a.txt", "b.lua" })
end)

t.test("start: how long it takes", function()
    local function once(args)
        local home = t.folder()
        local log = home .. "/time"
        local command = vim.list_extend({ t.nvim, "--headless", "--clean", "--startuptime", log }, args)
        vim.system(vim.list_extend(command, { "+qa" }), {
            env = { HOME = home, PI_NVIM_CONFIG = t.config, PI_NVIM_STATE = home, XDG_STATE_HOME = home, XDG_DATA_HOME = home },
        }):wait()
        return tonumber(t.read(log):match("(%d+%.%d+)[^\n]*NVIM STARTED"))
    end
    local function median(args)
        local times = {}
        for n = 1, 11 do
            times[n] = once(args)
        end
        table.sort(times)
        return times[6]
    end
    local bare = median({})
    local ours = median({ "--cmd", "let &rtp = $PI_NVIM_CONFIG . ',' . &rtp", "-u", t.config .. "/init.lua" })
    t.note(("Neovim alone %.1f ms, with the configuration %.1f ms"):format(bare, ours))
    assert(ours - bare < 25, "about 15 ms, with room for a busy machine")
end, { alone = true })

local function screen(e)
    return table.concat(e:screen(), "\n")
end

local function count(text, part)
    return select(2, text:gsub(vim.pesc(part), ""))
end

t.test("start: a message of one character has its box", function()
    for _, command in ipairs({ "echo 3", "=1+2" }) do
        local e = t.start({ columns = 60, lines = 14 })
        e:type(":echo 'first'<CR>", 60)
        vim.wait(3700) -- the first one goes, and with it what ui2 kept of it
        assert(not e:shows("first"), screen(e))
        e:type(":" .. command .. "<CR>", 80)
        assert(e:shows("│ 3 │"), screen(e))
        e:type(":echo 'next'<CR>", 80)
        assert(e:shows("│ next │"), screen(e))
        t.equal(count(screen(e), "╭"), 1)
    end
end)

t.test("start: a message that comes again stands there once, without a count", function()
    local e = t.start({ columns = 60, lines = 14 })
    for nth = 1, 5 do
        e:type(":nosuch<CR>", 60)
        if nth == 2 then
            vim.wait(3700)
            assert(not e:shows("nosuch"), screen(e))
            e:type(":nosuch<CR>", 60)
        end
        assert(e:shows("command: nosuch │"), screen(e))
        t.equal(count(screen(e), "nosuch"), 1)
    end
end)

t.test("start: a message that comes again is the newest", function()
    local e = t.start({ columns = 60, lines = 14 })
    e:type(":echo 'one'<CR>", 60)
    e:type(":echo 'two'<CR>", 60)
    e:type(":echo 'one'<CR>", 60)
    local text = screen(e)
    assert(text:find("│ two │.*│ one │"), text)
    t.equal(count(text, "│ one │"), 1)
end)

t.test("start: long messages break between words, with air on both sides", function()
    local text = "Some words that are longer than one row of a narrow pane and have to go on in the next one, message after message"
    for _, columns in ipairs({ 30, 45, 80 }) do
        local e = t.start({ columns = columns, lines = 24 })
        e:type(":echo '" .. text .. "'<CR>", 80)
        local rows = {}
        for _, row in ipairs(e:screen()) do
            local inside = row:match("│(.*)│")
            if inside then
                assert(inside:find("^ %S") and inside:find(" $"), screen(e))
                rows[#rows + 1] = vim.trim(inside)
            end
        end
        assert(#rows > 1)
        t.equal(table.concat(rows, " "), text)
    end
    local e = t.start({ columns = 30, lines = 24 })
    e:type(":echo repeat('x', 70)<CR>", 80)
    t.equal(count(screen(e), "x"), 70, "a word longer than a row is cut, not lost")
end)

t.test("start: a list takes the messages away", function()
    for _, columns in ipairs({ 45, 100 }) do
        local e = t.start({ columns = columns, lines = 14 })
        e:type(":nosuch<CR>", 100)
        assert(e:shows("╭"), screen(e))
        e:type(":messages<CR>", 100)
        assert(not e:shows("╭"), screen(e))
        assert(e:shows("command: nosuch"), screen(e))
    end
end)

t.test("start: a message too tall for its box is a list from its first line", function()
    local e = t.start({ columns = 60, lines = 14 })
    e:type(":echo join(map(range(1, 40), '\"row \" .. v:val'), \"\\n\")<CR>", 100)
    assert(e:shows("row 1\n") or screen(e):find("row 1%s"), screen(e))
    assert(not e:shows("╭"), screen(e))
    e:type("q")
    assert(not e:shows("row 1"), screen(e))
end)

t.test("start: no empty box is left after all buffers are gone", function()
    for _, second in ipairs({ ":%bd<CR>", ":%bw!<CR>" }) do
        local e = t.start({ cwd = t.folder({ ["a.txt"] = "a" }), columns = 60, lines = 14 })
        e:type(":e a.txt<CR>:echo 'one'<CR>:%bw<CR>", 60)
        e:type(second, 60)
        local rows = e:screen()
        for _, row in ipairs(rows) do
            assert(not row:find("│%s*│"), screen(e))
        end
        vim.wait(3700)
        assert(not e:shows("╭") and not e:shows("╰"), screen(e))
        t.equal(e:lua([[
            return #vim.tbl_filter(function(win) return not vim.api.nvim_win_get_config(win).hide end, vim.api.nvim_list_wins())
        ]]), 1, "windows")
        e:type(":echo 'again'<CR>", 60)
        assert(e:shows("│ again │"), screen(e))
    end
end)

t.test("start: selecting on an empty line", function()
    local e = t.start()
    e:type("v", 60)
    assert(e:shows("Empty line"), screen(e))
    t.equal(e:lua("return vim.v.errmsg"), "")
end)

local CODE = {}
for nth = 1, 60 do
    CODE[nth] = "code " .. nth
end

t.test("start: a list has a line above it, joined to the splits, and air at the left", function()
    for _, columns in ipairs({ 60, 100 }) do
        local folder = t.folder({ ["a.txt"] = table.concat(CODE, "\n") })
        local e = t.start({ cwd = folder, columns = columns, lines = 20 })
        e:type(":e a.txt<CR>:vsplit<CR>:ls<CR>", 120)
        local rows = e:screen()
        local at
        for nth, row in ipairs(rows) do
            if row:find("^─") then
                at = nth
            end
        end
        assert(at, screen(e))
        t.equal(at, 18, "right above the only line of the list")
        t.equal(vim.fn.strchars(rows[at]), columns, "from edge to edge")
        t.equal(count(rows[at], "┴"), 1, "one joint")
        local above = vim.fn.split(rows[at - 1], "\\zs")
        t.equal(above[vim.fn.charidx(rows[at], rows[at]:find("┴") - 1) + 1], "│", "under the line of the split")
        assert(rows[at + 1]:find("^    "), screen(e))
        assert(not screen(e):find("╭"), "no box")
        e:type("<Esc>")
        assert(not e:shows("─"), screen(e))
    end
end)

t.test("start: q, <Esc> and <CR> only close a list, short or long", function()
    for _, command in ipairs({ ":ls", ":messages", ":!seq 1 100", ":!seq 1 3", ":for n in range(50)|echo n|endfor|ls" }) do
        for _, key in ipairs({ "q", "<Esc>", "<CR>" }) do
            local e = t.start({ cwd = t.folder({ ["a.txt"] = table.concat(CODE, "\n") }), columns = 70, lines = 16 })
            e:type(":e a.txt<CR>:echomsg 'one'<CR>", 60)
            e:type(command .. "<CR>", 200)
            assert(e:shows("───"), command .. "\n" .. screen(e))
            e:type(key, 80)
            assert(not e:shows("───"), command .. key .. "\n" .. screen(e))
            t.equal({ e:name():match("[^/]*$"), e:cursor(), e:mode() }, { "a.txt", { 1, 0 }, "n" }, command .. key)
            t.equal(e:lua("return vim.fn.reg_recording()"), "")
            e:type("j<CR>")
            t.equal(e:cursor()[1], 3, "Enter goes down again")
        end
    end
end)

-- How long until it answers again
local function busy(e, keys)
    local from = vim.uv.hrtime()
    e:request("nvim_input", keys)
    vim.wait(5)
    e:wait_for(function()
        return e:mode() == "n"
    end, "the end", 30000)
    e:request("nvim_eval", "1")
    return (vim.uv.hrtime() - from) / 1e6
end

t.test("start: thousands of messages hold nothing up, and :messages has them", function()
    local many = "for n = 1, 9000 do print('message ' .. n) end"
    local word = "print(('x'):rep(1000000))"
    for name, code in pairs({ ["prints"] = many, ["one long word"] = word, ["words"] = "print(('some words '):rep(90000))" }) do
        for _, later in ipairs({ false, true }) do
            local e = t.start({ columns = 100, lines = 30 })
            local took = busy(e, ":lua " .. (later and ("vim.schedule(function() %s end)"):format(code) or code) .. "<CR>")
            local from = vim.uv.hrtime()
            vim.wait(80)
            e:request("nvim_eval", "1")
            took = took + (vim.uv.hrtime() - from) / 1e6 - 80
            t.note(("%s%s: %.0f ms"):format(name, later and ", not from a command" or "", took))
            assert(took < 250, name .. " held it up for " .. took .. " ms")
            local all = e:lua("return vim.fn.execute('messages')")
            if name == "prints" then
                t.equal(#vim.split(vim.trim(all), "\n"), 9000)
                if later then
                    assert(e:shows("message 9000"), screen(e))
                else
                    assert(e:shows("message 1 "), "a list from its first line\n" .. screen(e))
                    t.equal(e:lua("return { vim.fn.line('$'), vim.fn.getline('$') }"), { 9000, "message 9000" })
                end
                e:type(":messages<CR>", 100)
                assert(e:shows("message 9000"), "the newest\n" .. screen(e))
                t.equal(e:lua("return vim.fn.line('$')"), 9000)
            else
                assert(#all > 900000)
            end
        end
    end
end, { alone = true })

t.test("start: a message each 10 ms while the user types", function()
    local e = t.start({ columns = 100, lines = 30 })
    e:lua("local n = 0 T = vim.uv.new_timer() T:start(10, 10, vim.schedule_wrap(function() n = n + 1 print('tick with some words ' .. n) end))")
    e:type("i")
    local longest, from = 0, vim.uv.hrtime()
    for _ = 1, 150 do
        local at = vim.uv.hrtime()
        e:request("nvim_input", "x")
        e:request("nvim_eval", "1")
        longest = math.max(longest, (vim.uv.hrtime() - at) / 1e6)
        vim.wait(8)
    end
    e:lua("T:stop()")
    t.note(("a key takes at most %.1f ms with a message each 10 ms"):format(longest))
    assert(longest < 50, longest)
    t.equal(#e:lines()[1], 150)
    assert(e:shows("tick with some words"), screen(e))
    assert((vim.uv.hrtime() - from) / 1e6 < 6000)
end, { alone = true })

t.test("start: a tall message nobody asked for is cut, not a list", function()
    local e = t.start({ columns = 60, lines = 14 })
    e:type("i")
    e:lua("vim.defer_fn(function() print(('row\\n'):rep(40)) end, 10)")
    vim.wait(150)
    t.equal(e:mode(), "i")
    assert(e:shows(":messages shows all of it"), screen(e))
    assert(not e:shows("────────────────────────────────────────"), screen(e))
end)

-- The first and the last row of the message box, from 0, and the row of the cursor
local function box(e)
    return e:lua([[
        local win = require("vim._core.ui2").wins.msg
        local config = vim.api.nvim_win_get_config(win)
        if config.hide then
            return { shown = false }
        end
        local first = vim.fn.win_screenpos(win)[1] - 1
        return { shown = true, first = first, last = first + config.height + 1, cursor = vim.fn.screenrow() - 1 }]])
end
local function clear_of_cursor(e, what)
    local at = box(e)
    assert(at.shown, what .. ": a box\n" .. screen(e))
    assert(at.cursor < at.first or at.cursor > at.last, ("%s: the cursor in %d, the box from %d to %d\n%s"):format(what, at.cursor, at.first, at.last, screen(e)))
    return at.first
end

t.test("start: a message never lies on the line that is typed in", function()
    local folder = t.folder({ ["a.txt"] = ("line\n"):rep(90) })
    for _, size in ipairs({ { 45, 16 }, { 80, 24 }, { 100, 41 } }) do
        local e = t.start({ cwd = folder, columns = size[1], lines = size[2] })
        e:type(":e a.txt<CR>")
        for _, rows in ipairs({ 1, 6, 40 }) do
            local say = ("vim.schedule(function() vim.notify(('row\\n'):rep(%d), 4) end)"):format(rows)
            local function check(keys, what)
                e:lua("require('pi.notes').clear()")
                e:type(keys, 40)
                e:lua(say)
                e:settle(60)
                what = ("%d columns, %d rows, %s"):format(size[1], rows, what)
                local first = clear_of_cursor(e, what)
                e:type("<Esc>")
                return first
            end
            assert(check("Go", "at the end") <= 1, "at the top")
            assert(check("ggO", "at the beginning") > 1, "at the bottom")
            for line = 1, size[2] - 1, 3 do
                check("50Gzt" .. (line > 1 and line - 1 .. "j" or ""), "row " .. line)
            end
        end
        -- The cursor comes under it: it goes up, and stays there
        e:lua("require('pi.notes').clear()")
        e:type("gg")
        e:lua("vim.schedule(function() vim.notify('a\\nb\\nc') end)")
        e:settle(60)
        assert(clear_of_cursor(e, "first") > 1)
        e:type("G")
        local top = clear_of_cursor(e, "under it")
        t.equal(top, 0, "at the top")
        e:type("k")
        t.equal(box(e).first, top, "it stays there")
        e:type("gg")
        assert(not box(e).shown, "up under it: it goes")
        e:lua("vim.schedule(function() vim.notify('another') end)")
        e:settle(60)
        assert(clear_of_cursor(e, "the next one") > 1)
        e:stop()
        for _, keys in ipairs({ "G", "GA", "GAmore", "Go", "Gomore<CR>more", "<C-w>s<C-w>jG", "Gzb", "/line<CR>GN" }) do
            e = t.start({ cwd = folder, columns = size[1], lines = size[2] })
            e:type(":e a.txt<CR>gg")
            e:lua("vim.schedule(function() vim.notify('a\\nb\\nc') end)")
            e:settle(60)
            assert(clear_of_cursor(e, "before " .. keys) > 1)
            e:type(keys, 60)
            t.equal(clear_of_cursor(e, "after " .. keys), keys:find("<C-w>s", 1, true) and 1 or 0, keys)
            e:stop()
        end
    end
end)

t.test("start: a message does not cover the finder, a question, the viewer or the help", function()
    local folder = t.folder({ ["a.txt"] = ("line\n"):rep(90), ["sub/b.txt"] = "" })
    -- The rows from the first line with this text to the last
    local function frame(e, from, to)
        local first, last
        for nth, line in ipairs(e:screen()) do
            first = first or (line:find(from, 1, true) and nth - 1)
            last = first and line:find(to, 1, true) and nth - 1 or last
        end
        return assert(first, from .. "\n" .. screen(e)), assert(last, to .. "\n" .. screen(e))
    end
    for _, size in ipairs({ { 45, 16 }, { 45, 38 }, { 80, 24 }, { 80, 43 } }) do
        for _, rows in ipairs({ 1, 9 }) do
            local say = ("vim.schedule(function() vim.notify(('row\\n'):rep(%d) .. 'row') end)"):format(rows)
            for _, case in ipairs({
                { " ff", "Find" }, { ":w new/x.txt<CR>", "question", "n" }, { ":e sub<CR>", "viewer" }, { ":help<CR>", "help" },
            }) do
                local what = ("%d x %d, %d rows, %s"):format(size[1], size[2], rows, case[2])
                local e = t.start({ cwd = folder, columns = size[1], lines = size[2] })
                e:type(":e a.txt<CR>G")
                e:lua(say)
                e:settle(60)
                assert(box(e).shown, what)
                e:type(case[1], 100)
                assert(not box(e).shown, "it goes: " .. what .. "\n" .. screen(e))
                e:lua(say)
                e:settle(100)
                -- As it is drawn, without a redraw of ours
                local drawn = e:lua([[
                    local found = false
                    for row = 1, vim.o.lines do
                        local text = ""
                        for col = 1, vim.o.columns do text = text .. vim.fn.screenstring(row, col) end
                        found = found or text:find("│ row", 1, true) ~= nil
                    end
                    return found]])
                local at = box(e)
                t.equal(drawn, at.shown, "drawn: " .. what)
                if case[2] == "question" then
                    if size[2] == 38 and rows == 1 then
                        assert(at.shown, "there is room: " .. what)
                    end
                    local first, last = frame(e, "Make the folder", "Cancel")
                    if at.shown then
                        assert(at.last < first or at.first > last + 1, what .. "\n" .. screen(e))
                        e:type(case[3], 60)
                    else
                        vim.wait(rows == 9 and size[2] == 16 and 3700 or 0)
                        e:type(case[3], 100)
                        clear_of_cursor(e, "after the answer: " .. what)
                    end
                elseif case[2] == "Find" then
                    assert(at.shown, what)
                    assert(e:shows("a.txt") and at.first > at.cursor + 3, what .. "\n" .. screen(e))
                else
                    clear_of_cursor(e, what)
                end
                e:stop()
            end
        end
    end
end)

t.test("start: a message at the top stands below the strip", function()
    local folder = t.folder({ ["a.txt"] = ("line\n"):rep(60) })
    local e = t.start({ cwd = folder, lines = 24 })
    e:type(":e a.txt<CR>Gomine<Esc>")
    t.write(folder .. "/a.txt", "theirs\n")
    e:wait_for(function()
        return e:shows("Changed on disk")
    end, "the strip", 4000)
    e:type("G")
    e:lua("vim.schedule(function() vim.notify(('row\\n'):rep(6), 4) end)")
    e:settle(80)
    assert(e:shows("Changed on disk"), screen(e))
    t.equal(clear_of_cursor(e, "with a strip"), 1)
end)

t.test("start: what one command prints is a list when the box is too small", function()
    for _, code in ipairs({
        "for i = 1, 50 do print(i) end", "for i = 1, 50 do vim.notify(tostring(i)) end",
        "for i = 1, 50 do print(i) if i % 10 == 0 then vim.wait(60) end end",
    }) do
        local e = t.start({ lines = 24 })
        e:type(":lua " .. code .. "<CR>", 150)
        e:wait_for(function()
            return e:lua("return vim.fn.line('$')") == 50
        end, code, 3000)
        t.equal({ e:lines()[1], e:lines()[50], e:cursor()[1] }, { "1", "50", 1 }, code)
        assert(not box(e).shown)
        e:type("q:lua for i = 1, 5 do print(i) end<CR>", 80)
        assert(box(e).shown and not e:shows("────────────────────────────"), screen(e))
        e:stop()
    end
end)

t.test("start: what fits on a row takes one, with the text further in where there is room", function()
    local e = t.start({ columns = 45, lines = 24 })
    e:lua("vim.cmd.edit('a.txt')")
    for width = 38, 48 do
        e:type((":lua for i = 1, 12 do print(('x'):rep(%d)) end<CR>"):format(width), 80)
        local rows = e:lua("return vim.api.nvim_win_text_height(require('vim._core.ui2').wins.pager, {}).all")
        t.equal(rows, width <= 45 and 12 or 24, width .. " cells")
        e:type("q")
    end
    e:type(":ls<CR>", 80)
    t.equal(e:lua("return vim.api.nvim_win_text_height(require('vim._core.ui2').wins.pager, {}).all"), 1, screen(e))
end)

t.test("start: what a long command says shows while it runs", function()
    local e = t.start({ columns = 60, lines = 14 })
    e:type(":lua for n = 1, 6 do print('step ' .. n) vim.wait(120) end<CR>", 1)
    e:wait_for(function()
        return e:shows("step 2") and not e:shows("step 6")
    end, "a step in between")
end)

t.test("start: a quit is told apart from a death", function()
    local function run(path, finish)
        local e = t.start({ env = { PI_NVIM_QUIT = path } })
        finish(e)
        assert(e:ended(), "it ends")
        return e
    end
    for _, keys in ipairs({ ":q<CR>", ":qa!<CR>", "ZZ", "ZQ", ":cq<CR>" }) do
        local path = t.folder() .. "/quit"
        run(path, function(e) e:request("nvim_input", keys) end)
        t.equal(t.read(path), "", keys)
        t.equal(vim.uv.fs_stat(path).mode % 512, 384, "only for the user")
    end
    for _, signal in ipairs({ "sigterm", "sighup", "sigkill" }) do
        local path = t.folder() .. "/quit"
        run(path, function(e) vim.uv.kill(e.pid, signal) end)
        assert(not t.exists(path), signal)
    end
    local e = run("/nowhere/at/all", function(e) e:request("nvim_input", ":q<CR>") end)
    t.equal({ e.code, vim.trim(table.concat(e.output, "")) }, { 0, "" })
end)

t.test("start: a command that prints 50,000 lines", function()
    local e = t.start({ columns = 60, lines = 14 })
    local took = busy(e, ":!seq 1 50000<CR>")
    t.note(("50,000 lines of a command: %.0f ms"):format(took))
    assert(took < 500, took)
    e:type("", 150)
    local lines = e:lua("return vim.api.nvim_buf_get_lines(require('vim._core.ui2').bufs.pager, 0, -1, false)")
    t.equal({ lines[1], lines[2], lines[3], lines[4] }, { ":!seq 1 50000", "… only the beginning and the end", "1", "2" })
    assert(vim.tbl_contains(lines, "50000", {}))
    t.equal(e:lua("return vim.api.nvim_get_current_buf() == require('vim._core.ui2').bufs.pager"), true, "its keys move in it")
    e:type("G", 60)
    assert(e:shows("50000"), screen(e))
    e:type("q")
    assert(not e:shows("50000"), screen(e))
end, { alone = true })

-- What the list shows: its lines, whether the cursor is in it
local function list(e)
    return e:lua([[
        local ui2 = require("vim._core.ui2")
        local win = ui2.wins.pager
        if not vim.api.nvim_win_is_valid(win) then
            return { shown = false, entered = false, lines = {} } -- closed from inside
        end
        return {
            shown = not vim.api.nvim_win_get_config(win).hide,
            entered = vim.api.nvim_get_current_win() == win,
            long = vim.api.nvim_win_text_height(win, {}).all > vim.api.nvim_win_get_height(win),
            top = vim.fn.line("w0", win),
            lines = vim.api.nvim_buf_get_lines(ui2.bufs.pager, 0, -1, false),
        }]])
end

local LISTS = {
    ":ls", ":reg", ":marks", ":map", ":set all", ":hi", ":digraphs", ":scriptnames", ":au", ":jumps", ":changes",
    ":undolist", ":!seq 1 3", ":!seq 1 90", ":messages", ":verbose set ts?<Bar>ls", ":echo 1<Bar>ls",
}

local function with_lists()
    local folder = t.folder({ ["a.txt"] = ("line\n"):rep(60), ["b.txt"] = "b\n" })
    local e = t.start({ cwd = folder, lines = 24 })
    e:type(":e a.txt<CR>:e b.txt<CR>:b a.txt<CR>ihello<Esc>:echomsg 'one'<CR>:echomsg 'two'<CR>", 60)
    return e
end

for _, close in ipairs({ "q", "<Esc>", "<CR>", "j", "" }) do
    t.test("start: the same list three times says it once, " .. (close == "" and "the next one opened over it" or "closed by " .. close), function()
        local e = with_lists()
        for _, command in ipairs(LISTS) do
            -- j only closes one the cursor is not in
            e:type(command .. "<CR>", 60)
            local first = list(e)
            assert(first.shown, command .. " is a list")
            t.equal(first.entered, first.long or command == ":messages", command .. " is entered when it is long")
            for _ = 1, 2 do
                e:type(first.entered and close == "j" and "jq" or close, 30)
                if close ~= "" then
                    assert(not list(e).shown, close .. " closes " .. command)
                end
                e:type(command .. "<CR>", 60)
                local again = list(e)
                -- :reg, :jumps and, from inside a list, :map have a few more the next time
                assert(#again.lines <= math.max(#first.lines + 3, #first.lines * 1.1), ("%s: %d lines, then %d"):format(command, #first.lines, #again.lines))
                if command ~= ":messages" then
                    t.equal(again.top, 1, command .. " is seen from its beginning")
                end
            end
            e:type(first.entered and "q" or "<Esc>", 30)
        end
    end)
end

t.test("start: a short list after a long one", function()
    local e = with_lists()
    for _, long in ipairs({ ":set all", ":hi", ":digraphs", ":au", ":map", ":!seq 1 90", ":messages" }) do
        for _, close in ipairs({ "q", "" }) do
            e:type(long .. "<CR>", 60)
            e:type(close .. ":ls<CR>", 60)
            local now = list(e)
            t.equal(#vim.tbl_filter(function(line)
                return line:find("%S")
            end, now.lines), 2, ":ls after " .. long)
            assert(e:shows("a.txt") and e:shows("b.txt"), table.concat(e:screen(), "\n"))
            e:type("<Esc>", 30)
        end
    end
end)

t.test("start: a long list is read with the keys, whatever command made it", function()
    local e = with_lists()
    for _, command in ipairs({ ":set all", ":hi", ":digraphs", ":scriptnames", ":au", ":map", ":!seq 1 90" }) do
        e:type(command .. "<CR>", 60)
        assert(list(e).entered, command)
        e:type("G", 40)
        local now = list(e)
        assert(now.shown and now.entered and now.top > 1, command .. " goes down")
        e:type("q", 30)
        assert(not list(e).shown, command)
        assert(e:name():find("a.txt"))
    end
end)

t.test("start: a list that comes by itself does not take the cursor", function()
    local e = with_lists()
    e:lua("vim.defer_fn(function() vim.cmd('hi') end, 100)")
    vim.wait(400)
    assert(not list(e).entered)
    e:lua("vim.defer_fn(function() vim.cmd('!seq 1 90') end, 100)")
    vim.wait(500)
    assert(not list(e).entered)
end)

t.test("start: what one command says stays together", function()
    local e = with_lists()
    e:type(":ls<Bar>echo 'under it'<Bar>ls<CR>", 80)
    local lines = table.concat(list(e).lines, "\n")
    local _, times = lines:gsub("a%.txt", "")
    t.equal(times, 2, lines)
    assert(lines:find("under it"), lines)
    e:type("<Esc>:!echo one; sleep 0.4; echo two; sleep 0.4; echo three<CR>", 1100)
    lines = table.concat(list(e).lines, "\n")
    assert(lines:find("one\ntwo\nthree"), lines)
end)

t.test("start: a file sets no options", function()
    local folder = t.folder({ ["a.txt"] = "one\n\tvim: set tabstop=3 textwidth=7 :\n", [".nvim.lua"] = "vim.g.from_folder = 1", [".exrc"] = "let g:from_folder = 1" })
    for _, late in ipairs({ true, false }) do
        local e = t.start({ cwd = folder, args = not late and { "a.txt" } or nil })
        if late then
            e:type(":e a.txt<CR>:split<CR>:e!<CR>", 60)
        end
        t.equal(e:lua("return { vim.fs.basename(vim.api.nvim_buf_get_name(0)), vim.bo.tabstop == 3, vim.bo.textwidth, vim.bo.modeline, vim.g.from_folder ~= nil }"), { "a.txt", false, 0, false, false })
        e:stop()
    end
end)

t.test("start: another Neovim makes the same folders in the same moment", function()
    local folder = t.folder({ ["a.txt"] = "one\n" })
    -- Every folder is there just before mkdir() gets to it
    local race = "lua local make = vim.fn.mkdir; vim.fn.mkdir = function(...) make(...) error('Vim:E739: Cannot create directory: file already exists') end"
    local e = t.start({ cwd = folder, args = { "--cmd", race, "a.txt" }, env = { PI_NVIM_STATE = t.folder() .. "/new" } })
    local state = e:lua("return require('pi.env').state")
    assert(type(state) == "string", "the state folder is used")
    t.equal(e:lua("return { vim.o.backupdir, vim.o.directory, vim.o.spellfile }"), { state .. "/backup", state .. "/swap", state .. "/spell.utf-8.add" })
    e:type("omine<Esc>", 600)
    t.equal(#vim.fn.glob(state .. "/rescued/*/*.txt", true, true), 1, "the copy of unsaved text")
    t.equal(e:lua("return vim.fn.execute('messages')"):match("E739"), nil)
    e:stop()
end)
