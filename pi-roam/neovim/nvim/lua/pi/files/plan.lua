-- What the edited listings mean: a pure function from lines to actions, or to
-- errors. Every error also names its line, so that the viewer can say it beside that line.
local M = {}

local DIRECTORY_SUFFIX = "/"
local PARENT_ENTRY = "../"

local function exists_on_disk(path)
    return vim.uv.fs_lstat(path) ~= nil
end

local function same_file_on_disk(a, b)
    local first, second = vim.uv.fs_lstat(a), vim.uv.fs_lstat(b)
    return first ~= nil and second ~= nil and first.ino == second.ino and first.dev == second.dev
end

local function is_blank(text)
    return text:match("^%s*$") ~= nil
end

local function is_plain_name(bare)
    if bare == "" or vim.startswith(bare, "/") then
        return false
    end
    for part in vim.gsplit(bare, "/", { plain = true }) do
        if part == "" or part == "." or part == ".." then
            return false
        end
    end
    return true
end

local function has_outer_space(name)
    return name:match("^%s") ~= nil or name:match("%s$") ~= nil
end

local function where(listing, lnum)
    return listing.label and ("line %d in %s"):format(lnum, listing.label) or ("line %d"):format(lnum)
end

-- Errors are texts; `marks` holds { listing, lnum, short text } beside them.
local function add_error(errors, text, listing, lnum, short)
    table.insert(errors, text)
    if listing then
        table.insert(errors.marks, { listing = listing, lnum = lnum, text = short })
    end
end

local function parse_line(listing, line, known, errors)
    local name = line.text
    local here = where(listing, line.lnum)
    if is_blank(name) or name == PARENT_ENTRY then
        return nil
    end
    if #line.sources > 1 then
        add_error(errors, ("%s holds more than one entry; put each on its own line"):format(here), listing, line.lnum, "two entries on one line")
        return nil
    end
    local source = line.sources[1]
    if source and not known[source.path] then
        local gone = source.foreign and "which is no longer in an open listing" or "which is no longer in this listing"
        add_error(errors, ("%s: %s was copied from %s, %s"):format(here, name, source.path, gone), listing, line.lnum, "its original is gone")
        return nil
    end
    local untouched = source and not source.copy and not source.foreign and name == source.name
    if untouched then
        return { lnum = line.lnum, listing = listing, path = source.path, is_directory = source.is_directory, source = source }
    end
    if has_outer_space(name) then
        add_error(errors, ('%s: "%s" starts or ends with a space; remove it'):format(here, name), listing, line.lnum, "a space at the edge")
        return nil
    end
    local is_directory = vim.endswith(name, DIRECTORY_SUFFIX)
    local bare = is_directory and name:gsub("/+$", "") or name
    if not is_plain_name(bare) then
        add_error(errors, ("%s: %s is not a name inside this folder"):format(here, name), listing, line.lnum, "not a name in this folder")
        return nil
    end
    if source and source.is_directory ~= is_directory then
        local was = source.is_directory and "a folder, so its name ends in /" or "a file, so its name has no / at the end"
        add_error(errors, ("%s: %s was %s"):format(here, source.name, was), listing, line.lnum, source.is_directory and "a folder ends in /" or "a file does not end in /")
        return nil
    end
    return { lnum = line.lnum, listing = listing, path = vim.fs.joinpath(listing.directory, bare), is_directory = is_directory, source = source }
end

local function both_name(earlier, entry)
    if earlier.listing == entry.listing and not entry.listing.label then
        return ("lines %d and %d both name %s"):format(earlier.lnum, entry.lnum, entry.path)
    end
    return ("%s and %s both name %s"):format(where(earlier.listing, earlier.lnum), where(entry.listing, entry.lnum), entry.path)
end

local function is_inside(path, folder)
    return vim.startswith(path, folder == "/" and "/" or folder .. "/")
end

function M.plan(directory, originals, lines, options)
    return M.plan_listings({ { directory = directory, originals = originals, lines = lines } }, options)
end

function M.plan_listings(listings, options)
    options = options or {}
    local exists = options.exists or exists_on_disk
    local same_file = options.same_file or same_file_on_disk
    local function key(path)
        return options.case_insensitive and path:lower() or path
    end

    local known, originals = {}, {}
    for _, listing in ipairs(listings) do
        for _, original in ipairs(listing.originals) do
            known[original.path] = original
            table.insert(originals, original)
        end
    end

    local errors, targets = { marks = {} }, {}
    local kept, copies, creates = {}, {}, {}
    for _, listing in ipairs(listings) do
        for _, line in ipairs(listing.lines) do
            local entry = parse_line(listing, line, known, errors)
            if entry then
                local earlier = targets[key(entry.path)]
                if earlier then
                    add_error(errors, both_name(earlier, entry), entry.listing, entry.lnum, "the same name twice")
                end
                targets[key(entry.path)] = entry
                if not entry.source then
                    table.insert(creates, entry)
                elseif entry.source.copy or entry.source.foreign then
                    copies[entry.source.path] = copies[entry.source.path] or {}
                    table.insert(copies[entry.source.path], entry)
                else
                    kept[entry.source.path] = entry
                end
            end
        end
    end
    if #errors > 0 then
        return nil, errors, errors.marks
    end

    local actions, deleted = {}, {}
    for _, original in ipairs(originals) do
        local destinations = vim.list_extend({ kept[original.path] }, copies[original.path] or {})
        if #destinations == 0 then
            deleted[original.path] = original
        else
            for nth, destination in ipairs(destinations) do
                local kind = nth == 1 and "rename" or "copy"
                if kind == "copy" or destination.path ~= original.path then
                    table.insert(actions, { kind = kind, from = original.path, path = destination.path, is_directory = original.is_directory, entry = destination })
                end
            end
        end
    end
    for _, create in ipairs(creates) do
        local same = deleted[create.path]
        if same and same.is_directory == create.is_directory then
            deleted[create.path] = nil
        else
            table.insert(actions, { kind = "create", path = create.path, is_directory = create.is_directory, entry = create })
        end
    end
    local has_creates = #creates > 0
    for _, original in ipairs(originals) do
        if deleted[original.path] then
            if has_creates and original.last_text and original.last_text ~= original.name then
                table.insert(errors, ('%s was renamed to "%s" and then lost track of its line (after a sort or a filter?); undo back to the rename, or save the rename first'):format(original.name, original.last_text))
            end
            table.insert(actions, { kind = "delete", path = original.path, is_directory = original.is_directory })
        end
    end

    local freed, leaving = {}, {}
    for _, action in ipairs(actions) do
        if action.kind == "delete" then
            freed[key(action.path)] = action.path
            table.insert(leaving, action.path)
        elseif action.kind == "rename" then
            freed[key(action.from)] = action.from
            table.insert(leaving, action.from)
        end
    end
    for _, action in ipairs(actions) do
        local source = action.kind == "delete" and action.path or action.from
        for _, folder in ipairs(source and leaving or {}) do
            if is_inside(key(source), key(folder)) then
                table.insert(errors, ("%s is inside %s, which this :w also moves or deletes; save one listing, then the other"):format(source, folder))
            end
        end
    end
    for _, action in ipairs(actions) do
        if action.kind ~= "delete" and exists(action.path) then
            local is_itself = action.kind == "rename" and same_file(action.path, action.from)
            local is_freed = freed[key(action.path)] and same_file(action.path, freed[key(action.path)])
            if not is_itself and not is_freed then
                add_error(errors, ("%s already exists"):format(action.path), action.entry.listing, action.entry.lnum, "already exists")
            end
        end
    end
    if #errors > 0 then
        return nil, errors, errors.marks
    end
    return actions
end

return M
