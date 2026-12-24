-- Files that change on disk, unsaved text that must not be lost.
local t = require("lib")

local function changed_file(options)
    local folder = t.folder({ ["a.txt"] = "one\ntwo\nthree\n" })
    local e = t.start(vim.tbl_extend("force", { cwd = folder }, options or {}))
    e:type(":e a.txt<CR>")
    return e, folder .. "/a.txt"
end

-- options.now: without waiting until the clock gets to it
local function conflict(options)
    local e, path = changed_file(options)
    e:type("omine<Esc>")
    t.write(path, "one\nTWO\nthree\nfour\n")
    if options and options.now then
        e:look()
    end
    e:wait_for(function()
        return e:shows("Changed on disk")
    end, "the strip")
    return e, path
end

t.test("disk: a clean file follows silently", function()
    local lines = {}
    for n = 1, 100 do
        lines[n] = "line " .. n
    end
    local folder = t.folder({ ["a.txt"] = table.concat(lines, "\n") .. "\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a.txt<CR>50Gzz")
    local top = e:lua("return vim.fn.line('w0')")
    local start = vim.uv.hrtime()
    t.write(folder .. "/a.txt", "new\nnew\n" .. table.concat(lines, "\n") .. "\n")
    e:wait_for(function()
        return e:lines()[1] == "new"
    end, "the reload")
    t.note(("reloaded after %d ms"):format((vim.uv.hrtime() - start) / 1e6))
    assert((vim.uv.hrtime() - start) / 1e6 < 1200)
    t.equal(e:request("nvim_get_current_line"), "line 50", "the cursor stays on its line")
    t.equal(e:lua("return vim.fn.line('w0')"), top + 2, "and the view too")
    assert(not e:shows("Changed") and not e:lua("return vim.bo.modified"))
    e:type("u")
    t.equal(e:lines()[1], "line 1", "u goes back past it")
end)

t.test("disk: a hidden file follows too, and no page means no looking", function()
    local e, path = changed_file()
    e:type(":enew<CR>")
    t.write(path, "other\n")
    e:wait_for(function()
        return e:lua("return vim.fn.getbufline('a.txt', 1)[1]") == "other"
    end, "the reload", 5000)
    e:detach()
    vim.wait(800)
    t.write(path, "while away\n")
    vim.wait(1600)
    t.equal(e:lua("return vim.fn.getbufline('a.txt', 1)[1]"), "other")
    e:attach({})
    e:wait_for(function()
        return e:lua("return vim.fn.getbufline('a.txt', 1)[1]") == "while away"
    end, "catching up")
end)

t.test("disk: Reload", function()
    local e, path = conflict()
    e:type(" dr", 60)
    t.equal(e:lines(), { "one", "TWO", "three", "four" })
    assert(not e:shows("Changed on disk"))
    e:type("ox<Esc>:w<CR>")
    assert(not e:blocked())
    assert(t.read(path):find("x"))
end)

t.test("disk: Keep mine", function()
    local e, path = conflict()
    e:type(" dk", 60)
    assert(not e:shows("Changed on disk"))
    vim.wait(900)
    assert(not e:shows("Changed on disk"), "it does not come back by itself")
    e:type(":w<CR>", 60)
    assert(not e:blocked())
    t.equal(t.read(path), "one\nmine\ntwo\nthree\n")
end)

t.test("disk: Diff", function()
    local e = conflict({ columns = 120 })
    e:type(" dd", 100)
    t.equal(e:lua("return { vim.fn.tabpagenr('$'), vim.fn.winnr('$'), vim.wo.diff }"), { 2, 2, true })
    assert(e:shows("TWO") and e:shows("mine") and e:shows("a.txt on disk"))
    e:type(" dd", 60)
    t.equal(e:lua("return { vim.fn.tabpagenr('$'), vim.fn.winnr('$'), vim.wo.diff }"), { 1, 1, false })
    assert(e:shows("Changed on disk"))
end)

t.test("disk: the strip's buttons by mouse", function()
    local e = conflict()
    local col = vim.fn.strdisplaywidth((e:screen()[1]:match("^(.*)Reload")))
    e:request("nvim_input_mouse", "left", "press", "", 0, 0, col + 1)
    e:request("nvim_input_mouse", "left", "release", "", 0, 0, col + 1)
    e:type("", 80)
    t.equal(e:lines()[2], "TWO")
end)

t.test("disk: :w asks before it overwrites", function()
    local e, path = conflict()
    e:request("nvim_input", ":w<CR>")
    e:wait_for(e.blocked, "a question")
    assert(e:shows("Overwrite a.txt?"))
    e:type("n")
    assert(t.read(path):find("TWO"))
    e:request("nvim_input", ":w<CR>")
    e:wait_for(e.blocked, "a question")
    e:type("o", 60)
    t.equal(t.read(path), "one\nmine\ntwo\nthree\n")
    assert(not e:shows("Changed on disk") and not e:lua("return vim.bo.modified"))
end)

t.test("disk: a change that is the same as mine is no conflict", function()
    local e, path = changed_file()
    e:type("ddix<Esc>")
    t.write(path, table.concat(e:lines(), "\n") .. "\n")
    e:wait_for(function()
        return not e:lua("return vim.bo.modified")
    end, "clean again")
    assert(not e:shows("Changed on disk"))
end)

t.test("disk: a deleted file is said, and :w writes it again", function()
    local e, path = changed_file()
    vim.fn.delete(path)
    e:wait_for(function()
        return e:shows("Deleted on disk")
    end, "the strip")
    t.equal(e:lines(), { "one", "two", "three" }, "the text stays")
    e:type(":w<CR>", 60)
    t.equal(t.read(path), "one\ntwo\nthree\n")
    assert(not e:shows("Deleted on disk"))
end)

for _, signal in ipairs({ "sigterm", "sighup", "sigkill" }) do
    t.test("disk: unsaved text is rescued after " .. signal, function()
        local e, path = changed_file()
        e:type("omine<Esc>:enew<CR>ino name<Esc>")
        vim.wait(700) -- a copy is made shortly after a change
        vim.uv.kill(e.pid, signal)
        assert(e:ended(), "it ends")
        t.equal(t.read(path), "one\ntwo\nthree\n", "the file itself is not touched")
        local again = t.start({ cwd = e.cwd, home = e.home })
        assert(again:shows(":Rescued"), "the start screen says so\n" .. table.concat(again:screen(), "\n"))
        again:type(":Rescued<CR>", 80)
        local texts = again:lua([[return vim.tbl_map(function(b) return table.concat(vim.api.nvim_buf_get_lines(b, 0, -1, false), "\n") end,
            vim.tbl_filter(function(b) return vim.bo[b].modified end, vim.api.nvim_list_bufs()))]])
        table.sort(texts)
        t.equal(texts, { "no name", "one\nmine\ntwo\nthree" })
        t.equal(again:lua("return #require('pi.rescue').list()"), 0)
    end)
end

t.test("disk: copies for the rescue go away with a save, an undo and a quit", function()
    local e, path = changed_file()
    local function copies()
        return #vim.fn.globpath(e.state .. "/rescued", "*/*", true, true)
    end
    e:type("omine<Esc>", 700)
    t.equal(copies(), 2, "the text and the list of texts")
    e:type(":w<CR>", 700)
    t.equal(copies(), 0)
    e:type("x", 700)
    t.equal(copies(), 2)
    e:type("u", 700)
    t.equal(copies(), 0)
    e:type("x", 700)
    e:request("nvim_input", ":q!<CR>")
    assert(e:ended())
    t.equal(copies(), 0)
end)

t.test("disk: a change in the last moment is asked about too, by us", function()
    local e, path = changed_file()
    e:type("omine<Esc>")
    t.write(path, "one\nTWO\n")
    e:request("nvim_input", ":w<CR>")
    e:wait_for(e.blocked, "a question")
    assert(e:shows("Overwrite a.txt?"), table.concat(e:screen(), "\n"))
    e:type("n")
    t.equal(t.read(path), "one\nTWO\n")
    e:request("nvim_input", ":wq<CR>")
    e:wait_for(e.blocked, "a question")
    e:type("n")
    assert(e.code == nil and e:lua("return vim.bo.modified"), "a cancelled :wq stays")
end)

t.test("disk: the other ways to write", function()
    local e, path = changed_file()
    local folder = vim.fs.dirname(path)
    e:type(":1,2w part.txt<CR>")
    t.equal(t.read(folder .. "/part.txt"), "one\ntwo\n")
    e:type(":w copy.txt<CR>")
    t.equal({ t.read(folder .. "/copy.txt"), e:name() }, { "one\ntwo\nthree\n", path })
    e:type("x:w copy.txt<CR>")
    t.equal(t.read(folder .. "/copy.txt"), "one\ntwo\nthree\n", "not over another file")
    e:type(":w >> part.txt<CR>")
    t.equal(t.read(folder .. "/part.txt"), "one\ntwo\nne\ntwo\nthree\n")
    t.equal(t.read(path), "one\ntwo\nthree\n")
    e:type(":saveas new.txt<CR>")
    t.equal({ t.read(folder .. "/new.txt"), e:name(), e:lua("return vim.bo.modified") }, { "ne\ntwo\nthree\n", folder .. "/new.txt", false })
    e:type("x:wa<CR>")
    t.equal(t.read(folder .. "/new.txt"), "e\ntwo\nthree\n")
    e:type(":enew<CR>iq<Esc>:w fresh.txt<CR>A!<Esc>:up<CR>")
    t.equal(t.read(folder .. "/fresh.txt"), "q!\n")
    assert(not e:blocked())
end)

t.test("disk: a folder that is missing is asked about", function()
    local folder = t.folder({ ["a.txt"] = "one\ntwo\n", ["file"] = "f\n", ["shut/x"] = "x\n" })
    local e = t.start({ cwd = folder })
    local function screen()
        return table.concat(e:screen(), "\n")
    end
    for nth, case in ipairs({
        { ":e NEW/x.txt<CR>iq<Esc>:w<CR>", "q\n" },
        { ":enew<CR>iq<Esc>:w NEW/x.txt<CR>", "q\n" },
        { ":e a.txt<CR>:w NEW/x.txt<CR>", "one\ntwo\n" },
        { ":e a.txt<CR>:2w NEW/x.txt<CR>", "two\n" },
        { ":e a.txt<CR>:w! >> NEW/x.txt<CR>", "one\ntwo\n" },
        { ":e a.txt<CR>:w ++ff=dos NEW/x.txt<CR>", "one\r\ntwo\r\n" },
        { ":e a.txt<CR>:saveas NEW/x.txt<CR>", "one\ntwo\n" },
    }) do
        for _, answer in ipairs({ "n", "m" }) do
            local new = "new-" .. nth .. answer
            e:type(case[1]:gsub("NEW", new), 60)
            assert(e:shows("Make the folder " .. new .. "?") and e:shows("Make and save"), case[1] .. "\n" .. screen())
            e:type(answer, 60)
            assert(not e:shows("Error") and not e:shows("stack traceback") and not e:blocked(), screen())
            t.equal(t.read(folder .. "/" .. new .. "/x.txt"), answer == "m" and case[2] or nil, case[1])
            t.equal(t.exists(folder .. "/" .. new), answer == "m")
            if answer == "n" then
                assert(e:shows("Not saved"), screen())
            end
            e:type(":enew!<CR>:silent! %bwipeout!<CR>")
        end
    end
    -- :wq to another name does not quit when it is not written
    e:type(":e a.txt<CR>:wq new-q/x.txt<CR>n", 100)
    assert(vim.uv.kill(e.pid, 0) == 0 and not e:lua("return vim.bo.modified"), screen())
    -- What no answer would help is no question
    vim.uv.fs_chmod(folder .. "/shut", 320)
    for _, case in ipairs({
        { "file/x.txt", "part of its path is a file" }, { "shut/new/x.txt", "no permission to write in this folder" },
        { "shut/y.txt", "no permission to write in this folder" }, { ("n"):rep(300), "its name is too long" },
    }) do
        for _, keys in ipairs({ ":e a.txt<CR>:w %s<CR>", ":e a.txt<CR>:1w %s<CR>", ":e %s<CR>iq<Esc>:w<CR>" }) do
            if keys:find("^:e %%s") and (case[1]:find("^file/") or #case[1] > 200) then
                break -- opened read-only
            end
            e:type(keys:format(case[1]), 80)
            assert(e:shows("is not saved: ") and not e:shows("Make the folder") and not e:shows("stack traceback"), case[1] .. "\n" .. screen())
            local said = e:lua("return vim.fn.execute('messages')"):gsub("\n", " ")
            assert(said:find(case[2], 1, true), said:sub(-200))
            e:type(":enew!<CR>:silent! %bwipeout!<CR>")
        end
    end
    vim.uv.fs_chmod(folder .. "/shut", 448)
end)

-- Types `keys`, waits for the copy and kills that Neovim
local function killed_after(e, keys)
    e:type(keys, 700)
    vim.uv.kill(e.pid, "sigkill")
    assert(e:ended(), "it ends")
    return t.start({ cwd = e.cwd, home = e.home })
end
local function text(e)
    return table.concat(e:lines(), "\n")
end
local function offered(e)
    return e:lua("return #require('pi.rescue').list()")
end

t.test("disk: two rescued copies of a file, and text unsaved here, are all kept", function()
    local e, path = changed_file()
    e = killed_after(e, "ofirst<Esc>")
    e = killed_after(e, ":e a.txt<CR>osecond<Esc>")
    assert(e:shows("unsaved a.txt") and not e:shows("and 1 more"), "one file, once")
    e:type(":e a.txt<CR>ohere<Esc>")
    e:type(":Rescued<CR>", 100)
    t.equal(text(e), "one\nsecond\ntwo\nthree")
    assert(e:shows("u shows earlier versions"), table.concat(e:screen(), "\n"))
    t.equal(offered(e), 0)
    -- Killed again before the user looked: still nothing is lost
    e = killed_after(e, "")
    t.equal(offered(e), 3)
    e:type(":Rescued<CR>", 100)
    local seen = { text(e) }
    for nth = 2, 4 do
        e:type("u")
        seen[nth] = text(e)
    end
    t.equal(seen[1], "one\nsecond\ntwo\nthree")
    t.equal(seen[4], "one\ntwo\nthree")
    table.sort(seen)
    t.equal(seen, { "one\nfirst\ntwo\nthree", "one\nhere\ntwo\nthree", "one\nsecond\ntwo\nthree", "one\ntwo\nthree" })
    t.equal(t.read(path), "one\ntwo\nthree\n")
    e:type("<C-r><C-r><C-r>:w<CR>", 700)
    t.equal(#vim.fn.globpath(e.state .. "/rescued", "*/*", true, true), 0, "a save clears them all")
end)

t.test("disk: a copy that cannot be brought back stays, and stops no other", function()
    local e, path = changed_file()
    e = killed_after(e, "omine<Esc>:e gone.txt<CR>iother<Esc>")
    vim.fn.mkdir(vim.fs.dirname(path) .. "/gone.txt")
    e:type(":Rescued<CR>", 100)
    assert(e:shows("Could not bring back gone.txt"), table.concat(e:screen(), "\n"))
    t.equal(e:lua("return vim.fn.getbufline('a.txt', 1, '$')"), { "one", "mine", "two", "three" })
    t.equal(offered(e), 1)
    vim.fn.delete(vim.fs.dirname(path) .. "/gone.txt", "d")
    e:type(":Rescued<CR>", 100)
    t.equal(text(e), "other")
    t.equal(offered(e), 0)
end)

t.test("disk: the same text twice is one version", function()
    local e = changed_file()
    e = killed_after(e, "osame<Esc>")
    e = killed_after(e, ":e a.txt<CR>osame<Esc>")
    e:type(":Rescued<CR>", 100)
    assert(not e:shows("earlier versions"))
    e:type("u")
    t.equal(text(e), "one\ntwo\nthree")
    t.equal(offered(e), 0)
end)

t.test("disk: a diff with one side closed is no diff any more", function()
    local ways = { ":q<CR>", "<C-w>c", "<C-w>o", ":only<CR>", ":tabclose<CR>", ":enew<CR>", "<C-w>T", "<C-w>w:q<CR>", "<C-w>w:bd<CR>", "<C-w>w<C-w>o" }
    for _, way in ipairs(ways) do
        local e = conflict({ now = true })
        e:type(" dd", 80)
        t.equal(e:lua("return vim.fn.tabpagenr('$')"), 2)
        e:type(way, 120)
        t.equal(e:lua([[
            local diffs = 0
            for _, win in ipairs(vim.api.nvim_list_wins()) do diffs = diffs + (vim.wo[win].diff and 1 or 0) end
            return { diffs, vim.iter(vim.api.nvim_list_bufs()):any(function(b) return vim.b[b].pi_disk_of ~= nil end) }
        ]]), { 0, false }, way)
        t.equal(e:lua("return vim.fn.getbufline('a.txt', 1, '$')"), { "one", "mine", "two", "three" }, way)
    end
    local e = conflict()
    e:type(" dd:bd!<CR>", 120)
    t.equal(e:lua("return { vim.fn.tabpagenr('$'), vim.fn.winnr('$') }"), { 1, 1 })
end)

t.test("disk: no strip is ever cut off", function()
    local folder = t.folder({ ["a.txt"] = "first\n" })
    local path = folder .. "/a.txt"
    local e = t.start({ cwd = folder, columns = 100 })
    e:type(":e a.txt<CR>omine<Esc>")
    local function check(first, last)
        for width = 30, 100 do
            local seen = e:lua([[
                local width = ...
                local strip = require("pi.disk").strip(vim.fn.bufnr("a.txt"), width)
                return { vim.api.nvim_eval_statusline((strip:gsub("%%=", "")), { maxwidth = 1000 }).width, vim.api.nvim_eval_statusline(strip, { maxwidth = width, use_winbar = true }).str }
            ]], width)
            local what = width .. ": " .. seen[2]
            assert(seen[1] <= width and vim.startswith(seen[2], " " .. first), what)
            assert(not last or seen[2]:find(last), what)
        end
    end
    t.write(path, "theirs\n")
    e:wait_for(function() return e:shows("Changed on disk") end, "changed")
    check("Changed", "Keep")
    e:type(" dd", 200)
    check("Changed", "Close.*Reload.*Keep")
    e:type(" dd", 200)
    os.remove(path)
    e:wait_for(function() return e:shows("Deleted on disk") end, "deleted")
    check("Deleted", "Keep")
    e:resize(46, 20)
    vim.wait(100)
    assert(e:shows(" Deleted on disk"), table.concat(e:screen(), "\n"))
    vim.uv.fs_mkdir(path, 493)
    e:wait_for(function() return e:shows("Now a folder") end, "a folder")
    check("Now a folder")
    e:lua("local state = require('pi.disk').state(vim.fn.bufnr('a.txt')) state.conflict = 'failed' state.reason = 'The system does not let anyone write there'")
    check("Not saved  The system")
end)

t.test("disk: why a link or a read-only file is not written", function()
    local folder = t.folder({ ["a.txt"] = "a\n", ["ro.txt"] = "ro\n", ["shut/a.txt"] = "a\n" })
    vim.uv.fs_symlink("missing/x", folder .. "/link")
    vim.uv.fs_symlink("link", folder .. "/second")
    vim.uv.fs_symlink("loop", folder .. "/loop")
    vim.uv.fs_symlink("a.txt/x", folder .. "/through")
    vim.uv.fs_symlink("shut/new", folder .. "/shut-link")
    vim.uv.fs_chmod(folder .. "/ro.txt", 292)
    vim.uv.fs_chmod(folder .. "/shut", 365)
    for _, case in ipairs({
        { "link", "it is a link into a folder that is missing" },
        { "second", "it is a link into a folder that is missing" },
        { "loop", "its links lead in a circle" },
        { "through", "it is a link through a file, not a folder" },
        { "shut-link", "no permission" },
    }) do
        for _, keys in ipairs({ ":e %s<CR>:w!<CR>", ":e a.txt<CR>:w %s<CR>" }) do
            local e = t.start({ cwd = folder, columns = 100 })
            e:type(keys:format(case[1]), 100)
            assert(e:shows(case[2]), keys .. case[1] .. "\n" .. table.concat(e:screen(), "\n"))
            e:stop()
        end
    end
    for _, keys in ipairs({ ":w", ":wq", ":x", ":up", ":wa" }) do
        local e = t.start({ cwd = folder, columns = 100 })
        e:type(":e ro.txt<CR>omine<Esc>" .. keys .. "<CR>", 100)
        assert(e:shows("This file is read-only. :w! writes it anyway") and not e:shows("E45"), keys .. table.concat(e:screen(), "\n"))
        e:stop()
    end
    vim.uv.fs_chmod(folder .. "/shut", 493)
    t.equal(t.read(folder .. "/ro.txt"), "ro\n")
end)

t.test("disk: no raw words when a file cannot be there, or is there already", function()
    local folder = t.folder({ ["a.txt"] = "a\n", ["b.txt"] = "b\n", ["sub/x"] = "", ["shut.txt"] = "" })
    vim.uv.fs_chmod(folder .. "/shut.txt", 0)
    for _, case in ipairs({
        { ":e a.txt/x.txt<CR>", "x.txt cannot be there: part of its path is a file, not a folder" },
        { ":e a.txt/x.txt<CR>omine<Esc>:w<CR>", "x.txt is not saved: part of its path is a file, not a folder" },
        { ":e " .. ("n"):rep(300) .. "<CR>", "This name is too long for a file" },
        { ":e " .. ("n"):rep(300) .. "<CR>omine<Esc>:w<CR>", "is not saved: its name is too long" },
        { ":e a.txt<CR>:w sub<CR>", "sub is a folder. :w with another name saves the text" },
        { ":e a.txt<CR>:w! sub<CR>", "sub is not saved: a folder has this name" },
        { ":e a.txt<CR>:w b.txt<CR>", "Another file has this name already. :w! with the name writes over it" },
        { ":e a.txt<CR>:sav b.txt<CR>", "Another file has this name already. :w! with the name writes over it" },
        { ":e shut.txt<CR>", "No permission to read shut.txt" },
        { ":e shut.txt<CR>omine<Esc>:w<CR>", "This file is read-only and can't be read. :w! asks first" },
    }) do
        local e = t.start({ cwd = folder, columns = 100 })
        e:type(case[1], 100)
        local seen = table.concat(e:screen(), "\n")
        assert(e:shows(case[2]), case[1]:sub(-60) .. "\n" .. seen)
        assert(not seen:find("E%d+:") and not seen:find("Permission Denied") and not seen:find("W10"), case[1]:sub(-60) .. "\n" .. seen)
        assert(not e:blocked())
        e:stop()
    end
    t.equal({ t.read(folder .. "/a.txt"), t.read(folder .. "/b.txt") }, { "a\n", "b\n" })
end)
