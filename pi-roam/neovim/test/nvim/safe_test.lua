-- Nothing the user wrote is lost: names that change places, disks that are full, encodings
-- without a letter, and every way to write compared with a plain Neovim.
local t = require("lib")
local uv = vim.uv

local function sorted_lines(e)
    local lines = e:lines()
    return vim.tbl_filter(function(line)
        return line ~= "../"
    end, lines), lines[1] == "../" and 1 or 0
end

local function go(e, entry)
    e:request("nvim_win_set_cursor", 0, { vim.fn.index(e:lines(), entry) + 1, 0 })
end

-- Every open file: its name, whether it is unsaved, its text
local function open_files(e)
    return e:lua([[
        local found = {}
        for _, buf in ipairs(vim.api.nvim_list_bufs()) do
            local name = vim.api.nvim_buf_get_name(buf)
            if name ~= "" and vim.api.nvim_buf_is_loaded(buf) and require("pi.util").is_file(buf) then
                found[#found + 1] = { buf = buf, name = name, modified = vim.bo[buf].modified,
                    text = table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), "\n") .. "\n" }
            end
        end
        return found]])
end

-- files, open: names to open; names: { old = new }, gone: names to delete;
-- after: { file = the file whose text it has now }
local CASES = {
    swap = { files = { "a", "b" }, names = { a = "b", b = "a" }, after = { a = "b", b = "a" } },
    circle = { files = { "a", "b", "c" }, names = { a = "b", b = "c", c = "a" }, after = { b = "a", c = "b", a = "c" } },
    chain = { files = { "a", "b" }, names = { a = "b", b = "c" }, after = { b = "a", c = "b" } },
    deleted = { files = { "a", "b" }, names = { a = "b" }, gone = { "b" }, after = { b = "a" }, left = "b" },
    case = { files = { "a" }, names = { a = "A" }, after = { A = "a" } },
    folder = { files = { "d/x", "d/e/y" }, names = { ["d/"] = "f/" }, after = { ["f/x"] = "d/x", ["f/e/y"] = "d/e/y" } },
    folders = { files = { "d/x", "e/x" }, names = { ["d/"] = "e/", ["e/"] = "d/" }, after = { ["e/x"] = "d/x", ["d/x"] = "e/x" } },
}

local function rename(case, unsaved, through_link)
    local texts, files = {}, {}
    for _, name in ipairs(case.files) do
        texts[name] = "text of " .. name .. "\n"
        files["real/" .. name] = texts[name]
    end
    local top = t.folder(files)
    uv.fs_symlink(top .. "/real", top .. "/link")
    local folder = top .. "/real"
    local e = t.start({ cwd = top })
    local way = through_link and "link/" or "real/"
    for _, name in ipairs(case.files) do
        e:type(":e " .. way .. name .. "<CR>")
        if unsaved then
            e:type("Gomine " .. name .. "<Esc>")
        end
    end
    e:type(":e " .. way .. "<CR>", 80)
    local lines, above = sorted_lines(e)
    for nth, line in ipairs(lines) do
        if case.names[line] then
            e:request("nvim_win_set_cursor", 0, { nth + above, 0 })
            e:type("cc" .. case.names[line] .. "<Esc>")
        end
    end
    for _, name in ipairs(case.gone or {}) do
        e:request("nvim_win_set_cursor", 0, { vim.fn.index(lines, name) + 1 + above, 0 })
        e:type("dd")
    end
    e:type(":w<CR>", 200)
    if e:blocked() then
        e:type("y", 300)
    end
    assert(not e:blocked(), "it is done")
    vim.wait(100)
    local disk = {}
    for name, old in pairs(case.after) do
        disk[name] = texts[old]
        t.equal(t.read(folder .. "/" .. name), texts[old], "the renaming of " .. old)
    end
    local seen = 0
    for _, file in ipairs(open_files(e)) do
        local real = vim.fs.normalize(uv.fs_realpath(vim.fs.dirname(file.name)) or "gone") .. "/" .. vim.fs.basename(file.name)
        local name = real:sub(#uv.fs_realpath(folder) + 2)
        if case.after[name] then
            seen = seen + 1
            local mine = unsaved and "mine " .. case.after[name] .. "\n" or ""
            t.equal(file.text, disk[name] .. mine, "the text of the buffer " .. name)
            t.equal(file.modified, unsaved)
        else
            assert(case.left and unsaved, "no buffer has a name without a file: " .. name)
            t.equal(file.text, texts[case.left] .. "mine " .. case.left .. "\n")
            assert(file.modified)
        end
    end
    t.equal(seen, vim.tbl_count(case.after), "every file is still open")
    -- Written, each to its own file
    for name, old in pairs(case.after) do
        e:type(":e " .. way .. name .. "<CR>", 60)
        e:type("Golater<Esc>:w<CR>", 120)
        assert(not e:blocked(), "nothing is asked")
        disk[name] = disk[name] .. (unsaved and "mine " .. old .. "\n" or "") .. "later\n"
        t.equal(e:lua("return vim.bo.modified"), false, "it is saved")
        for each, text in pairs(disk) do
            t.equal(t.read(folder .. "/" .. each), text, "on disk after writing " .. name .. ": " .. each)
        end
    end
    e:stop()
end

for name, case in vim.spairs(CASES) do
    t.test("safe: names change places: " .. name, function()
        for _, unsaved in ipairs({ false, true }) do
            for _, through_link in ipairs({ false, true }) do
                local ok, problem = pcall(rename, case, unsaved, through_link)
                assert(ok, ("%s, %s: %s"):format(unsaved and "unsaved" or "clean", through_link and "through a link" or "plain", problem))
            end
        end
    end)
end

t.test("safe: a file changed from outside just before it is renamed", function()
    local folder = t.folder({ a = "one\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a<CR>omine<Esc>-ccb<Esc>")
    e:detach()
    t.write(folder .. "/a", "from outside\n")
    e:attach({})
    e:type(":w<CR>", 150)
    e:type(":e b<CR>:w<CR>", 150)
    assert(e:blocked(), "it asks before it writes over it")
    e:type("n")
    t.equal(t.read(folder .. "/b"), "from outside\n")
end)

t.test("safe: a full disk", function()
    if vim.fn.has("mac") == 0 then
        return t.note("not on this system: hdiutil makes the small disk")
    end
    local top = t.folder({})
    local image, mount = top .. "/small.dmg", top .. "/small"
    vim.fn.mkdir(mount)
    vim.fn.system({ "hdiutil", "create", "-size", "2m", "-fs", "HFS+", "-volname", "small", "-quiet", image })
    vim.fn.system({ "hdiutil", "attach", image, "-mountpoint", mount, "-nobrowse", "-quiet" })
    assert(vim.v.shell_error == 0, "the small disk")
    local ok, problem = pcall(function()
        local text = ("0123456789abcde\n"):rep(10000)
        t.write(mount .. "/a.txt", text)
        local e = t.start({ cwd = mount })
        e:type(":e a.txt<CR>", 100)
        local fill = io.open(mount .. "/fill", "wb")
        for _ = 1, 4096 do
            if not fill:write(("x"):rep(1024)) or not fill:flush() then
                break
            end
        end
        fill:close()
        e:type("ggVGy6p", 100)
        e:type(":w<CR>", 600)
        assert(e:lua("return vim.bo.modified"), "it is not saved")
        t.equal(#(t.read(mount .. "/a.txt") or ""), #text, "the file on disk is whole")
        t.equal(t.read(mount .. "/a.txt") == text, true)
        assert(e:shows("Not saved") and e:shows("The disk is full"), table.concat(e:screen(), "\n"))
        vim.wait(1600)
        assert(not e:shows("Changed on disk") and not e:shows("Reload"), table.concat(e:screen(), "\n"))
        -- Somebody else takes the room before the old text is back
        e:lua("REAL = io.open io.open = function(path, how) if how == 'wb' and path:find('a.txt$') then return nil end return REAL(path, how) end")
        e:type(":w<CR>", 600)
        e:lua("io.open = REAL")
        assert(#t.read(mount .. "/a.txt") ~= #text, "damaged")
        vim.wait(1600)
        assert(e:shows("Not saved") and not e:shows("Changed on disk") and not e:shows("Reload"), table.concat(e:screen(), "\n"))
        os.remove(mount .. "/fill")
        e:type(":w<CR>", 600)
        assert(not e:blocked())
        t.equal(e:lua("return vim.bo.modified"), false)
        t.equal(#t.read(mount .. "/a.txt"), 7 * #text)
        assert(not e:shows("Not saved"))
        e:stop()
    end)
    vim.fn.system({ "hdiutil", "detach", mount, "-force", "-quiet" })
    assert(ok, problem)
end)

-- Every way to write ---------------------------------------------------------------

local TEXTS = {
    plain = "one\ntwo\nthree\nfour\n",
    crlf = "one\r\ntwo\r\nthree\r\nfour\r\n",
    latin1 = "gr\252n\ntwo\nthree\nfour\n",
    utf16 = "\255\254o\0n\0e\0\n\0t\0w\0o\0\n\0c\0\n\0d\0\n\0",
    ["no line end"] = "one\ntwo\nthree\nfour",
    empty = "",
}
local WAYS = {
    ":w<CR>", ":w!<CR>", ":up<CR>", ":wa<CR>", ":wq<CR>", ":x<CR>", "ZZ", ":wqa<CR>", ":xa<CR>",
    ":w other<CR>", ":w! there<CR>", ":w there<CR>", ":saveas other<CR>", ":saveas! there<CR>", ":w >> there<CR>",
    ":1,2w other<CR>", ":1,2w! there<CR>", ":1,2w!<CR>", ":w !cat > piped<CR>", ":file new<CR>:w<CR>", ":w >><CR>",
}

local function files_of(folder)
    local found = {}
    for name in vim.fs.dir(folder) do
        local stat = uv.fs_lstat(folder .. "/" .. name)
        found[name] = { text = t.read(folder .. "/" .. name) or "unreadable", type = stat.type, mode = stat.mode, links = stat.nlink }
    end
    return found
end

local function written(way, kind, text, edited, plain)
    local folder = t.folder({ ["there"] = "was there\n" })
    local path = folder .. "/a.txt"
    if kind == "symlink" then
        t.write(folder .. "/target", text)
        uv.fs_symlink("target", path)
    elseif kind ~= "new" then
        t.write(path, text)
    end
    if kind == "hard link" then
        uv.fs_link(path, folder .. "/second")
    elseif kind == "executable" then
        uv.fs_chmod(path, 493)
    elseif kind == "read-only" then
        uv.fs_chmod(path, 292)
    elseif kind == "no permission" then
        uv.fs_chmod(path, 0)
    end
    local e = t.start(plain and { cwd = folder, clean = true } or { cwd = folder })
    e:type(":e a.txt<CR>", 40)
    if edited then
        e:type("Onew<Esc>", 20)
    end
    pcall(e.type, e, way, 60)
    vim.wait(100, function()
        return e.code ~= nil
    end)
    local ended = e.code ~= nil
    local modified, name
    if not ended then
        if e:blocked() and plain then
            e:type("<CR>", 30) -- its message is too long for one line
        end
        if e:blocked() and not plain and kind == "no permission" and e:shows("Overwrite a.txt?") then
            e:type("o", 60) -- ours asks before it writes over what nobody could read
        end
        if e:blocked() then
            modified = "asks"
        else
            modified, name = e:lua("return vim.bo.modified"), vim.fs.basename(e:name())
        end
    end
    e:stop()
    if kind == "no permission" then
        uv.fs_chmod(path, 420)
    end
    return { files = files_of(folder), ended = ended, modified = modified, name = name }
end

local function compare(kinds, ways, states)
    local different = {}
    for _, kind in ipairs(kinds) do
        for _, way in ipairs(ways) do
            for _, edited in ipairs(states) do
                local text = TEXTS[kind] or TEXTS.plain
                local ours, plain = written(way, kind, text, edited), written(way, kind, text, edited, true)
                if not vim.deep_equal(ours, plain) then
                    different[#different + 1] = ("%s, %s, %s\nours %s\nplain %s"):format(kind, way, edited and "edited" or "not edited", vim.inspect(ours), vim.inspect(plain))
                end
            end
        end
    end
    t.note(#different .. " different")
    assert(#different == 0, table.concat(different, "\n"))
end

t.test("safe: every way to write does what a plain Neovim does", function()
    compare({ "plain" }, WAYS, { true, false })
end)

for _, kind in ipairs({ "crlf", "latin1", "utf16", "no line end", "empty", "symlink", "hard link", "executable", "read-only", "no permission", "new" }) do
    t.test("safe: written as a plain Neovim writes it: " .. kind, function()
        compare({ kind }, { ":w<CR>", ":w!<CR>", ":wq<CR>", ":w other<CR>", ":saveas other<CR>", ":1,2w!<CR>" }, { true })
        compare({ kind }, { ":w<CR>" }, { false })
    end)
end

t.test("safe: ending with another file unsaved names that file", function()
    local folder = t.folder({ a = "a\n", b = "b\n" })
    for _, way in ipairs({ ":wq<CR>", ":q<CR>", ":qa<CR>", "ZZ", ":x<CR>" }) do
        t.write(folder .. "/b", "b\n")
        local e = t.start({ cwd = folder })
        e:type(":e a<CR>omine<Esc>:e b<CR>omore<Esc>" .. (way == ":q<CR>" and ":w<CR>" or ""), 60)
        e:type(way, 150)
        assert(e.code == nil, way .. " does not end")
        local shown = table.concat(e:screen(), "\n")
        t.note(way .. "  " .. (e:lua("return vim.v.errmsg")))
        assert(e:lua("return vim.v.errmsg"):find(way == ":qa<CR>" and 'buffer "[ab]"' or 'buffer "a"'), way .. "\n" .. shown)
        e:stop()
    end
end)

-- The rest ---------------------------------------------------------------------------

t.test("safe: a letter that the encoding does not have", function()
    local folder = t.folder({ ["l.txt"] = "gr\252n\n" })
    local e = t.start({ cwd = folder })
    e:type(":e l.txt<CR>A €<Esc>:w<CR>", 150)
    assert(e:blocked() and e:shows("€ can't be saved as latin1"), table.concat(e:screen(), "\n"))
    e:type("n", 80)
    t.equal(t.read(folder .. "/l.txt"), "gr\252n\n", "nothing is written")
    t.equal(e:lua("return vim.bo.modified"), true)
    e:type(":w!<CR>", 150)
    assert(e:blocked(), ":w! asks too")
    e:type("u", 100)
    t.equal(t.read(folder .. "/l.txt"), "grün €\n")
    t.equal(e:lua("return vim.bo.modified"), false)
end)

t.test("safe: bytes stay bytes", function()
    local bytes = "a\0b\nc\0d\255"
    local folder = t.folder({ ["x.bin"] = bytes })
    local e = t.start({ cwd = folder })
    e:type(":e x.bin<CR>:w<CR>", 100)
    t.equal(vim.text.hexencode(t.read(folder .. "/x.bin")), vim.text.hexencode(bytes))
end)

t.test("safe: a named pipe does not stop Neovim", function()
    local folder = t.folder({ ["b.txt"] = "x\n" })
    vim.fn.system({ "mkfifo", folder .. "/a-pipe" })
    local e = t.start({ cwd = folder })
    e:type("-")
    t.equal(e:lines()[2], "a-pipe")
    e:type("<CR>", 200)
    assert(e:shows("a-pipe is a named pipe"), table.concat(e:screen(), "\n"))
    e:type(":e a-pipe<CR>", 200)
    e:type(":e b.txt<CR>", 100)
    t.equal(e:lines(), { "x" })
end)

t.test("safe: a file whose folder is gone too", function()
    local folder = t.folder({ ["d/e/a.txt"] = "one\n" })
    local e = t.start({ cwd = folder })
    e:type(":e d/e/a.txt<CR>otwo<Esc>")
    vim.fn.delete(folder .. "/d", "rf")
    e:wait_for(function()
        return e:shows("Deleted on disk")
    end, "the strip", 4000)
    e:type(":w<CR>", 150)
    t.equal(t.read(folder .. "/d/e/a.txt"), "one\ntwo\n")
    assert(e:shows("Made the folder d/e again"), table.concat(e:screen(), "\n"))
    assert(not e:shows("Deleted on disk"))
end)

t.test("safe: a save in the viewer that stops half way keeps the rest", function()
    local folder = t.folder({ a = "a", b = "b", ["shut/x"] = "x", z = "z" })
    local e = t.start({ cwd = folder, columns = 60 })
    e:type("-")
    uv.fs_chmod(folder .. "/shut", 365)
    -- z goes, a gets a new name, and new files: the one in the shut folder fails
    e:type("G", 20)
    t.equal(e:request("nvim_get_current_line"), "z")
    e:type("ddofirst<Esc>oshut/no<Esc>olast<Esc>:w<CR>", 150)
    assert(e:blocked())
    e:type("y", 200)
    local shown = table.concat(e:screen(), "\n")
    uv.fs_chmod(folder .. "/shut", 493)
    assert(e:shows("permission denied"), shown)
    assert(not shown:find(".pi-files", 1, true), shown)
    e:type("q", 100)
    assert(not t.exists(folder .. "/z") and t.exists(folder .. "/first"))
    t.equal(e:lines(), { "../", "shut/", "a", "b", "first", "shut/no", "last" })
    t.equal(e:lua("return vim.bo.modified"), true, "they still wait")
    e:type(":w<CR>", 200)
    assert(not e:blocked(), table.concat(e:screen(), "\n"))
    assert(t.exists(folder .. "/shut/no") and t.exists(folder .. "/last") and t.exists(folder .. "/a") and t.exists(folder .. "/b"))
end)

t.test("safe: after half a save, renames, moves and deletions still wait", function()
    local folder = t.folder({ a = "a", b = "b", c = "c", ["shut/x"] = "x" })
    local e = t.start({ cwd = folder, columns = 60 })
    uv.fs_chmod(folder .. "/shut", 365)
    e:type("-")
    e:type("G", 20)
    e:type("ddkccshut/moved-with-a-long-name-that-goes-on-and-on.txt<Esc>:w<CR>", 150)
    e:type("y", 200)
    local shown = table.concat(e:screen(), "\n")
    uv.fs_chmod(folder .. "/shut", 493)
    assert(not shown:find(".pi-files", 1, true), shown)
    e:type("q", 100)
    t.write(folder .. "/outside", "new")
    assert(not t.exists(folder .. "/c") and t.read(folder .. "/a") == "a")
    e:type(":w<CR>", 200)
    if e:blocked() then
        e:type("y", 200)
    end
    t.equal(t.read(folder .. "/shut/moved-with-a-long-name-that-goes-on-and-on.txt"), "a")
    t.equal(t.read(folder .. "/outside"), "new", "a file from outside is not deleted")
    t.equal(t.read(folder .. "/b"), "b")
end)

t.test("safe: a copied folder keeps its permissions", function()
    local folder = t.folder({ ["private/key"] = "x" })
    uv.fs_chmod(folder .. "/private", 448)
    uv.fs_chmod(folder .. "/private/key", 384)
    local e = t.start({ cwd = folder })
    e:type("-yypcccopy/<Esc>:w<CR>", 200)
    if e:blocked() then
        e:type("y", 200)
    end
    t.equal(uv.fs_stat(folder .. "/copy").mode % 512, 448)
    t.equal(uv.fs_stat(folder .. "/copy/key").mode % 512, 384)
end)

t.test("safe: what cannot be listed is said", function()
    local folder = t.folder({ ["two\nlines"] = "x", ["a.txt"] = "x", ["locked/x"] = "x" })
    uv.fs_chmod(folder .. "/locked", 0)
    local e = t.start({ cwd = folder, columns = 120 })
    e:type("-", 80)
    assert(e:shows("1 name can't be shown"), table.concat(e:screen(), "\n"))
    e:type("gg0", 20)
    local go = e:lines()
    e:request("nvim_win_set_cursor", 0, { vim.fn.index(go, "locked/") + 1, 0 })
    e:type("<C-p>", 200)
    local shown = table.concat(e:screen(), "\n")
    uv.fs_chmod(folder .. "/locked", 493)
    assert(shown:find("No permission to read this folder"), shown)
end)

t.test("safe: rescued text may hold any byte", function()
    local folder = t.folder({ ["x.bin"] = "a\0b\nc\n" })
    local e = t.start({ cwd = folder })
    e:type(":e x.bin<CR>Gomine<Esc>", 900)
    uv.kill(e.pid, "sigkill")
    vim.wait(200)
    local again = t.start({ cwd = folder, home = e.home })
    again:type(":Rescued<CR>:w<CR>", 200)
    t.equal(vim.text.hexencode(t.read(folder .. "/x.bin")), vim.text.hexencode("a\0b\nc\nmine\n"))
end)

t.test("safe: a file that gets another encoding from outside", function()
    local folder = t.folder({ ["l.txt"] = "gr\252n\n" })
    local e = t.start({ cwd = folder })
    e:type(":e l.txt<CR>")
    t.write(folder .. "/l.txt", "grün €\n")
    e:wait_for(function()
        return e:lines()[1] == "grün €"
    end, "the reload", 3000)
    e:type("ox<Esc>:w<CR>", 100)
    t.equal(t.read(folder .. "/l.txt"), "grün €\nx\n")
end)

t.test("safe: unsaved text of a file put in the trash", function()
    local folder = t.folder({ a = "a\n", b = "b\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a<CR>omine<Esc>-", 60)
    go(e, "a")
    e:type("dd:w<CR>", 150)
    e:type("y", 200)
    assert(not t.exists(folder .. "/a"))
    e:type(":b a<CR>", 100)
    t.equal(e:lines(), { "a", "mine" })
    e:type(":w<CR>", 100)
    t.equal(t.read(folder .. "/a"), "a\nmine\n")
end)

t.test("safe: the same name again, the same size and the same time", function()
    local folder = t.folder({ a = "old\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a<CR>", 60)
    local stat = uv.fs_stat(folder .. "/a")
    t.write(folder .. "/new", "new\n")
    vim.fn.system({ "touch", "-r", folder .. "/a", folder .. "/new" })
    uv.fs_rename(folder .. "/new", folder .. "/a")
    assert(uv.fs_stat(folder .. "/a").ino ~= stat.ino)
    e:wait_for(function()
        return e:lines()[1] == "new"
    end, "the reload", 3000)
end)

t.test("safe: a clean file that can no longer be read keeps its text", function()
    local folder = t.folder({ a = "old\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a<CR>", 60)
    t.write(folder .. "/a", "secret\n")
    uv.fs_chmod(folder .. "/a", 0)
    vim.wait(1600)
    t.equal(e:lines(), { "old" })
    uv.fs_chmod(folder .. "/a", 420)
    e:wait_for(function()
        return e:lines()[1] == "secret"
    end, "the reload", 3000)
end)

t.test("safe: another name by hand, of a file that is there", function()
    local folder = t.folder({ a = "a\n", b = "b\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a<CR>:file b<CR>", 60)
    vim.wait(1600)
    t.equal(e:lines(), { "a" }, "it is not replaced by the text of b")
    e:type(":w<CR>", 150)
    if e:blocked() then
        e:type("n", 60)
    end
    t.equal(t.read(folder .. "/b"), "b\n")
end)

t.test("safe: a signal in the moment the copies are looked through", function()
    local editors, lost = {}, 0
    for nth = 1, 30 do
        editors[nth] = t.start({ cwd = t.folder({ a = "a\n" }), screen = false })
        editors[nth]:lua("vim.cmd.edit('a') vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'first' })")
    end
    vim.wait(800)
    for nth, e in ipairs(editors) do
        -- Sent from inside, for the exact moment: the copies are made 400 ms after a change
        e:lua(([[
            vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'mine' })
            vim.api.nvim_exec_autocmds('TextChanged', { buffer = 0 })
            vim.uv.new_timer():start(%d, 0, function() vim.uv.kill(vim.uv.os_getpid(), %q) end)
        ]]):format(388 + math.floor(nth * 0.8), nth % 2 == 0 and "sighup" or "sigterm"))
    end
    for _, e in ipairs(editors) do
        assert(vim.wait(5000, function()
            return e.code ~= nil
        end, 5), "it ended")
        local copy = vim.fn.glob(e.state .. "/rescued/*/*.txt", true, true)[1]
        local text = copy and t.read(copy)
        lost = lost + ((text == "mine\n" or text == "first\n") and 0 or 1)
    end
    t.note(("%d of %d lost"):format(lost, #editors))
    t.equal(lost, 0)
end)

-- What outlives a crash --------------------------------------------------------------

local function screen(e)
    return table.concat(e:screen(), "\n")
end
local function killed(e)
    vim.wait(700)
    uv.kill(e.pid, "sigkill")
    assert(e:ended(), "it ends")
end
local function text_of(e)
    return table.concat(e:lines(), "\n") .. "\n"
end

for name, change in pairs({
    ["after the crash"] = { after = "theirs\n" },
    ["before the crash, not answered"] = { before = "theirs\n" },
    ["and is as before"] = { after = "first\n", same = true },
    ["not at all"] = { same = true },
    ["by deleting the file"] = { after = false },
}) do
    t.test("safe: text brought back over a file that changed " .. name, function()
        local folder = t.folder({ ["doc.md"] = "first\n" })
        local path = folder .. "/doc.md"
        local e = t.start({ cwd = folder })
        e:type(":e doc.md<CR>omine<Esc>", 600)
        if change.before then
            t.write(path, change.before)
            e:wait_for(function() return e:shows("Changed on disk") end, "the strip")
        end
        killed(e)
        if change.after then
            os.remove(path)
            t.write(path, change.after)
        elseif change.after == false then
            os.remove(path)
        end
        local again = t.start({ cwd = folder, home = e.home })
        again:type(":Rescued<CR>", 200)
        t.equal(text_of(again), "first\nmine\n")
        t.equal(again:shows("Changed on disk"), not change.same and change.after ~= false, screen(again))
        t.equal(again:shows("Deleted on disk"), change.after == false)
        again:type(":w<CR>", 100)
        if change.same or change.after == false then
            t.equal(t.read(path), "first\nmine\n")
            assert(not again:blocked())
        else
            assert(again:shows("Overwrite doc.md?"), screen(again))
            again:type("n", 60)
            t.equal(t.read(path), "theirs\n")
            again:type(" dd", 200)
            assert(again:shows("doc.md on disk") and again:shows("theirs"), screen(again))
        end
    end)
end

t.test("safe: text that was rescued twice is still compared with its file", function()
    local folder = t.folder({ ["doc.md"] = "first\n" })
    local e = t.start({ cwd = folder })
    e:type(":e doc.md<CR>omine<Esc>", 600)
    killed(e)
    t.write(folder .. "/doc.md", "theirs, longer\n")
    for _ = 1, 2 do
        e = t.start({ cwd = folder, home = e.home })
        e:type(":Rescued<CR>", 200)
        assert(e:shows("Changed on disk"), screen(e))
        killed(e)
    end
end)

t.test("safe: a new file that somebody else makes too", function()
    local folder = t.folder({ ["a.txt"] = "a\n" })
    local e = t.start({ cwd = folder })
    e:type(":e plan.md<CR>imine<Esc>:e a.txt<CR>", 60)
    t.write(folder .. "/plan.md", "theirs\n")
    e:type(":e plan.md<CR>", 100)
    assert(not e:request("nvim_get_mode").blocking, "no question of Neovim's own")
    e:type("l")
    t.equal(text_of(e), "mine\n")
    e:wait_for(function() return e:shows("Changed on disk") end, "the strip")
    e:type(":w<CR>", 60)
    assert(e:shows("Overwrite plan.md?"), screen(e))
    e:type("o", 60)
    t.equal({ t.read(folder .. "/plan.md"), e:lua("return vim.bo.buftype") }, { "mine\n", "" })
    -- A new one without a text of the user's follows
    e:type(":e empty.md<CR>")
    t.write(folder .. "/empty.md", "theirs\n")
    e:wait_for(function() return text_of(e) == "theirs\n" end, "it is read")
    t.equal(e:lua("return vim.bo.buftype"), "")
end)

t.test("safe: Neovim never asks about files itself", function()
    local folder = t.folder({ ["a.txt"] = "a\n", ["b.txt"] = "b\n" })
    local changes = {
        changed = function(path) t.write(path, "theirs, longer\n") end,
        ["another mode"] = function(path) uv.fs_chmod(path, 292) end,
        unreadable = function(path) uv.fs_chmod(path, 0) end,
        deleted = os.remove,
        ["a folder"] = function(path) os.remove(path) uv.fs_mkdir(path, 493) end,
        ["a link"] = function(path) os.remove(path) uv.fs_symlink("b.txt", path) end,
    }
    for name, change in pairs(changes) do
        for _, mine in ipairs({ "", "omine<Esc>" }) do
            for _, back in ipairs({ ":b x.txt<CR>", ":e a.txt<CR>:b x.txt<CR>", ":!true<CR>", ":checktime<CR>" }) do
                local path = folder .. "/x.txt"
                vim.fn.delete(path, "rf")
                t.write(path, "first\n")
                local e = t.start({ cwd = folder })
                e:type(":e x.txt<CR>" .. mine .. ":e a.txt<CR>", 60)
                change(path)
                e:type(back, 80)
                local what = name .. mine .. back
                assert(not e:request("nvim_get_mode").blocking, what)
                e:type("l")
                local said = e:lua("return vim.fn.execute('messages')")
                assert(not said:find("W1%d") and not said:find("E321"), what .. said)
                if mine ~= "" then
                    t.equal(e:lua("return vim.fn.getbufline(vim.fn.bufnr('x.txt'), 1, '$')"), { "first", "mine" }, what)
                elseif name == "unreadable" then
                    t.equal(e:lua("return vim.fn.getbufline(vim.fn.bufnr('x.txt'), 1, '$')"), { "first" }, what)
                end
                e:stop()
            end
        end
    end
end)

t.test("safe: a file changes while a question is open", function()
    local folder = t.folder({ ["a.txt"] = "a\n", ["b.txt"] = "b\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a.txt<CR>:e .<CR>", 100)
    go(e, "b.txt")
    e:type("yyp:w<CR>", 100)
    assert(e:shows("Nothing was changed"))
    t.write(folder .. "/a.txt", "theirs, longer\n")
    for _ = 1, 20 do
        e:lua("require('pi.disk').look(vim.fn.bufnr('a.txt'))")
        vim.wait(20)
    end
    assert(e:shows("Nothing was changed") and not e:shows("[O]K"), screen(e))
    e:type("q", 60)
    e:wait_for(function()
        return e:lua("return vim.fn.getbufline('a.txt', 1)[1]") == "theirs, longer"
    end, "it is read after the answer")
end)

t.test("safe: an open file that becomes a folder", function()
    for _, mine in ipairs({ "", "omine<Esc>" }) do
        local folder = t.folder({ ["a.txt"] = "a\n", x = "old\n" })
        local e = t.start({ cwd = folder })
        e:type(":e x<CR>" .. mine, 600)
        os.remove(folder .. "/x")
        uv.fs_mkdir(folder .. "/x", 493)
        e:wait_for(function() return e:shows("Now a folder") end, "the strip")
        assert(not e:shows("Reload"))
        e:type(":w<CR>", 60)
        assert(e:shows("x is not saved: a folder has this name now"), screen(e))
        e:type(":e a.txt<CR>:e x<CR>", 100)
        if mine == "" then
            t.equal(e:lua("return vim.bo.filetype"), "pi-files")
        else
            t.equal({ text_of(e), e:lua("return vim.bo.modified") }, { "old\nmine\n", true })
            e:type("-", 60)
            e:type(":w<CR>", 60)
            vim.wait(600)
            assert(e:lua("return #vim.tbl_filter(function(b) return vim.bo[b].modified and require('pi.util').is_file(b) end, vim.api.nvim_list_bufs())") == 1, "the user's text is there")
            e:type(":b x<CR>:w y.txt<CR>", 100)
            t.equal(t.read(folder .. "/y.txt"), "old\nmine\n")
            uv.fs_rmdir(folder .. "/x")
            t.write(folder .. "/x", "theirs\n")
            e:wait_for(function() return e:shows("Changed on disk") end, "the other strip")
        end
        e:stop()
    end
end)

t.test("safe: a copy is offered though its process number lives", function()
    local folder = t.folder({ ["doc.md"] = "first\n" })
    local e = t.start({ cwd = folder })
    e:type(":e doc.md<CR>omine<Esc>", 600)
    killed(e)
    local dir = vim.fn.glob(e.home .. "/state/rescued/*")
    local index = vim.fn.glob(dir .. "/*.json")
    local real = vim.json.decode(t.read(index))
    local dead = t.folder() .. "/dead"
    vim.fn.system({ "/usr/bin/python3", "-c", "import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])", dead })
    local alive = t.start({ cwd = t.folder() })
    for _, case in ipairs({ { "ours", true }, { dead, true }, { alive.socket, false, alive.pid }, { "", true } }) do
        local home = t.folder()
        vim.fn.mkdir(home .. "/state", "p")
        vim.fn.system({ "cp", "-R", e.home .. "/state/rescued", home .. "/state/rescued" })
        local copy = index:gsub(vim.pesc(e.home), home)
        local again = t.start({ cwd = folder, home = home })
        real.pid, real.server = case[3] or vim.fn.getpid(), case[1] == "ours" and again.socket or case[1]
        t.write(copy, vim.json.encode(real))
        t.equal(again:lua("return #require('pi.rescue').list()"), case[2] and 1 or 0, case[1])
        again:stop()
    end
end)

t.test("safe: killed in the middle of a large :w", function()
    local folder = t.folder({ ["big.txt"] = ("0123456789abcdef0123456789abcde\n"):rep(1000000) })
    local path, size = folder .. "/big.txt", 32000000
    local e, cut = t.start({ cwd = folder }), 0
    for nth = 1, 6 do
        e:type(":e big.txt<CR>", 300)
        e:lua("vim.api.nvim_buf_set_lines(0, 0, 0, false, { 'mine ' .. ... })", nth)
        e:request("nvim_input", ":w!<CR>")
        -- As soon as the file is shorter than it was
        for _ = 1, 100000 do
            local stat = uv.fs_stat(path)
            if stat.size < size then
                break
            end
        end
        uv.kill(e.pid, "sigkill")
        assert(e:ended())
        local left = t.read(path)
        cut = cut + (#left < size and 1 or 0)
        e = t.start({ cwd = folder, home = e.home })
        e:type(":Rescued<CR>", 900)
        t.equal({ e:lines()[1], #e:lines() }, { "mine " .. nth, 1000001 }, "the user's text, " .. #left .. " bytes on disk")
        e:type(":bwipeout!<CR>", 100)
        t.write(path, ("0123456789abcdef0123456789abcde\n"):rep(1000000))
        vim.wait(500)
    end
    t.note(("the file was cut off %d of 6 times, the user's text was offered each time"):format(cut))
    assert(cut > 0)
end)

-- A program that rewrites a file as soon as it is saved
local REWRITER = [[
import os, sys, time
path, delay = sys.argv[1], float(sys.argv[2]) / 1000
def state():
    s = os.stat(path); return (s.st_mtime_ns, s.st_size, s.st_ino)
last = state()
print("ready", flush=True)
end = time.time() + 60
while time.time() < end:
    now = state()
    if now != last:
        if delay: time.sleep(delay)
        text = open(path).read()
        if text and not text.endswith("formatted\n"):
            open(path, "w").write(text.replace("formatted\n", "") + "formatted\n")
        last = state()
]]
for _, delay in ipairs({ 0, 1, 5 }) do
    t.test(("safe: a program rewrites the file %d ms after each :w"):format(delay), function()
        local folder = t.folder({ ["a.txt"] = "first\n", ["rewrite.py"] = REWRITER })
        local path = folder .. "/a.txt"
        local e = t.start({ cwd = folder })
        e:type(":e a.txt<CR>")
        local ready = false
        local job = vim.system({ "/usr/bin/python3", folder .. "/rewrite.py", path, tostring(delay) }, {
            stdout = function(_, data) ready = ready or (data and data:find("ready") ~= nil) end,
        })
        assert(vim.wait(5000, function() return ready end))
        local stale = {}
        for nth = 1, 50 do
            e:lua("vim.api.nvim_buf_set_lines(0, 0, 1, false, { ... })", "mine " .. nth)
            e:lua("vim.cmd('silent write')")
            vim.wait(20 + delay)
            local ok = vim.wait(1500, function()
                e:lua("require('pi.disk').look(vim.api.nvim_get_current_buf())")
                return text_of(e) == t.read(path) and text_of(e):find("formatted\n$") ~= nil and not e:lua("return vim.bo.modified")
            end, 5)
            if not ok then
                stale[#stale + 1] = nth
            end
        end
        job:kill(9)
        t.equal(stale, {}, "the buffer shows an old text")
        assert(not e:shows("on disk"), screen(e))
    end)
end

t.test("safe: after a :w in any format the file is known as ours", function()
    local folder = t.folder()
    local e = t.start({ cwd = folder })
    local count = 0
    for _, set in ipairs({
        "", "ff=dos", "ff=mac", "bomb", "fenc=latin1", "fenc=cp1252", "fenc=utf-16", "fenc=utf-16le bomb", "fenc=utf-16 bomb", "fenc=ucs-2le", "fenc=ucs-4",
        "noeol nofixeol", "noeol", "binary noeol", "binary", "fenc=euc-jp", "ff=dos fenc=latin1", "ff=dos bomb",
    }) do
        count = count + 1
        t.equal(e:lua([[
            local set, count = ...
            local bad = {}
            for nth, lines in ipairs({ { "one", "two" }, { "" }, { "", "" }, { "a\0b" }, { set:find("euc") and "\227\129\130" or "\195\164" } }) do
                for at, arguments in ipairs({ "", " ++ff=dos", " ++enc=utf-8" }) do
                    vim.cmd("enew!")
                    vim.api.nvim_buf_set_lines(0, 0, -1, false, lines)
                    vim.cmd("setlocal " .. set)
                    vim.cmd(("silent write!%s f%d-%d-%d"):format(arguments, count, nth, at))
                    vim.bo.modified = true
                    vim.cmd("silent write!" .. arguments)
                    local state = require("pi.disk").state(vim.api.nvim_get_current_buf())
                    if not state.base or vim.bo.modified then
                        bad[#bad + 1] = arguments .. vim.inspect(lines)
                    end
                end
            end
            return bad]], set, count), {}, set)
    end
    -- Large ones by their size
    for _, set in ipairs({ "fixeol", "noeol nofixeol", "noeol", "binary noeol", "ff=dos", "bomb" }) do
        e:type(":enew!<CR>")
        e:lua("local l = {} for i = 1, 300000 do l[i] = 'line ' .. i end vim.api.nvim_buf_set_lines(0, 0, -1, false, l) vim.cmd('setlocal ' .. ...) vim.cmd('silent write! large' .. vim.fn.bufnr()) vim.bo.modified = true vim.cmd('silent write')", set)
        assert(e:lua("return require('pi.disk').state(vim.api.nvim_get_current_buf()).base") ~= false, "large " .. set)
    end
end)

t.test("safe: a NUL byte in the text", function()
    local folder = t.folder({ ["n.txt"] = "a\0b more\nc\0d\n", ["b.txt"] = "b\n" })
    local e = t.start({ cwd = folder })
    e:type(":e n.txt<CR>$")
    assert(e:shows("NORMAL") and e:shows("1:8"), screen(e))
    for _, keys in ipairs({ "v0", "<Esc>V", "<Esc>vj", "<Esc>", "yy", " fb", "<Esc>", " /more<CR>", "/more<CR>", "*", "<C-w>s", ":tabe b.txt<CR>" }) do
        e:type(keys, 60)
        assert(not e:lua("return vim.fn.execute('messages')"):find("E976"), keys)
        t.equal(e:lua("return vim.o.statusline ~= '' and vim.go.tabline ~= ''"), true, keys)
    end
    e:type("<Esc>:b n.txt<CR>")
    e:lua("vim.bo.fileencoding = 'latin1' vim.api.nvim_buf_set_lines(0, 0, 1, false, { 'a\\0\\226\\130\\172' })")
    e:type(":w<CR>", 60)
    assert(e:shows("Save n.txt as UTF-8?"), screen(e))
    e:type("u", 60)
    t.equal(t.read(folder .. "/n.txt"), "a\0\226\130\172\nc\0d\n")
    for _, call in ipairs({ "copy", "cut" }) do
        e:lua("vim.api.nvim_win_set_cursor(0, { 1, 0 }) require('pi.edit')[...]()", call)
        t.equal(e:lua("return vim.fn.getreg('+')"), "a\n\226\130\172\n", call)
    end
end)

t.test("safe: the status line comes back after an error in it", function()
    local e = t.start({ cwd = t.folder({ ["a.txt"] = "a\n" }), columns = 60 })
    e:type(":e a.txt<CR>:tabe b.txt<CR>:sp<CR>")
    e:lua("local util = require('pi.util') CUT = util.cut util.cut = function() error('broken') end vim.cmd.redraw() vim.wait(30) util.cut = CUT")
    e:type("j")
    e:lua("require('pi.statusline').redraw()")
    assert(e:shows("NORMAL") and e:shows("100%"), screen(e))
    t.equal(e:lua("return { vim.go.statusline ~= '', vim.go.tabline ~= '', vim.wo.winbar ~= '' }"), { true, true, true })
    -- Messages too
    e:lua("local util = require('pi.util') local plain = util.plain_words util.plain_words = function() error('broken') end for i = 1, 30 do vim.api.nvim_echo({ { 'lost ' .. i } }, false, {}) end vim.cmd.redraw() util.plain_words = plain")
    vim.wait(60)
    e:lua("vim.schedule(function() vim.notify('and here again') end)")
    vim.wait(100)
    assert(e:shows("and here again"), screen(e))
end)

t.test("safe: an error in the background does not answer a question", function()
    local folder = t.folder({ ["a.txt"] = "a\n" })
    local e = t.start({ cwd = folder })
    e:type(":e a.txt<CR>:w new/x.txt<CR>", 100)
    e:lua("vim.schedule(function() vim.notify('late error', 4) end)")
    vim.wait(100)
    assert(e:shows("Make the folder new?"), screen(e))
    e:type("m", 100)
    t.equal(t.read(folder .. "/new/x.txt"), "a\n")
    assert(e:shows("late error"), screen(e))
end)

t.test("safe: an error in the background costs no key of a question", function()
    for _, how in ipairs({ "vim.notify('late', 4)", "error('late')", "vim.cmd('nosuch')", "vim.fn.nosuch()", "for _ = 1, 5 do vim.schedule(function() error('late') end) end" }) do
        for _, case in ipairs({ { "m", true }, { "n", false }, { "<Esc>", false }, { "<C-c>", false }, { "click", true } }) do
            local folder = t.folder({ ["a.txt"] = "a\n" })
            local e = t.start({ cwd = folder })
            e:type(":e a.txt<CR>:w new/x.txt<CR>", 60)
            e:lua("vim.schedule(function() " .. how .. " end)")
            vim.wait(100)
            assert(e:blocked() and e:shows("Make the folder new?"), screen(e))
            if case[1] == "click" then
                for row, line in ipairs(e:screen()) do
                    local at = line:find("m Make and save", 1, true)
                    if at then
                        local column = vim.api.nvim_strwidth(line:sub(1, at - 1))
                        e:request("nvim_input_mouse", "left", "press", "", 0, row - 1, column + 1)
                        e:request("nvim_input_mouse", "left", "release", "", 0, row - 1, column + 1)
                    end
                end
                vim.wait(100)
            else
                e:type(case[1], 100)
            end
            assert(not e:blocked() and not e:shows("Make the folder new?"), how .. case[1] .. "\n" .. screen(e))
            t.equal(t.exists(folder .. "/new/x.txt"), case[2], how .. case[1])
            e:stop()
        end
    end
end)

t.test("safe: ! asks too before it writes over a text the user has not seen", function()
    local function open(mode, keys, columns)
        local folder = t.folder({ ["a.txt"] = "one\ntwo\nthree\nfour\n" })
        local path = folder .. "/a.txt"
        if mode then
            uv.fs_chmod(path, mode)
        end
        local e = t.start({ cwd = folder, columns = columns or 100 })
        e:type(":e a.txt<CR>" .. (keys or "omine<Esc>"), 60)
        return e, path
    end
    local function agent(path, mode)
        uv.fs_chmod(path, 420)
        t.write(path, "the agent's\n")
        uv.fs_chmod(path, mode or 420)
    end
    local function text(path)
        uv.fs_chmod(path, 420)
        return t.read(path)
    end
    -- mode when it is opened, mode after the agent, what :w says, what the question says
    for _, case in ipairs({
        { 292, 292, "read-only and changed on disk. :w! asks first", "It changed on disk" },
        { 420, 292, "read-only and changed on disk. :w! asks first", "It changed on disk" },
        { 420, 0, "read-only and can't be read. :w! asks first", "no permission to read it" },
        { 0, 0, "read-only and can't be read. :w! asks first", "no permission to read it" },
        { 420, 420, nil, "It changed on disk" },
    }) do
        local all = case[1] == case[2] and case[1] ~= 0
        for _, keys in ipairs(all and { ":w!", ":wq!", ":x!", ":wa!", ":wqa!", ":up!", ":1,2w!" } or { ":w!", ":1,2w!" }) do
            for _, answer in ipairs({ "n", "o" }) do
                local what = case[1] .. " " .. case[2] .. " " .. keys .. " " .. answer
                local e, path = open(case[1])
                agent(path, case[2])
                if case[3] then
                    e:type(":w<CR>", 60)
                    assert(e:shows(case[3]) and not screen(e):find("E%d+:"), what .. screen(e))
                end
                e:type(keys .. "<CR>", 60)
                assert(e:blocked() and e:shows("Overwrite a.txt?") and e:shows(case[4]), what .. "\n" .. screen(e))
                t.equal(e:shows("d Diff"), case[2] ~= 0, what)
                pcall(e.type, e, answer, 100) -- with "o" some of them end Neovim
                if answer == "n" then
                    assert(not e:ended(50), "ended: " .. what)
                    local ok, there = pcall(e.lua, e, "return vim.bo.modified")
                    assert(ok and there and text_of(e):find("mine"), what .. tostring(there))
                    t.equal(text(path), "the agent's\n", what)
                else
                    t.equal(text(path), case[1] == 0 and "\nmine\n" or keys == ":1,2w!" and "one\nmine\n" or "one\nmine\ntwo\nthree\nfour\n", what)
                end
                e:stop()
            end
        end
    end
    -- As the user knows it: at once, a second time too
    for _, mode in ipairs({ 292, 420 }) do
        local e, path = open(mode)
        for nth = 1, 2 do
            e:type("onext<Esc>:w!<CR>", 60)
            assert(not e:blocked(), screen(e))
            t.equal(e:lua("return vim.bo.modified"), false)
            assert(t.read(path):find(("next\n"):rep(nth)), t.read(path))
        end
        e:stop()
    end
    for _, keys in ipairs({ ":wa!", ":up!" }) do
        local e, path = open(292)
        e:type(keys .. "<CR>", 60)
        assert(not e:blocked() and t.read(path):find("mine"), keys .. screen(e))
        e:stop()
    end
    -- Read-only and just renamed in the viewer, and one that is not there any more
    for _, keys in ipairs({ ":w", ":wa", ":up" }) do
        local e, path = open(292)
        e:lua("require('pi.disk').adopt(vim.api.nvim_get_current_buf(), require('pi.disk').state(vim.api.nvim_get_current_buf()))")
        e:type(keys .. "<CR>", 60)
        assert(e:shows("This file is read-only. :w! writes it anyway"), keys .. screen(e))
        t.equal(t.read(path), "one\ntwo\nthree\nfour\n")
        e:stop()
    end
    -- Overwritten once, a file that can't be read is known by what was written
    local e, path = open(0)
    e:type(":w!<CR>o", 60)
    e:type("onext<Esc>:w!<CR>", 100)
    assert(not e:blocked() and not e:lua("return vim.bo.modified"), screen(e))
    assert(text(path):find("next"), text(path))
    e:stop()
    -- :wa from another file
    e, path = open(292)
    agent(path, 292)
    e:type(":e other.txt<CR>:wa<CR>", 60)
    assert(e:shows(":w! asks first") and not e:shows("writes it anyway"), screen(e))
end)

t.test("safe: a file that becomes read-only while it is open", function()
    for _, keys in ipairs({ ":w", ":wq", ":x", ":up", ":wa", ":w a.txt", ":w >>" }) do
        local folder = t.folder({ ["a.txt"] = "a\n" })
        local e = t.start({ cwd = folder, columns = 100 })
        e:type(":e a.txt<CR>omine<Esc>", 60)
        uv.fs_chmod(folder .. "/a.txt", 292)
        e:type(keys .. "<CR>", 60)
        assert(e:shows("This file is read-only. :w! writes it anyway") and not screen(e):find("E%d+:"), keys .. screen(e))
        t.equal(t.read(folder .. "/a.txt"), "a\n")
        e:type(":w!<CR>", 60)
        t.equal(t.read(folder .. "/a.txt"), "a\nmine\n", keys)
        e:stop()
    end
end)

t.test("safe: a file deleted after Keep mine", function()
    local folder = t.folder({ ["a.txt"] = "a\n" })
    local path = folder .. "/a.txt"
    local e = t.start({ cwd = folder, columns = 100 })
    e:type(":e a.txt<CR>omine<Esc>", 60)
    t.write(path, "the agent's\n")
    e:wait_for(function() return e:shows("Changed on disk") end, "changed")
    e:type(" dk", 60)
    assert(not e:shows("on disk"), screen(e))
    vim.wait(1600)
    assert(not e:shows("on disk"), "kept is kept" .. screen(e))
    uv.fs_rename(path, folder .. "/away")
    e:wait_for(function() return e:shows("Deleted on disk") end, "deleted")
    e:type(" dk", 60)
    vim.wait(2200)
    assert(not e:shows("on disk"), "this too is kept" .. screen(e))
    uv.fs_rename(folder .. "/away", path)
    vim.wait(1600)
    os.remove(path)
    e:wait_for(function() return e:shows("Deleted on disk") end, "deleted again")
end)

t.test("safe: a part of the text written to its own file", function()
    for _, set in ipairs({ "fixeol", "ff=dos", "noeol nofixeol", "fenc=utf-16le bomb" }) do
        for _, case in ipairs({ { ":1,2w!" }, { ":2,3w!" }, { ":w >>" }, { ":1,2w >>" }, { ":3w >>" } }) do
            for _, rewritten in ipairs({ false, true }) do
                local folder = t.folder({ ["a.txt"] = "first\n" })
                local path = folder .. "/a.txt"
                local e = t.start({ cwd = folder, columns = 100 })
                e:type(":e a.txt<CR>")
                e:lua("vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'one', 't\195\164o', 'three' }) vim.cmd('setlocal ' .. ...)", set)
                e:type(":w<CR>", 40)
                if rewritten then
                    -- A program that is faster than our look after the writing
                    e:lua([[
                        local real, path = vim.uv.fs_stat, ...
                        local before = real(path)
                        vim.uv.fs_stat = function(asked, ...)
                            local now = real(path)
                            if now and before and now.size ~= before.size then
                                before = nil
                                local file = io.open(path, "a") file:write("rewritten\\n") file:close()
                            end
                            return real(asked, ...)
                        end]], path)
                end
                e:type(case[1] .. "<CR>", 60)
                local what = ("%s %s %s\n%s"):format(set, case[1], tostring(rewritten), screen(e))
                assert(not e:blocked(), what)
                if rewritten then
                    e:wait_for(function() return e:shows("Changed on disk") end, "the strip " .. what)
                    local there = t.read(path)
                    e:type(":w<CR>", 60)
                    assert(e:shows("Overwrite a.txt?"), what)
                    e:type("n", 60)
                    t.equal(t.read(path), there, what)
                else
                    vim.wait(50)
                    e:lua("require('pi.disk').look(vim.api.nvim_get_current_buf())")
                    vim.wait(50)
                    assert(not e:shows("on disk"), what)
                    e:type("Aend<Esc>:w<CR>", 60)
                    assert(not e:blocked() and not e:lua("return vim.bo.modified"), what)
                    -- After that it is a file like any other
                    assert(e:lua("return require('pi.disk').state(vim.api.nvim_get_current_buf()).unlike == nil"), what)
                end
                e:stop()
            end
        end
    end
    -- What the agent wrote is not known by adding to it
    local folder = t.folder({ ["a.txt"] = "a\n" })
    local e = t.start({ cwd = folder, columns = 100 })
    e:type(":e a.txt<CR>omine<Esc>", 60)
    t.write(folder .. "/a.txt", "the agent's\n")
    e:type(":w >><CR>", 60)
    e:type(":w<CR>", 60)
    assert(e:shows("Overwrite a.txt?"), screen(e))
    t.equal(t.read(folder .. "/a.txt"), "the agent's\na\nmine\n")
    e:type("n")
end)

-- The strip "Changed on disk" goes only when the user chose, when both texts are the same, or
-- when the file became something else.
t.test("safe: the agent's text is not known by anything but the user's choice", function()
    local AGENT = "the agent's\n"
    local function asks(e, what)
        e:type(":w!<CR>", 60)
        assert(e:blocked() and e:shows("Overwrite a.txt?"), what .. "\n" .. screen(e))
        e:type("n", 60)
    end
    local function clash(first)
        local folder = t.folder({ ["a.txt"] = "one\ntwo\nthree\nfour\n" })
        local e = t.start({ cwd = folder, columns = 100 })
        e:type(":e a.txt<CR>" .. first, 60)
        t.write(folder .. "/a.txt", AGENT)
        e:wait_for(function() return e:shows("Changed on disk") end, "the strip")
        return e, folder .. "/a.txt"
    end
    local function look(e, times)
        for _ = 1, times do
            e:lua("require('pi.disk').look(vim.api.nvim_get_current_buf())")
            vim.wait(30)
        end
    end
    for _, first in ipairs({ "omine<Esc>", ":1,3w!<CR>" }) do
        for _, keys in ipairs({ ":w >><CR>", ":2,3w >><CR>", ":1,2w!<CR>n", ":w! a.txt<CR>n", ":saveas! a.txt<CR>n", ":file a.txt<CR>" }) do
            local e, path = clash(first)
            local what = first .. keys
            for key in keys:gmatch(".*<CR>") do
                e:type(key, 60)
            end
            if keys:find("n$") then
                assert(e:shows("Overwrite a.txt?"), what .. "\n" .. screen(e))
                e:type("n", 60)
            end
            look(e, 2)
            assert(e:shows("Changed on disk"), what .. "\n" .. screen(e))
            asks(e, what)
            t.equal(t.read(path):sub(1, #AGENT), AGENT, what)
            e:stop()
        end
    end
    -- Away for a while, and back as it was. In between the user may even keep their text of a deleted file.
    for _, between in ipairs({ "deleted", "keep", "folder" }) do
        for _, looked in ipairs({ true, false }) do
            local e, path = clash("omine<Esc>")
            uv.fs_rename(path, path .. ".away")
            if between == "folder" then
                uv.fs_mkdir(path, 493)
            end
            look(e, 3)
            assert(e:shows(between == "folder" and "Now a folder" or "Deleted on disk"), screen(e))
            if between == "keep" then
                e:type(" dk", 60)
            elseif between == "folder" then
                uv.fs_rmdir(path)
            end
            t.equal(e:lua("return require('pi.disk').origin(vim.api.nvim_get_current_buf()) == nil"), true, "the copy does not say that the user knows it")
            uv.fs_rename(path .. ".away", path)
            if looked then
                look(e, 2)
                assert(e:shows("Changed on disk"), between .. "\n" .. screen(e))
            else
                e:type(":1w!<CR>", 0) -- before the next look
                assert(e:blocked() and e:shows("Overwrite a.txt?"), between .. "\n" .. screen(e))
                e:type("n", 60)
            end
            asks(e, between)
            t.equal(t.read(path), AGENT)
            e:stop()
        end
    end
    -- And where the user chose, or both are the same, it goes and stays away
    for _, case in ipairs({ { " dk", ":w!<CR>" }, { " dr", "oagain<Esc>:w<CR>" }, { ":w<CR>o", "omore<Esc>:w<CR>" } }) do
        local e, path = clash("omine<Esc>")
        for _, keys in ipairs({ case[1]:match("^:w<CR>") or case[1], case[1]:match("o$") }) do
            e:type(keys, 80)
        end
        look(e, 2)
        assert(not e:shows("on disk"), case[1] .. screen(e))
        e:type(case[2], 60)
        assert(not e:blocked() and not e:lua("return vim.bo.modified"), case[1] .. screen(e))
        e:stop()
    end
    local e, path = clash("omine<Esc>")
    t.write(path, "one\nmine\ntwo\nthree\nfour\n")
    e:type(":w<CR>", 60)
    assert(not e:blocked() and not e:shows("on disk"), screen(e))
end)

t.test("safe: a part written at once to a file that can't be read", function()
    for _, keys in ipairs({ ":1w!", ":1,2w!", ":w!" }) do
        local folder = t.folder({ ["a.txt"] = "unseen\n" })
        uv.fs_chmod(folder .. "/a.txt", 0)
        local e = t.start({ cwd = folder, columns = 100 })
        e:request("nvim_input", ":e a.txt<CR>omine<Esc>" .. keys .. "<CR>")
        e:wait_for(function() return e:blocked() end, "a question")
        assert(e:shows("no permission to read it"), screen(e))
        e:type("n", 60)
        uv.fs_chmod(folder .. "/a.txt", 420)
        t.equal(t.read(folder .. "/a.txt"), "unseen\n", keys)
        e:stop()
    end
end)

t.test("safe: a new file with another name, made by the agent, brings no question of Neovim's own", function()
    local folder = t.folder({ ["c.txt"] = "c\n" })
    local e = t.start({ cwd = folder, columns = 100 })
    e:type(":e new.txt<CR>:file other.txt<CR>", 60)
    t.equal(e:lua("return vim.bo.buftype"), "acwrite")
    t.write(folder .. "/other.txt", "the agent's\n")
    e:request("nvim_exec2", "call timer_start(1, {-> v:lua.require('pi.disk').look(bufnr())})", {})
    vim.wait(150)
    t.equal(e:request("nvim_get_mode").mode, "n")
    e:wait_for(function() return e:shows("the agent's") end, "the agent's text")
    e:type("omine<Esc>:w<CR>", 60)
    t.equal(t.read(folder .. "/other.txt"), "the agent's\nmine\n")
    e:stop()
end)
