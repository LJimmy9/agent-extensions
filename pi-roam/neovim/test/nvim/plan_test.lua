-- plan.lua: edited lines in, actions or errors out.
local t = require("lib")
t.test("plan: lines to actions", function()
local plan = require("pi.files.plan")

local DIR = "/d"

local function nothing_exists()
    return false
end

local function same_path(x, y)
    return x == y
end

local function file(name)
    return { path = DIR .. "/" .. name, is_directory = false, name = name }
end

local function folder(name)
    return { path = DIR .. "/" .. name, is_directory = true, name = name .. "/" }
end

local function copy_of(source)
    return vim.tbl_extend("force", source, { copy = true })
end

local function from_another_listing(source)
    return vim.tbl_extend("force", source, { foreign = true })
end

local function lines(...)
    local out = {}
    for lnum, line in ipairs({ ... }) do
        local text, source = line[1], line[2]
        out[lnum] = { lnum = lnum, text = text, sources = source and { source } or {} }
    end
    return out
end

local function kinds(actions)
    local out = {}
    for _, action in ipairs(actions) do
        table.insert(out, action.kind .. " " .. (action.from and action.from .. " -> " or "") .. action.path)
    end
    return out
end

local function options_with(exists, extra)
    return vim.tbl_extend("force", { exists = exists or nothing_exists, same_file = same_path }, extra or {})
end

local function check(name, originals, buffer, expected, exists, extra)
    local actions, errors = plan.plan(DIR, originals, buffer, options_with(exists, extra))
    assert(actions, name .. ": plans without errors\n  got: " .. table.concat(errors or {}, "; "))
    assert(vim.deep_equal(kinds(actions), expected), name .. "\n  got: " .. vim.inspect(kinds(actions)))
end

local function refuses(name, originals, buffer, wanted, exists, extra)
    local actions, errors = plan.plan(DIR, originals, buffer, options_with(exists, extra))
    assert(not actions, name .. ": plans nothing")
    local joined = table.concat(errors, "\n")
    assert(joined:find(wanted, 1, true), name .. "\n  got: " .. joined)
end

local a, b, sub = file("a.txt"), file("b.txt"), folder("sub")

check("an untouched listing plans nothing", { a, sub }, lines({ "../" }, { "sub/", sub }, { "a.txt", a }), {})
check("a removed line deletes its entry", { a, sub }, lines({ "../" }, { "a.txt", a }), { "delete /d/sub" })
check("an edited name renames", { a }, lines({ "c.txt", a }), { "rename /d/a.txt -> /d/c.txt" })
check("a renamed folder keeps its /", { sub }, lines({ "other/", sub }), { "rename /d/sub -> /d/other" })
check("a name with a folder in it moves the entry there", { a }, lines({ "sub/a.txt", a }), { "rename /d/a.txt -> /d/sub/a.txt" })
check("a new line creates a file", {}, lines({ "new.txt" }), { "create /d/new.txt" })
check("a new line ending in / creates a folder", {}, lines({ "new/" }), { "create /d/new" })
check("a nested new line creates it with its parents", {}, lines({ "x/y/z.txt" }), { "create /d/x/y/z.txt" })
check("blank lines are ignored", { a }, lines({ "a.txt", a }, { "" }, { "   " }), {})
local spaced, lead = file("sp.txt "), file(" lead.txt")
check("untouched names with outer spaces are no change", { spaced, lead, a }, lines({ "sp.txt ", spaced }, { " lead.txt", lead }), { "delete /d/a.txt" })
local dup, dup_space = file("dup"), file("dup ")
check('"dup" and "dup " are two names', { dup, dup_space }, lines({ "dup", dup }, { "dup ", dup_space }), {})
check("a pasted copy under a new name copies", { a }, lines({ "a.txt", a }, { "c.txt", copy_of(a) }), { "copy /d/a.txt -> /d/c.txt" })
check("a line cut and put back is no change", { a }, lines({ "a.txt", copy_of(a) }), {})
check("a line cut and put back renamed is a rename", { a }, lines({ "c.txt", copy_of(a) }), { "rename /d/a.txt -> /d/c.txt" })
check("a deleted entry typed again by hand is no change", { a }, lines({ "a.txt" }), {})
check("two names swapped rename both", { a, b }, lines({ "b.txt", a }, { "a.txt", b }), { "rename /d/a.txt -> /d/b.txt", "rename /d/b.txt -> /d/a.txt" }, function()
    return true
end)
check("a ../ line, even a typed one, is never an action", { a }, lines({ "a.txt", a }, { "../" }), {})
check("creates come before deletes in the plan", { a }, lines({ "n.txt" }), { "create /d/n.txt", "delete /d/a.txt" })

refuses("a renamed name ending in a space", { a }, lines({ "c.txt ", a }), "starts or ends with a space")
refuses("a new name starting with a space", {}, lines({ " n.txt" }), "starts or ends with a space")
refuses("a copy of an entry no longer listed", { a }, lines({ "a.txt", a }, { "q.txt", copy_of(b) }), "which is no longer in this listing")
refuses("a line from a listing no longer open", { a }, lines({ "a.txt", a }, { "b.txt", from_another_listing(b) }), "which is no longer in an open listing")

local function in_listing(directory, name, is_directory)
    local bare = is_directory and name:sub(1, -2) or name
    return { path = directory .. "/" .. bare, is_directory = is_directory or false, name = name }
end

local function across(name, listings, expected, extra)
    local actions, errors = plan.plan_listings(listings, options_with(nil, extra))
    if type(expected) == "string" then
        assert(not actions, name .. ": plans nothing")
        local joined = table.concat(errors, "\n")
        assert(joined:find(expected, 1, true), name .. "\n  got: " .. joined)
        return
    end
    assert(actions, name .. ": plans without errors\n  got: " .. table.concat(errors or {}, "; "))
    assert(vim.deep_equal(kinds(actions), expected), name .. "\n  got: " .. vim.inspect(kinds(actions)))
end

local x, y = in_listing("/x", "f.txt"), in_listing("/y", "g.txt")
local xsub, inner = in_listing("/x", "sub/", true), in_listing("/x/sub", "in.txt")
across("a line cut from one listing and put in another moves it", {
    { directory = "/x", originals = { x }, lines = {} },
    { directory = "/y", originals = { y }, lines = lines({ "g.txt", y }, { "f.txt", from_another_listing(x) }) },
}, { "rename /x/f.txt -> /y/f.txt" })
across("a line yanked in one listing and put in another copies it", {
    { directory = "/x", originals = { x }, lines = lines({ "f.txt", x }) },
    { directory = "/y", originals = { y }, lines = lines({ "g.txt", y }, { "h.txt", from_another_listing(x) }) },
}, { "copy /x/f.txt -> /y/h.txt" })
across("a line cut and put in two other listings moves it once and copies it once", {
    { directory = "/x", originals = { x }, lines = {} },
    { directory = "/y", originals = { y }, lines = lines({ "g.txt", y }, { "f.txt", from_another_listing(x) }) },
    { directory = "/z", originals = {}, lines = lines({ "f.txt", from_another_listing(x) }) },
}, { "rename /x/f.txt -> /y/f.txt", "copy /x/f.txt -> /z/f.txt" })
across("two listings swapping files move both", {
    { directory = "/x", originals = { x }, lines = lines({ "g.txt", from_another_listing(y) }) },
    { directory = "/y", originals = { y }, lines = lines({ "f.txt", from_another_listing(x) }) },
}, { "rename /x/f.txt -> /y/f.txt", "rename /y/g.txt -> /x/g.txt" })
across("a line from another listing whose name is taken there is refused", {
    { directory = "/x", originals = { x }, lines = {} },
    { directory = "/y", originals = { in_listing("/y", "f.txt") }, lines = lines({ "f.txt", in_listing("/y", "f.txt") }, { "f.txt", from_another_listing(x) }) },
}, "lines 1 and 2 both name /y/f.txt")
across("an error in another listing names that listing", {
    { directory = "/y", originals = {}, lines = {} },
    { directory = "/x", label = "~/x", originals = {}, lines = lines({ "bad.txt " }) },
}, 'line 1 in ~/x: "bad.txt " starts or ends with a space')
across("moving a file out of a folder that another listing deletes is refused", {
    { directory = "/x", originals = { xsub }, lines = {} },
    { directory = "/x/sub", originals = { inner }, lines = {} },
    { directory = "/y", originals = {}, lines = lines({ "in.txt", from_another_listing(inner) }) },
}, "/x/sub/in.txt is inside /x/sub, which this :w also moves or deletes")
across("a folder moved in one listing while its open listing is left alone moves", {
    { directory = "/x", originals = { xsub }, lines = {} },
    { directory = "/x/sub", originals = { inner }, lines = lines({ "in.txt", inner }) },
    { directory = "/y", originals = {}, lines = lines({ "sub/", from_another_listing(xsub) }) },
}, { "rename /x/sub -> /y/sub" })
local renamed_then_lost = vim.tbl_extend("force", a, { last_text = "aa.txt" })
refuses("a renamed entry whose line lost track, beside a create", { renamed_then_lost }, lines({ "aa2.txt" }), "lost track of its line")
check("a renamed entry deleted on purpose is still a delete", { renamed_then_lost }, lines(), { "delete /d/a.txt" })
refuses("two names that differ only in case, on a case-insensitive disk", { a, b }, lines({ "Q.txt", a }, { "q.txt", b }), "both name", nil, { case_insensitive = true })
refuses("two new names that differ only in case, on a case-insensitive disk", {}, lines({ "X.txt" }, { "x.txt" }), "both name", nil, { case_insensitive = true })
check("two names that differ only in case, on a case-sensitive disk", {}, lines({ "X.txt" }, { "x.txt" }), { "create /d/X.txt", "create /d/x.txt" })
check("a rename that only changes case, where the disk sees the same file", { a }, lines({ "A.txt", a }), { "rename /d/a.txt -> /d/A.txt" }, function()
    return true
end, { case_insensitive = true, same_file = function(x, y) return x:lower() == y:lower() end })
refuses("two lines with one name", { a }, lines({ "a.txt", a }, { "a.txt", copy_of(a) }), "both name /d/a.txt")
refuses("a name that leaves the folder", { a }, lines({ "../a.txt", a }), "is not a name inside this folder")
refuses("an absolute name", {}, lines({ "/etc/x" }), "is not a name inside this folder")
refuses("a file turned into a folder", { a }, lines({ "a.txt/", a }), "was a file")
refuses("a folder turned into a file", { sub }, lines({ "sub", sub }), "was a folder")
refuses("a line holding two entries", { a, b }, { { lnum = 1, text = "a.txt b.txt", sources = { a, b } } }, "holds more than one entry")
refuses("a name already on disk", {}, lines({ "taken.txt" }), "/d/taken.txt already exists", function(path)
    return path == "/d/taken.txt"
end)
end)
