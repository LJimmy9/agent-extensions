-- apply.lua on real files in temporary folders.
-- The real trash is never touched: every test here sets $HOME to a temporary folder,
-- and apply.lua uses the system's trash program only when $HOME is the home folder of
-- the person logged in. The test of that program puts a stand-in in its place
-- (`apply.system_trash`) and has `os_get_passwd` name the temporary home.
local t = require("lib")
t.test("apply: files on disk", function()
local apply = require("pi.files.apply")

local function temporary_folder()
    local path = vim.fs.normalize(vim.fn.resolve(vim.fn.tempname()))
    vim.fn.mkdir(path, "p")
    return path
end

local home = temporary_folder()
local real_home, real_data = vim.env.HOME, vim.env.XDG_DATA_HOME
vim.env.HOME = home
vim.env.XDG_DATA_HOME = home .. "/xdg"

local root = temporary_folder()

local function write(name, text)
    vim.fn.mkdir(vim.fs.dirname(root .. "/" .. name), "p")
    vim.fn.writefile({ text }, root .. "/" .. name)
end

local function read(name)
    local path = root .. "/" .. name
    return vim.fn.filereadable(path) == 1 and table.concat(vim.fn.readfile(path), "\n") or nil
end

local function names()
    local found = {}
    for name in vim.fs.dir(root) do
        table.insert(found, name)
    end
    table.sort(found)
    return found
end

local function rename(from, to)
    return { kind = "rename", from = root .. "/" .. from, path = root .. "/" .. to, is_directory = false }
end

local function copy(from, to, is_directory)
    return { kind = "copy", from = root .. "/" .. from, path = root .. "/" .. to, is_directory = is_directory or false }
end

local function create(name)
    return { kind = "create", path = root .. "/" .. name, is_directory = false }
end

local function delete(name)
    return { kind = "delete", path = root .. "/" .. name, is_directory = false }
end

local function reset()
    vim.fn.delete(root, "rf")
    vim.fn.mkdir(root, "p")
end

reset()
write("a.txt", "alpha")
write("b.txt", "bravo")
local applied, problem, changed = apply.apply({ rename("a.txt", "b.txt") }, root, true)
assert(not applied and problem:find("b.txt already exists", 1, true), "a rename never lands on a name that appeared after planning\n  got: " .. tostring(problem))
assert(read("a.txt") == "alpha" and read("b.txt") == "bravo", "and both files keep their contents")
assert(vim.deep_equal(names(), { "a.txt", "b.txt" }), "and nothing is left under a temporary name\n  got: " .. vim.inspect(names()))
assert(problem:find("Nothing was changed", 1, true) and not changed, "and it says nothing was changed")

reset()
write("a.txt", "alpha")
write("b.txt", "bravo")
write("c.txt", "taken")
applied, problem = apply.apply({ rename("a.txt", "x.txt"), rename("b.txt", "c.txt") }, root, true)
assert(not applied, "a failing second rename fails the apply")
assert(read("a.txt") == "alpha" and read("x.txt") == nil, "the first rename is put back when a later one fails\n  got: " .. vim.inspect(names()))
assert(read("b.txt") == "bravo" and read("c.txt") == "taken", "the failing rename leaves both files alone")
assert(vim.deep_equal(names(), { "a.txt", "b.txt", "c.txt" }), "nothing is left under a temporary name\n  got: " .. vim.inspect(names()))

reset()
write("a.txt", "alpha")
applied, problem = apply.apply({ create("a.txt") }, root, true)
assert(not applied and read("a.txt") == "alpha", "creating a name that appeared after planning never empties the file")

reset()
write("a.txt", "alpha")
write(".taken", "precious")
applied, problem = apply.apply({ copy("a.txt", "b.txt") }, root, true, {
    temporary_path = function()
        return root .. "/.taken"
    end,
})
assert(not applied and read(".taken") == "precious", "a copy never writes over a file that holds its temporary name")

reset()
write("a.txt", "alpha")
write(".taken", "precious")
local calls = 0
applied, problem = apply.apply({ copy("a.txt", "b.txt") }, root, true, {
    temporary_path = function()
        calls = calls + 1
        return root .. (calls == 1 and "/.taken" or "/.free")
    end,
})
assert(applied and read("b.txt") == "alpha" and read(".taken") == "precious", "a taken temporary name is skipped for a free one")

reset()
write("a.txt", "alpha")
write(".taken", "precious")
local original_lstat = vim.uv.fs_lstat
local hide_taken = true
vim.uv.fs_lstat = function(path)
    if hide_taken and path == root .. "/.taken" then
        hide_taken = false
        return nil
    end
    return original_lstat(path)
end
applied, problem = apply.apply({ copy("a.txt", "b.txt") }, root, true, {
    temporary_path = function()
        return root .. "/.taken"
    end,
})
vim.uv.fs_lstat = original_lstat
assert(not applied and read(".taken") == "precious", "even when a temporary name is taken between checking and copying, the copy refuses to overwrite it")

reset()
write("a.txt", "alpha")
write(".taken", "precious")
hide_taken = true
vim.uv.fs_lstat = function(path)
    if hide_taken and path == root .. "/.taken" then
        hide_taken = false
        return nil
    end
    return original_lstat(path)
end
applied, problem = apply.apply({ rename("a.txt", "b.txt") }, root, true, {
    temporary_path = function()
        return root .. "/.taken"
    end,
})
vim.uv.fs_lstat = original_lstat
assert(not applied and read(".taken") == "precious" and read("a.txt") == "alpha", "a rename refuses to overwrite a taken temporary name")

reset()
write("a.txt", "alpha")
write("locked/inner.txt", "inner")
write("locked/secret.txt", "secret")
vim.uv.fs_chmod(root .. "/locked/secret.txt", 0)
applied, problem, changed = apply.apply({ copy("locked", "copied", true) }, root, true)
vim.uv.fs_chmod(root .. "/locked/secret.txt", 420)
assert(not applied and not changed and problem:find("Nothing was changed", 1, true), "a failed copy says nothing was changed\n  got: " .. tostring(problem))
assert(vim.deep_equal(names(), { "a.txt", "locked" }), "and leaves no partial copy behind\n  got: " .. vim.inspect(names()))

reset()
write("a.txt", "alpha")
write("y.txt", "why")
-- A file where the folder of the trash is to be, on macOS and on Linux
vim.fn.writefile({}, home .. "/.Trash")
vim.fn.delete(home .. "/xdg", "rf")
vim.fn.writefile({}, home .. "/xdg")
applied, problem, changed = apply.apply({ rename("a.txt", "c.txt"), delete("y.txt") }, root, true)
os.remove(home .. "/.Trash")
os.remove(home .. "/xdg")
assert(not applied and not changed and problem:find("Nothing was changed", 1, true), "a trash that fails stops everything first\n  got: " .. tostring(problem))
assert(vim.deep_equal(names(), { "a.txt", "y.txt" }), "with every file where it was\n  got: " .. vim.inspect(names()))

reset()
write("a.txt", "alpha")
write("b.txt", "bravo")
applied, problem = apply.apply({ rename("a.txt", "c.txt"), copy("a.txt", "d.txt") }, root, true)
assert(applied and read("c.txt") == "alpha" and read("d.txt") == "alpha", "renaming an entry and copying it in one go copies before the rename moves it\n  got: " .. tostring(problem))

reset()
write("a.txt", "alpha")
write("b.txt", "bravo")
local original_rename = vim.uv.fs_rename
vim.uv.fs_rename = function(from, to)
    if to == root .. "/z.txt" or (from:find(".pi-files-", 1, true) and to == root .. "/a.txt") then
        return nil, "EIO: stubbed failure"
    end
    return original_rename(from, to)
end
applied, problem, changed = apply.apply({ rename("a.txt", "z.txt") }, root, true)
vim.uv.fs_rename = original_rename
assert(not applied and changed, "a rename that cannot be put back counts as a change")
assert(problem:find("Could not put back", 1, true) and problem:find(root .. "/a.txt", 1, true) and problem:find(".pi-files-", 1, true), "and says loudly where the file is\n  got: " .. tostring(problem))
assert(not problem:find("Nothing was changed", 1, true), "and never claims nothing was changed")

local function another_disk_at(prefix, failing)
    vim.uv.fs_rename = function(from, to)
        if failing and to == root .. "/" .. failing then
            return nil, "EIO: stubbed failure", "EIO"
        end
        if vim.startswith(to, root .. "/" .. prefix) then
            return nil, "EXDEV: cross-device link not permitted", "EXDEV"
        end
        return original_rename(from, to)
    end
end

reset()
write("a.txt", "alpha")
write("b.txt", "bravo")
write("sub/inner.txt", "inner")
vim.fn.mkdir(root .. "/far", "p")
another_disk_at("far/")
applied, problem = apply.apply({
    rename("a.txt", "far/a.txt"),
    copy("b.txt", "far/b.txt"),
    { kind = "rename", from = root .. "/sub", path = root .. "/far/sub", is_directory = true },
}, root, true)
vim.uv.fs_rename = original_rename
assert(applied and not problem, "a move and a copy to another disk work\n  got: " .. tostring(problem))
assert(read("far/a.txt") == "alpha" and read("a.txt") == nil, "a file moved to another disk is copied there and its old copy removed")
assert(read("far/b.txt") == "bravo" and read("b.txt") == "bravo", "a file copied to another disk is copied once")
assert(read("far/sub/inner.txt") == "inner" and vim.fn.isdirectory(root .. "/sub") == 0, "a folder moved to another disk goes with everything in it")
assert(vim.deep_equal(names(), { "b.txt", "far" }), "and nothing is left under a temporary name\n  got: " .. vim.inspect(names()))

reset()
write("a.txt", "alpha")
write("c.txt", "charlie")
vim.fn.mkdir(root .. "/far", "p")
another_disk_at("far/", "x.txt")
applied, problem, changed = apply.apply({ rename("a.txt", "far/a.txt"), rename("c.txt", "x.txt") }, root, true)
vim.uv.fs_rename = original_rename
assert(not applied and not changed and problem:find("Nothing was changed", 1, true), "a later failure takes back a move to another disk\n  got: " .. tostring(problem))
assert(read("a.txt") == "alpha" and read("far/a.txt") == nil and read("c.txt") == "charlie", "the moved file is back and its copy on the other disk is gone")
assert(vim.deep_equal(names(), { "a.txt", "c.txt", "far" }), "and nothing is left under a temporary name\n  got: " .. vim.inspect(names()))

local has = vim.fn.has
vim.fn.has = function(feature)
    if feature == "mac" then
        return 0
    end
    return has(feature)
end
reset()
write("n.txt", "first")
vim.fn.mkdir(home .. "/xdg/Trash/info", "p")
vim.fn.writefile({ "someone else" }, home .. "/xdg/Trash/info/n.txt.trashinfo")
applied, problem = apply.apply({ delete("n.txt") }, root, true)
vim.fn.has = has
assert(applied, "an XDG delete works\n  got: " .. tostring(problem))
assert(vim.fn.readfile(home .. "/xdg/Trash/info/n.txt.trashinfo")[1] == "someone else", "an XDG delete never overwrites a note already in the trash")
assert(table.concat(vim.fn.readfile(home .. "/xdg/Trash/files/n.txt 2"), "") == "first", "it takes the next free name instead")

vim.fn.delete(root, "rf")
vim.fn.delete(home, "rf")
vim.env.HOME, vim.env.XDG_DATA_HOME = real_home, real_data
end)

t.test("apply: a trash on another disk gets a copy", function()
    local apply = require("pi.files.apply")
    local home, root = t.folder(), t.folder({ ["a/b.txt"] = "inner" })
    local real_home, real_data, rename, has = vim.env.HOME, vim.env.XDG_DATA_HOME, vim.uv.fs_rename, vim.fn.has
    vim.env.HOME, vim.env.XDG_DATA_HOME = home, home .. "/xdg"
    vim.uv.fs_rename = function(from, to)
        if vim.startswith(to, home) then
            return nil, "EXDEV: cross-device link not permitted", "EXDEV"
        end
        return rename(from, to)
    end
    for _, mac in ipairs({ 1, 0 }) do
        vim.fn.has = function(what)
            return what == "mac" and mac or has(what)
        end
        t.write(root .. "/a/b.txt", "inner")
        local ok, problem = apply.apply({ { kind = "delete", path = root .. "/a", is_directory = true } }, root, true)
        assert(ok, problem)
        assert(not t.exists(root .. "/a"), "it left the folder")
    end
    vim.env.HOME, vim.env.XDG_DATA_HOME, vim.uv.fs_rename, vim.fn.has = real_home, real_data, rename, has
    t.equal(t.read(home .. "/.Trash/a/b.txt"), "inner")
    t.equal(t.read(home .. "/xdg/Trash/files/a/b.txt"), "inner")
end)

-- Runs `run(root, home)` once as on macOS and once as on Linux.
local function on_both(run)
    local real_home, real_data, has = vim.env.HOME, vim.env.XDG_DATA_HOME, vim.fn.has
    for _, mac in ipairs({ 1, 0 }) do
        local home, root = t.folder(), t.folder()
        vim.env.HOME, vim.env.XDG_DATA_HOME = home, home .. "/xdg"
        vim.fn.has = function(what)
            return what == "mac" and mac or has(what)
        end
        local ok, problem = pcall(run, root, home .. (mac == 1 and "/.Trash" or "/xdg/Trash/files"), home)
        vim.env.HOME, vim.env.XDG_DATA_HOME, vim.fn.has = real_home, real_data, has
        assert(ok, (mac == 1 and "macOS: " or "Linux: ") .. tostring(problem))
    end
end

local function delete(root, name)
    return require("pi.files.apply").apply({ { kind = "delete", path = root .. "/" .. name } }, root, true)
end

t.test("apply: nothing in the trash is ever overwritten", function()
    on_both(function(root, trash)
        for nth, text in ipairs({ "one", "two", "three" }) do
            t.write(root .. "/same.txt", text)
            assert(delete(root, "same.txt"))
            t.write(root .. "/folder/in.txt", text)
            assert(delete(root, "folder"))
            assert(vim.uv.fs_symlink(text, root .. "/link"))
            assert(delete(root, "link"))
            t.equal(vim.fn.readdir(root), {}, "round " .. nth)
        end
        for name, text in pairs({ [""] = "one", [" 2"] = "two", [" 3"] = "three" }) do
            t.equal(t.read(trash .. "/same.txt" .. name), text)
            t.equal(t.read(trash .. "/folder" .. name .. "/in.txt"), text)
            t.equal(vim.uv.fs_readlink(trash .. "/link" .. name), text)
        end
        -- An empty folder there, and a file where a folder comes
        vim.fn.mkdir(trash .. "/empty", "p")
        t.write(root .. "/empty/in.txt", "full")
        assert(delete(root, "empty"))
        t.equal(vim.fn.readdir(trash .. "/empty"), {})
        t.equal(t.read(trash .. "/empty 2/in.txt"), "full")
    end)
end)

t.test("apply: a trash that hides what is in it, or another disk, overwrites nothing", function()
    local lstat, link, rename = vim.uv.fs_lstat, vim.uv.fs_link, vim.uv.fs_rename
    for _, answer in ipairs({ "EPERM", "ENOENT" }) do
        on_both(function(root, trash, home)
            vim.uv.fs_lstat = function(path)
                if vim.startswith(path, home) then
                    return nil, answer .. ": stubbed", answer
                end
                return lstat(path)
            end
            vim.uv.fs_link = function()
                return nil, "EXDEV: stubbed", "EXDEV"
            end
            vim.uv.fs_rename = vim.uv.fs_link
            t.write(trash .. "/a.txt", "precious")
            t.write(trash .. "/b/in.txt", "precious")
            t.write(root .. "/a.txt", "new")
            t.write(root .. "/b/in.txt", "new")
            pcall(delete, root, "a.txt")
            pcall(delete, root, "b")
            vim.uv.fs_lstat, vim.uv.fs_link, vim.uv.fs_rename = lstat, link, rename
            t.equal(t.read(trash .. "/a.txt"), "precious")
            t.equal(t.read(trash .. "/b/in.txt"), "precious")
            assert(t.read(root .. "/a.txt") == "new" or t.read(trash .. "/a.txt 2") == "new", "the file is lost")
            assert(t.read(root .. "/b/in.txt") == "new" or t.read(trash .. "/b 2/in.txt") == "new", "the folder is lost")
        end)
        vim.uv.fs_lstat, vim.uv.fs_link, vim.uv.fs_rename = lstat, link, rename
    end
end)

t.test("apply: a trash that cannot be used leaves everything where it is", function()
    on_both(function(root, trash)
        vim.fn.mkdir(trash, "p")
        vim.uv.fs_chmod(trash, 0)
        t.write(root .. "/a.txt", "alpha")
        t.write(root .. "/b/in.txt", "inner")
        for _, name in ipairs({ "a.txt", "b" }) do
            local ok, problem, changed = delete(root, name)
            assert(not ok and not changed, name .. " counts as deleted")
            assert(problem:find("permission denied", 1, true) and problem:find("Nothing was changed", 1, true), problem)
        end
        vim.uv.fs_chmod(trash, 448)
        t.equal(vim.fn.readdir(trash), {})
        t.equal(t.read(root .. "/a.txt"), "alpha")
        t.equal(t.read(root .. "/b/in.txt"), "inner")
    end)
end)

t.test("apply: the system's trash program: one call, and ours for what it leaves", function()
    local apply = require("pi.files.apply")
    local program, passwd, has = apply.system_trash, vim.uv.os_get_passwd, vim.fn.has
    local home, root = t.folder(), t.folder({ ["a.txt"] = "alpha", ["b c.txt"] = "bravo", ["stays.txt"] = "left" })
    t.write(home .. "/trash", '#!/bin/sh\necho call >> "' .. home .. '/calls"\nfor f in "$@"; do case "$f" in *stays*) echo no >&2;; *) mv "$f" "' .. home .. '/system/";; esac; done\nexit 5\n')
    vim.fn.mkdir(home .. "/system")
    vim.uv.fs_chmod(home .. "/trash", 493)
    local real_home = vim.env.HOME
    vim.env.HOME, apply.system_trash = home, home .. "/trash"
    vim.fn.has = function(what)
        return what == "mac" and 1 or has(what)
    end
    local actions = vim.tbl_map(function(name)
        return { kind = "delete", path = root .. "/" .. name }
    end, { "a.txt", "stays.txt", "b c.txt" })
    vim.uv.os_get_passwd = function()
        return { homedir = home }
    end
    local ok, problem, _, done = apply.apply(actions, root, true)
    -- With the home of somebody else the program is left alone
    vim.uv.os_get_passwd = passwd
    t.write(root .. "/other.txt", "other")
    local other = delete(root, "other.txt")
    vim.env.HOME, apply.system_trash, vim.fn.has = real_home, program, has
    assert(ok and other, problem)
    t.equal(#done, 3)
    t.equal(t.read(home .. "/calls"), "call\n")
    t.equal(t.read(home .. "/system/b c.txt"), "bravo")
    t.equal(t.read(home .. "/.Trash/stays.txt"), "left")
    t.equal(t.read(home .. "/.Trash/other.txt"), "other")
end)
