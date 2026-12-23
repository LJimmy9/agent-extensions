-- The file viewer: a folder is a text you edit. Rename by changing a name, make
-- a file by writing one, delete a line to throw a file away, yank and put to
-- copy; :w does it. Beside every changed line stands what :w will do with it.
--
-- plan.lua turns the edited lines into actions, apply.lua carries them out.
-- Each line of the listing carries a mark that says which file it came from, so
-- names survive any reordering.
local api = vim.api
local util = require("pi.util")
local icons = require("pi.icons")
local plan = require("pi.files.plan")
local apply = require("pi.files.apply")

local M = {}

local PREFIX = "pi-files://"
local PARENT = "../"
local REFRESH_DELAY_MS = 100
local REFRESH_MAX_WAIT_MS = 500
-- Larger folders get their hints when the user pauses, not on every letter.
local LIVE_LINES = 2000

local ENTRIES = api.nvim_create_namespace("pi.files.entries")
local LOOKS = api.nvim_create_namespace("pi.files.looks")
local HINTS = api.nvim_create_namespace("pi.files.hints")
local UNSHOWN = api.nvim_create_namespace("pi.files.unshown")

local SORTS = {
    { name = "name" },
    { name = "newest first", field = "mtime" },
    { name = "largest first", field = "size" },
}

local show_hidden = false
local sort = 1
local last_yank = nil
-- What the last save renamed, to take back with u: { buf, { [new path] = old name } }
local last_renames = nil

-- buf -> { folder, sources (mark id -> source), originals, snapshot, last_texts, stale, watcher, hidden, problem }
local listings = {}

-- Small helpers -----------------------------------------------------------------

local function absolute(path)
    path = vim.fs.normalize(vim.fn.fnamemodify(path, ":p"))
    return path ~= "/" and (path:gsub("/+$", "")) or path
end

local function has_parent(folder)
    return vim.fs.dirname(folder) ~= folder
end

local function is_blank(line)
    return line:match("^%s*$") ~= nil
end

function M.folder_of(buf)
    return listings[buf] and listings[buf].folder or api.nvim_buf_get_name(buf):sub(#PREFIX + 1)
end

local function short_folder(folder)
    local shown = util.relative(folder)
    if shown == "." then
        return vim.fs.basename(folder) .. "/"
    end
    return shown:gsub("/$", "") .. "/"
end

-- Reading a folder ----------------------------------------------------------------

local function natural(name)
    return (name:lower():gsub("%d+", function(digits)
        return ("%012d"):format(tonumber(digits:sub(1, 12)) or 0)
    end))
end

local function read_folder(folder)
    local entries, hidden, unshown = {}, 0, 0
    local handle, problem = vim.uv.fs_scandir(folder)
    if not handle then
        return entries, hidden, problem, unshown
    end
    local field = SORTS[sort].field
    while true do
        local name, kind = vim.uv.fs_scandir_next(handle)
        if not name then
            break
        end
        if name:find("\n", 1, true) then
            unshown = unshown + 1 -- cannot be a line
        elseif not show_hidden and name:sub(1, 1) == "." then
            hidden = hidden + 1
        else
            local path = vim.fs.joinpath(folder, name)
            local entry = { bare = name, path = path }
            local stat
            if kind == "link" then
                entry.link = vim.uv.fs_readlink(path) or "?"
            end
            if kind == "link" or kind == nil or kind == "unknown" or field then
                stat = vim.uv.fs_stat(path)
                kind = stat and stat.type or "file"
                entry.broken = entry.link and not stat
            end
            entry.is_directory = kind == "directory"
            entry.name = entry.is_directory and name .. "/" or name
            if field then
                entry.order = stat and (field == "mtime" and stat.mtime.sec or stat.size) or 0
            else
                entry.order = natural(name)
            end
            entries[#entries + 1] = entry
        end
    end
    table.sort(entries, function(a, b)
        if a.is_directory ~= b.is_directory then
            return a.is_directory
        elseif a.order ~= b.order then
            if field then
                return a.order > b.order
            end
            return a.order < b.order
        end
        return a.bare < b.bare
    end)
    return entries, hidden, nil, unshown
end

-- Which file a line came from -------------------------------------------------------

local function mark_entry(buf, row, source)
    local id = api.nvim_buf_set_extmark(buf, ENTRIES, row, 0, { invalidate = true })
    listings[buf].sources[id] = source
end

-- row (0-based) -> sources, for the whole listing at once
local function all_sources(buf)
    local rows, known = {}, listings[buf].sources
    for _, mark in ipairs(api.nvim_buf_get_extmarks(buf, ENTRIES, 0, -1, { details = true })) do
        local source = known[mark[1]]
        if source and not mark[4].invalid then
            rows[mark[2]] = rows[mark[2]] or {}
            table.insert(rows[mark[2]], source)
        end
    end
    return rows
end

local function take_snapshot(buf, lines, rows)
    local listing, snapshot = listings[buf], {}
    for row, line in ipairs(lines) do
        local found = rows[row - 1]
        if found and #found == 1 then
            snapshot[line] = found[1]
            if not found[1].copy then
                listing.last_texts[found[1].path] = line
            end
        end
    end
    listing.snapshot = snapshot
end

local function remember_yank(buf)
    local yanked = {}
    for _, line in ipairs(vim.v.event.regcontents or {}) do
        yanked[line] = listings[buf].snapshot[line]
    end
    last_yank = { buf = buf, sources = yanked }
end

local function lost_entry_named(listing, line, claimed)
    for _, original in ipairs(listing.originals) do
        if not claimed[original.path] and (listing.last_texts[original.path] or original.name) == line then
            return original
        end
    end
end

-- After an edit: lines that lost their mark (deleted and put back, moved by
-- :sort) get it again, and lines put from a yank are marked as copies.
local function track(buf)
    local listing = listings[buf]
    local lines, rows = api.nvim_buf_get_lines(buf, 0, -1, false), all_sources(buf)
    take_snapshot(buf, lines, rows)
    local claimed, unmarked = {}, {}
    for row, line in ipairs(lines) do
        local found = rows[row - 1]
        for _, source in ipairs(found or {}) do
            if not source.copy and not source.foreign then
                claimed[source.path] = true
            end
        end
        if not found and not is_blank(line) and line ~= PARENT then
            unmarked[#unmarked + 1] = row
        end
    end
    if #unmarked == 0 then
        return
    end
    for _, row in ipairs(unmarked) do
        local line = lines[row]
        local lost = lost_entry_named(listing, line, claimed)
        local yanked = last_yank and last_yank.sources[line]
        if lost then
            claimed[lost.path] = true
            mark_entry(buf, row - 1, lost)
        elseif yanked then
            local same = last_yank.buf == buf
            mark_entry(buf, row - 1, {
                path = yanked.path, is_directory = yanked.is_directory, name = yanked.name, link = yanked.link,
                copy = same or nil, foreign = not same or nil,
            })
        end
    end
    take_snapshot(buf, lines, all_sources(buf))
end

-- What :w would do ------------------------------------------------------------------

local function same_file(a, b)
    local first, second = vim.uv.fs_lstat(a), vim.uv.fs_lstat(b)
    return first ~= nil and second ~= nil and first.ino == second.ino and first.dev == second.dev
end

local insensitive = {}

-- Whether "a.txt" and "A.txt" are the same file in this folder.
local function is_case_insensitive(folder)
    if insensitive[folder] == nil then
        local swapped = folder:gsub("%a", function(letter)
            return letter:lower() == letter and letter:upper() or letter:lower()
        end)
        insensitive[folder] = swapped ~= folder and same_file(folder, swapped)
    end
    return insensitive[folder]
end

local function open_listings(first)
    local found = { first }
    for buf in pairs(listings) do
        if buf ~= first and api.nvim_buf_is_loaded(buf) then
            found[#found + 1] = buf
        end
    end
    table.sort(found, function(a, b)
        if a == first or b == first then
            return a == first and b ~= first
        end
        return a < b
    end)
    return found
end

local function current_plan(buf)
    local bufs, parts, case_insensitive = open_listings(buf), {}, false
    for _, each in ipairs(bufs) do
        local listing, lines = listings[each], {}
        local rows = all_sources(each)
        for row, text in ipairs(api.nvim_buf_get_lines(each, 0, -1, false)) do
            lines[row] = { lnum = row, text = text, sources = rows[row - 1] or {} }
        end
        case_insensitive = case_insensitive or is_case_insensitive(listing.folder)
        parts[#parts + 1] = {
            buf = each,
            directory = listing.folder,
            label = each ~= buf and short_folder(listing.folder) or nil,
            originals = vim.tbl_map(function(original)
                return vim.tbl_extend("force", original, { last_text = listing.last_texts[original.path] })
            end, listing.originals),
            lines = lines,
        }
    end
    local actions, errors, marks = plan.plan_listings(parts, { case_insensitive = case_insensitive })
    return actions, errors, marks, bufs
end

-- How it looks -----------------------------------------------------------------------

local function draw_icons(buf, first, last)
    first, last = first or 0, last or -1
    api.nvim_buf_clear_namespace(buf, LOOKS, first, last)
    local rows = all_sources(buf)
    for nth, line in ipairs(api.nvim_buf_get_lines(buf, first, last, false)) do
        if not is_blank(line) then
            local row = first + nth - 1
            local source = rows[row] and rows[row][1]
            local is_folder = vim.endswith(line, "/")
            local glyph, group
            if line == PARENT then
                glyph, group = icons.get("parent")
            elseif source and source.link then
                glyph, group = icons.get("link")
            elseif is_folder then
                glyph, group = icons.get("folder")
            else
                glyph, group = icons.file(line)
            end
            if glyph then
                api.nvim_buf_set_extmark(buf, LOOKS, row, 0, {
                    virt_text = { { glyph, group } },
                    virt_text_pos = "inline",
                    right_gravity = false,
                })
            end
            if is_folder then
                api.nvim_buf_set_extmark(buf, LOOKS, row, 0, {
                    end_col = #line,
                    hl_group = line == PARENT and "PiTitleMuted" or "PiFolder",
                    hl_mode = "combine",
                })
            end
            if source and source.link then
                api.nvim_buf_set_extmark(buf, LOOKS, row, 0, {
                    virt_text = { { "→ " .. util.cut(util.short_home(source.link), 40) .. (source.broken and " (missing)" or ""), "PiQuiet" } },
                    virt_text_pos = "eol",
                    hl_mode = "combine",
                })
            end
        end
    end
end

local function hint(buf, lnum, text, group)
    api.nvim_buf_set_extmark(buf, HINTS, lnum - 1, 0, {
        virt_text = { { text .. " ", group } },
        virt_text_pos = "eol_right_align",
        hl_mode = "combine",
        priority = 200,
    })
end

local function describe(action, listing)
    if action.kind == "create" then
        return action.is_directory and "new folder" or "new", "PiNew"
    end
    local from_folder, from_name = vim.fs.dirname(action.from), vim.fs.basename(action.from)
    if action.is_directory then
        from_name = from_name .. "/"
    end
    local elsewhere = from_folder ~= listing.directory
    local source = elsewhere and util.relative(action.from) .. (action.is_directory and "/" or "") or from_name
    if action.kind == "copy" then
        return "copy of " .. source, "PiMoved"
    elseif elsewhere then
        if vim.fs.basename(action.path) == vim.fs.basename(action.from) then
            return "moved from " .. short_folder(from_folder), "PiMoved"
        end
        return "moved, was " .. source, "PiMoved"
    elseif vim.fs.dirname(action.path) ~= from_folder then
        return "moves to " .. short_folder(vim.fs.dirname(action.path)), "PiMoved"
    end
    return "was " .. source, "PiMoved"
end

-- Says at the right of each changed line what :w will do, and counts it for the
-- title line. A line deleted here and put in another folder shows there.
local function show_plan(buf)
    local actions, errors, marks, bufs = current_plan(buf)
    for _, each in ipairs(bufs) do
        api.nvim_buf_clear_namespace(each, HINTS, 0, -1)
        listings[each].count, listings[each].trash, listings[each].problem = 0, 0, nil
    end
    if not actions then
        for _, mark in ipairs(marks or {}) do
            hint(mark.listing.buf, mark.lnum, mark.text, "PiGone")
        end
        for _, each in ipairs(bufs) do
            if vim.bo[each].modified then
                listings[each].problem = errors[1]
            end
        end
    else
        local trash = 0
        for _, action in ipairs(actions) do
            if action.kind == "delete" then
                trash = trash + 1
            else
                hint(action.entry.listing.buf, action.entry.lnum, describe(action, action.entry.listing))
            end
        end
        for _, each in ipairs(bufs) do
            if vim.bo[each].modified then
                listings[each].count, listings[each].trash = #actions, trash
            end
        end
    end
    require("pi.statusline").redraw()
end

local function draw_empty(buf)
    local listing = listings[buf]
    if #listing.originals > 0 or vim.bo[buf].modified or (listing.unshown or 0) > 0 then
        return
    end
    local text = "Empty folder"
    if listing.unreadable then
        text = "No permission to read this folder"
    elseif listing.hidden > 0 then
        text = ("Only hidden files. g. shows %s"):format(listing.hidden == 1 and "it" or "all " .. listing.hidden)
    end
    api.nvim_buf_set_extmark(buf, HINTS, 0, 0, {
        virt_lines = { { { icons.shown and "  " or "", "" }, { text, "PiQuiet" } } },
    })
end

-- Names with a line break in them
local function draw_unshown(buf)
    api.nvim_buf_clear_namespace(buf, UNSHOWN, 0, -1)
    local count = listings[buf].unshown or 0
    if count > 0 then
        local text = util.plural(count, "name") .. " can't be shown here: there is a line break in " .. (count == 1 and "it" or "them")
        api.nvim_buf_set_extmark(buf, UNSHOWN, api.nvim_buf_line_count(buf) - 1, 0, {
            virt_lines = { { { icons.shown and "  " or "", "" }, { text, "PiQuiet" } } },
        })
    end
end

function M.redraw()
    for buf in pairs(listings) do
        if api.nvim_buf_is_loaded(buf) then
            draw_icons(buf)
        end
    end
end

-- The title line: the folder, and what waits for :w.
function M.title(buf, width)
    local listing = listings[buf]
    if not listing then
        return ""
    end
    local shown = short_folder(listing.folder)
    local above, own = shown:match("^(.*/)([^/]+/)$")
    above, own = above or "", own or shown
    local right, group = "", "PiTitleFaint"
    if vim.bo[buf].modified and listing.problem then
        right, group = ":w cannot apply this yet", "PiGone"
    elseif vim.bo[buf].modified and (listing.count or 0) > 0 then
        right, group = util.plural(listing.count, "change"), "PiTitleMark"
        if listing.trash > 0 then
            right = right .. (", %d to the trash"):format(listing.trash)
        end
        right = right .. "  :w applies"
    elseif sort > 1 then
        right = SORTS[sort].name
    end
    if util.width(right) > width - 12 then
        right = right:match("^(%d+ changes?)")
        right = right and right .. "  :w applies" or ""
        if util.width(right) > width - 12 then
            right = right:match("^(%d+ changes?)") or ""
        end
    end
    local room = width - 3 - util.width(right)
    own = util.cut(own, room)
    above = util.cut_left(above, math.max(0, room - util.width(own)))
    return "%#PiTitleFaint# " .. util.escape_status(above)
        .. "%#PiTitle#" .. util.escape_status(own)
        .. "%=%#" .. group .. "#" .. util.escape_status(right) .. " "
end

-- Showing a folder --------------------------------------------------------------------

local function render(buf)
    local listing = listings[buf]
    local entries, hidden, problem, unshown = read_folder(listing.folder)
    local lines = has_parent(listing.folder) and { PARENT } or {}
    local offset = #lines
    for _, entry in ipairs(entries) do
        lines[#lines + 1] = entry.name
    end
    vim.bo[buf].modifiable = true
    -- Undo never goes back past a save: old lines would come back as new files
    local undolevels = vim.bo[buf].undolevels
    vim.bo[buf].undolevels = -1
    api.nvim_buf_set_lines(buf, 0, -1, false, lines)
    vim.bo[buf].undolevels = undolevels
    listing.undo_from = vim.fn.undotree(buf).seq_cur
    api.nvim_buf_clear_namespace(buf, ENTRIES, 0, -1)
    api.nvim_buf_clear_namespace(buf, HINTS, 0, -1)
    listing.sources, listing.originals, listing.last_texts = {}, entries, {}
    listing.hidden, listing.unreadable, listing.unshown = hidden, problem ~= nil, unshown
    listing.stale, listing.count, listing.trash, listing.problem = nil, 0, 0, nil
    for nth, entry in ipairs(entries) do
        mark_entry(buf, offset + nth - 1, entry)
    end
    if last_yank and last_yank.buf == buf then
        last_yank = nil
    end
    vim.bo[buf].modified = false
    draw_icons(buf)
    take_snapshot(buf, lines, all_sources(buf))
    draw_empty(buf)
    draw_unshown(buf)
end

-- After a save that stopped half way: the listing shows the folder as it is now, and
-- what was not done is still there as an edit.
local function render_rest(buf, actions, done)
    local listing = listings[buf]
    local is_done, at, wanted_gone = {}, {}, {}
    for _, action in ipairs(done) do
        is_done[action] = true
    end
    for _, action in ipairs(actions) do
        if action.entry and action.entry.listing.buf == buf then
            at[action.entry.lnum] = action
        elseif action.kind == "delete" and not is_done[action] then
            wanted_gone[action.path] = true
        end
    end
    -- A line that went to another listing is a pending change of this one too
    for _, action in ipairs(actions) do
        if action.kind == "rename" and not is_done[action] then
            wanted_gone[action.from] = true
        end
    end
    local rows, before = all_sources(buf), api.nvim_buf_get_lines(buf, 0, -1, false)
    local entries, hidden, problem, unshown = read_folder(listing.folder)
    local by_path, shown = {}, {}
    for _, entry in ipairs(entries) do
        by_path[entry.path] = entry
    end
    local lines, marks = {}, {}
    for lnum, line in ipairs(before) do
        local action, source = at[lnum], rows[lnum - 1] and rows[lnum - 1][1]
        local entry, keep = source, true
        if action and is_done[action] then
            entry = by_path[action.path]
            keep = entry ~= nil
            line = entry and entry.name or line
        elseif source and not source.foreign then
            entry = by_path[source.path]
            keep = entry ~= nil
            if entry and source.copy then
                entry = vim.tbl_extend("force", source, {})
            end
        end
        if keep then
            lines[#lines + 1] = line
            marks[#lines] = entry
            if entry and not entry.copy and not entry.foreign then
                shown[entry.path] = true
            end
        end
    end
    for _, entry in ipairs(entries) do
        if not shown[entry.path] and not wanted_gone[entry.path] then
            lines[#lines + 1] = entry.name
            marks[#lines] = entry
        end
    end
    vim.bo[buf].modifiable = true
    local undolevels = vim.bo[buf].undolevels
    vim.bo[buf].undolevels = -1
    api.nvim_buf_set_lines(buf, 0, -1, false, lines)
    vim.bo[buf].undolevels = undolevels
    listing.undo_from = vim.fn.undotree(buf).seq_cur
    api.nvim_buf_clear_namespace(buf, ENTRIES, 0, -1)
    listing.sources, listing.originals, listing.last_texts = {}, entries, {}
    listing.hidden, listing.unreadable, listing.unshown = hidden, problem ~= nil, unshown
    listing.stale = true
    for nth, entry in pairs(marks) do
        mark_entry(buf, nth - 1, entry)
    end
    vim.bo[buf].modified = true
    draw_icons(buf)
    take_snapshot(buf, lines, all_sources(buf))
    draw_unshown(buf)
end

local function render_keeping_cursor(buf)
    local cursors = {}
    for _, win in ipairs(vim.fn.win_findbuf(buf)) do
        local lnum = api.nvim_win_get_cursor(win)[1]
        cursors[win] = { lnum = lnum, entry = api.nvim_buf_get_lines(buf, lnum - 1, lnum, false)[1] }
    end
    render(buf)
    local shown = api.nvim_buf_get_lines(buf, 0, -1, false)
    for win, cursor in pairs(cursors) do
        local lnum = vim.fn.index(shown, cursor.entry) + 1
        api.nvim_win_set_cursor(win, { math.max(1, lnum > 0 and lnum or math.min(cursor.lnum, #shown)), 0 })
    end
end

local function refresh(buf)
    if not listings[buf] or not api.nvim_buf_is_loaded(buf) then
        return
    elseif vim.bo[buf].modified or api.nvim_get_mode().mode:sub(1, 1) == "i" and buf == api.nvim_get_current_buf() then
        listings[buf].stale = true
        return
    end
    render_keeping_cursor(buf)
end

local function close_handle(handle)
    if handle and not handle:is_closing() then
        handle:close()
    end
end

local function stop_watching(buf)
    local watcher = listings[buf] and listings[buf].watcher
    if watcher then
        listings[buf].watcher = nil
        close_handle(watcher.event)
        close_handle(watcher.timer)
    end
end

-- Outside changes come in bursts: wait for a pause, but not for ever.
local function watch(buf)
    stop_watching(buf)
    local event, timer = vim.uv.new_fs_event(), vim.uv.new_timer()
    if not event or not timer then
        close_handle(event)
        close_handle(timer)
        return
    end
    local watcher = { event = event, timer = timer }
    listings[buf].watcher = watcher
    local started = event:start(listings[buf].folder, {}, function(problem)
        if problem or not listings[buf] or listings[buf].watcher ~= watcher then
            return
        end
        local now = vim.uv.now()
        watcher.since = watcher.since or now
        timer:stop()
        timer:start(math.max(0, math.min(REFRESH_DELAY_MS, watcher.since + REFRESH_MAX_WAIT_MS - now)), 0, vim.schedule_wrap(function()
            watcher.since = nil
            if listings[buf] and listings[buf].watcher == watcher then
                refresh(buf)
            end
        end))
    end)
    if not started then
        stop_watching(buf)
    end
end

-- Saving ------------------------------------------------------------------------------

-- Small changes are saved at once: no delete, at most one move, one copy and five new files
-- need no question.
local function is_simple(actions)
    local count = { create = 0, rename = 0, copy = 0, delete = 0 }
    for _, action in ipairs(actions) do
        count[action.kind] = count[action.kind] + 1
    end
    return count.delete == 0 and count.rename <= 1 and count.copy <= 1 and count.create <= 5
end

local function common_folder(folders)
    local common = folders[1]
    for _, folder in ipairs(folders) do
        while folder ~= common and not vim.startswith(folder, common == "/" and "/" or common .. "/") do
            common = vim.fs.dirname(common)
        end
    end
    return common
end

local function folder_for(buf, actions)
    local folders = { listings[buf].folder }
    for _, action in ipairs(actions) do
        folders[#folders + 1] = vim.fs.dirname(action.path)
        if action.from then
            folders[#folders + 1] = vim.fs.dirname(action.from)
        end
    end
    return common_folder(folders)
end

local wipe = util.drop

-- Gives a buffer another name. Neovim keeps an empty buffer with the old one.
local function set_name(buf, path)
    local others = {}
    for _, other in ipairs(api.nvim_list_bufs()) do
        others[other] = true
    end
    local ok = pcall(api.nvim_buf_set_name, buf, path)
    for _, other in ipairs(api.nvim_list_bufs()) do
        if not others[other] then
            wipe(other)
        end
    end
    return ok and util.canonical(api.nvim_buf_get_name(buf)) == util.canonical(path)
end

local function free_name(path, word)
    for nth = 1, 1000 do
        local name = ("%s (%s%s)"):format(path, word, nth > 1 and " " .. nth or "")
        if vim.fn.bufnr("^" .. vim.fn.escape(name, "\\*?[]{},^$~") .. "$") == -1 and not vim.uv.fs_lstat(name) then
            return name
        end
    end
end

-- Another buffer has the name that a renamed file gets: its own file was deleted.
-- Unsaved text stays, under a name that is free; the rest gives way.
local function make_way(path, buf)
    for _, other in ipairs(api.nvim_list_bufs()) do
        local name = api.nvim_buf_get_name(other)
        if other ~= buf and name ~= "" and util.canonical(name) == path then
            if api.nvim_buf_is_loaded(other) and vim.bo[other].modified and util.is_file(other) then
                set_name(other, free_name(path, "deleted"))
            else
                for _, win in ipairs(vim.fn.win_findbuf(other)) do
                    api.nvim_win_set_buf(win, buf)
                end
                wipe(other)
            end
        end
    end
end

-- Open buffers follow their files. The names can go round in a circle, so all of
-- them are given up first.
local function follow_renames(done)
    local moves = {}
    for _, buf in ipairs(api.nvim_list_bufs()) do
        local name = api.nvim_buf_get_name(buf)
        if name ~= "" and util.is_file(buf) then
            name = util.canonical(name)
            local best
            for _, action in ipairs(done) do
                local old = action.kind == "rename" and action.old
                if old and (name == old or vim.startswith(name, old .. "/")) and (not best or #old > #best.old) then
                    best = action
                end
            end
            if best and api.nvim_buf_is_loaded(buf) then
                moves[#moves + 1] = { buf = buf, path = util.canonical(best.path) .. name:sub(#best.old + 1), state = vim.deepcopy(require("pi.disk").state(buf)) }
            elseif best then
                wipe(buf) -- only a name
            end
        end
    end
    for _, move in ipairs(moves) do
        set_name(move.buf, free_name(move.path, "moving"))
    end
    for _, move in ipairs(moves) do
        make_way(move.path, move.buf)
        if not set_name(move.buf, move.path) then
            util.error("The text of " .. util.relative(move.path) .. " is open under another name: " .. vim.fs.basename(api.nvim_buf_get_name(move.buf)))
        end
        require("pi.disk").adopt(move.buf, move.state)
    end
end

local function follow_buffers(done)
    follow_renames(done)
    for _, action in ipairs(done) do
        if action.kind == "delete" then
            for _, buf in ipairs(api.nvim_list_bufs()) do
                local name = api.nvim_buf_get_name(buf)
                name = name ~= "" and util.canonical(name) or name
                if (name == action.old or vim.startswith(name, action.old .. "/")) and util.is_file(buf)
                    and not vim.bo[buf].modified and #vim.fn.win_findbuf(buf) == 0 and not vim.uv.fs_lstat(name) then
                    pcall(api.nvim_buf_delete, buf, {})
                end
            end
        end
    end
end

-- Listings of folders that were renamed or are gone.
local function follow_listings(done)
    for _, action in ipairs(done) do
        if action.is_directory and (action.kind == "rename" or action.kind == "delete") then
            local old = action.from or action.path
            for _, buf in ipairs(vim.tbl_keys(listings)) do
                local listing = listings[buf]
                if listing.folder == old or vim.startswith(listing.folder, old .. "/") then
                    if #vim.fn.win_findbuf(buf) == 0 then
                        util.drop(buf)
                    end
                end
            end
        end
    end
end

local function problem_lines(text)
    local lines = {}
    for line in vim.gsplit(text, "\n", { plain = true }) do
        lines[#lines + 1] = { { line, line:find("^Done") and "PiMuted" or "PiNote" } }
    end
    return lines
end

local function save(buf, target)
    if target ~= api.nvim_buf_get_name(buf) then
        util.error("A folder is saved with a plain :w")
        return
    end
    for _, each in ipairs(open_listings(buf)) do
        track(each)
    end
    local actions, errors, _, bufs = current_plan(buf)
    if not actions then
        show_plan(buf)
        for nth, line in ipairs(errors) do
            errors[nth] = line:gsub(vim.pesc(listings[buf].folder .. "/"), "")
        end
        require("pi.ask").tell("Nothing was changed", problem_lines(table.concat(errors, "\n")))
        return
    end
    local function render_all()
        for _, each in ipairs(bufs) do
            if api.nvim_buf_is_loaded(each) and listings[each] then
                render_keeping_cursor(each)
            end
        end
    end
    if #actions == 0 then
        render_all()
        return
    end
    local folder, to_trash = folder_for(buf, actions), apply.has_trash()
    if not is_simple(actions) then
        local lines = apply.describe(actions, folder, to_trash)
        local gone = vim.iter(actions):any(function(action)
            return action.kind == "delete"
        end)
        if gone and not to_trash then
            lines[#lines + 1] = {}
            lines[#lines + 1] = { { "There is no trash here: deleted files are gone for good.", "PiGone" } }
        end
        local answer = require("pi.ask").ask({
            title = ("Apply %s in %s?"):format(util.plural(#actions, "change"), short_folder(folder)),
            lines = lines,
            buttons = { { "y", "Apply" }, { "n", "Cancel" } },
            cancel = "n",
        })
        if answer ~= "y" then
            return
        end
    end
    for _, action in ipairs(actions) do
        action.old = util.canonical(action.from or action.path) -- while its folder is there
    end
    local applied, problem, changed, done = apply.apply(actions, folder, to_trash)
    follow_buffers(done or {})
    if applied or changed then
        if applied then
            render_all()
        else
            for _, each in ipairs(bufs) do
                if api.nvim_buf_is_loaded(each) and listings[each] then
                    render_rest(each, actions, done or {})
                end
            end
            show_plan(buf)
        end
        follow_listings(done or {})
        last_renames = { buf = buf, names = {} }
        for _, action in ipairs(done or {}) do
            if action.kind == "rename" and vim.fs.dirname(action.path) == vim.fs.dirname(action.from) then
                last_renames.names[action.path] = vim.fs.basename(action.from) .. (action.is_directory and "/" or "")
            end
        end
    end
    if problem then
        require("pi.ask").tell(applied and "Applied, but" or changed and "Only a part was applied" or "Not applied", problem_lines((problem:gsub(vim.pesc(folder .. "/"), ""))))
    else
        util.say(util.plural(#actions, "change") .. " applied")
    end
end

-- u with nothing left to undo: the names from before the last save come back as
-- an edit, which :w applies like any other.
local function undo(buf)
    if vim.fn.undotree().seq_cur > listings[buf].undo_from or vim.v.count > 0 then
        return vim.cmd("silent! normal! " .. (vim.v.count > 0 and vim.v.count or "") .. "u")
    end
    if not last_renames or last_renames.buf ~= buf or not next(last_renames.names) then
        util.say("Nothing to undo")
        return
    end
    local rows, back = all_sources(buf), 0
    for row, sources in pairs(rows) do
        local old = last_renames.names[sources[1].path]
        if old then
            local line = api.nvim_buf_get_lines(buf, row, row + 1, false)[1]
            api.nvim_buf_set_text(buf, row, 0, row, #line, { old })
            back = back + 1
        end
    end
    last_renames = nil
    if back > 0 then
        util.say(back == 1 and "The old name is back. :w applies it" or "The old names are back. :w applies them")
    end
end

-- Opening -------------------------------------------------------------------------------

local function put_cursor(entry)
    local lines = api.nvim_buf_get_lines(0, 0, -1, false)
    local lnum = entry and vim.fn.index(lines, entry) + 1 or 0
    if lnum == 0 then
        lnum = lines[1] == PARENT and #lines > 1 and 2 or 1
    end
    api.nvim_win_set_cursor(0, { lnum, 0 })
end

local function window_options()
    vim.wo[0][0].wrap = false
    vim.wo[0][0].number = true
    vim.wo[0][0].cursorline = true
end

local function set_up(buf, folder)
    listings[buf] = { folder = folder, sources = {}, originals = {}, last_texts = {}, snapshot = {}, hidden = 0 }
    vim.bo[buf].buftype = "acwrite"
    vim.bo[buf].bufhidden = "hide"
    vim.bo[buf].buflisted = false
    vim.bo[buf].swapfile = false
    vim.bo[buf].filetype = "pi-files"

    local function map(lhs, action, desc)
        vim.keymap.set("n", lhs, action, { buffer = buf, nowait = true, desc = desc })
    end
    for _, key in ipairs(require("pi.files.keys")) do
        map(key[1], function()
            M.actions[key[2]](buf)
        end, key[3])
    end
    map("u", function()
        undo(buf)
    end, "Undo")
    map("<2-LeftMouse>", function()
        util.end_click()
        M.actions.enter(buf)
    end, "Open the file or folder")
    -- On a phone one tap opens, unless the user is in the middle of an edit. Neovim gets the
    -- key too: without it the button would count as held down from then on.
    vim.keymap.set("n", "<LeftRelease>", function()
        if require("pi.host").touch() and not vim.bo[buf].modified and vim.fn.getmousepos().line > 0 then
            vim.schedule(function()
                if api.nvim_get_current_buf() == buf and listings[buf] then
                    M.actions.enter(buf)
                end
            end)
        end
        return "<LeftRelease>"
    end, { buffer = buf, nowait = true, expr = true, desc = "Open the file or folder" })

    local group = api.nvim_create_augroup("pi.files." .. buf, { clear = true })
    local function on(event, callback)
        api.nvim_create_autocmd(event, { group = group, buffer = buf, callback = callback })
    end
    on("BufWriteCmd", function(event)
        save(buf, event.match)
    end)
    on("TextYankPost", function()
        remember_yank(buf)
    end)
    local function settle()
        if vim.bo[buf].modified then
            show_plan(buf)
            return
        end
        api.nvim_buf_clear_namespace(buf, HINTS, 0, -1)
        draw_empty(buf)
        for each in pairs(listings) do
            if each ~= buf and api.nvim_buf_is_loaded(each) and vim.bo[each].modified then
                show_plan(each)
                break
            end
        end
        if listings[buf].stale then
            vim.schedule(function()
                refresh(buf)
            end)
        end
    end
    on("TextChanged", function()
        track(buf)
        draw_icons(buf)
        settle()
    end)
    on("TextChangedI", function()
        if api.nvim_buf_line_count(buf) <= LIVE_LINES then
            draw_icons(buf)
            show_plan(buf)
        else
            local row = api.nvim_win_get_cursor(0)[1] - 1
            draw_icons(buf, row, row + 1)
        end
    end)
    on("InsertLeave", function()
        if listings[buf] and listings[buf].stale and not vim.bo[buf].modified then
            vim.schedule(function()
                refresh(buf)
            end)
        end
    end)
    on("BufWinEnter", window_options)
    -- :bd takes the keys and the type away too: the next look starts anew
    on("BufUnload", function()
        stop_watching(buf)
        listings[buf] = nil
    end)
    render(buf)
    watch(buf)
end

-- Shows a folder in the current window, the cursor on `entry` when given.
function M.open(path, entry)
    local folder = absolute(path)
    if vim.fn.isdirectory(folder) == 0 then
        util.error("This folder is gone: " .. util.relative(folder))
        return
    end
    local from = api.nvim_get_current_buf()
    if not listings[from] then
        vim.w.pi_files_from = from
    end
    local buf = vim.fn.bufnr("^" .. vim.fn.escape(PREFIX .. folder, "\\*?[]{},^$~") .. "$")
    if buf < 0 then
        buf = api.nvim_create_buf(false, false)
        api.nvim_buf_set_name(buf, PREFIX .. folder)
        set_up(buf, folder)
    elseif not listings[buf] then
        vim.fn.bufload(buf) -- BufReadCmd below sets it up
        if not listings[buf] then
            set_up(buf, folder)
        end
    elseif not vim.bo[buf].modified then
        render(buf)
    end
    api.nvim_win_set_buf(0, buf)
    window_options()
    put_cursor(entry)
end

-- The folder of the current file, with the cursor on it.
function M.open_here()
    local buf = api.nvim_get_current_buf()
    if listings[buf] then
        M.actions.up(buf)
        return
    end
    local name = api.nvim_buf_get_name(buf)
    if util.is_file(buf) and name ~= "" then
        local folder = vim.fs.dirname(absolute(name))
        if vim.fn.isdirectory(folder) == 1 then
            local base = vim.fs.basename(name)
            if base:sub(1, 1) == "." and not show_hidden and vim.uv.fs_lstat(name) then
                show_hidden = true
            end
            M.open(folder, base)
            return
        end
    end
    M.open(vim.fn.getcwd())
end

-- A buffer Neovim made for a folder (:e src, nvim .) becomes a listing.
function M.take_over(buf)
    local folder = absolute(api.nvim_buf_get_name(buf))
    local from, before = vim.fn.bufnr("#"), vim.w.pi_files_from
    M.open(folder)
    if from > 0 and from ~= buf and not listings[from] then
        vim.w.pi_files_from = from
    else
        vim.w.pi_files_from = before -- :e folder from another folder
    end
    if api.nvim_buf_is_valid(buf) and not listings[buf] then
        util.drop(buf)
        if from > 0 and from ~= buf and api.nvim_buf_is_valid(from) and from ~= api.nvim_get_current_buf() then
            pcall(vim.fn.setreg, "#", from) -- <C-^> goes back to it
        end
    end
end

-- The files on these lines, seen from the working folder.
function M.paths(buf, first, last)
    local rows, paths = all_sources(buf), {}
    for row = first - 1, last - 1 do
        local source = rows[row] and rows[row][1]
        if source then
            paths[#paths + 1] = util.relative(source.path) .. (source.is_directory and "/" or "")
        end
    end
    if #paths == 0 then
        paths[1] = short_folder(listings[buf].folder)
    end
    return paths
end

-- What the keys do ------------------------------------------------------------------------

local function entry_under_cursor(buf)
    local row = api.nvim_win_get_cursor(0)[1] - 1
    local line = api.nvim_buf_get_lines(buf, row, row + 1, false)[1] or ""
    local sources = all_sources(buf)[row]
    return line, sources and sources[1] or nil
end

-- how: nil (this window), "vsplit", "split", "tab"
local function open_entry(buf, how)
    local line, source = entry_under_cursor(buf)
    if is_blank(line) then
        return
    elseif line == PARENT and not source then
        M.actions.up(buf)
        return
    elseif not source then
        util.say("Not made yet. :w makes it")
        return
    end
    if how then
        vim.cmd(({ vsplit = "vsplit", split = "split", tab = "tab split" })[how])
    end
    if source.is_directory then
        M.open(source.path)
        return
    end
    M.close_preview()
    local ok, problem = pcall(util.edit, source.path)
    if not ok then
        util.error(util.plain_error(problem))
    end
end

-- The file this window showed before the viewer; in a window that never showed one,
-- the last file that was used.
local function file_before()
    local function there(buf)
        return buf and api.nvim_buf_is_valid(buf) and not listings[buf] and vim.bo[buf].buflisted
            or buf and api.nvim_buf_is_loaded(buf) and not listings[buf]
    end
    if there(vim.w.pi_files_from) then
        return vim.w.pi_files_from
    end
    local last
    for _, info in ipairs(vim.fn.getbufinfo({ buflisted = 1 })) do
        if there(info.bufnr) and info.name ~= "" and (not last or info.lastused > last.lastused) then
            last = info
        end
    end
    return last and last.bufnr
end

local preview = nil -- { win, buf, of }

function M.close_preview()
    if preview then
        pcall(api.nvim_del_augroup_by_name, "pi.files.preview")
        pcall(api.nvim_win_close, preview.win, true)
        util.drop(preview.buf)
        preview = nil
    end
end

local function update_preview()
    local buf = api.nvim_get_current_buf()
    if not preview or not api.nvim_win_is_valid(preview.win) then
        M.close_preview()
        return
    elseif not listings[buf] then
        return
    end
    local _, source = entry_under_cursor(buf)
    local path = source and source.path or vim.fs.dirname(listings[buf].folder)
    if preview.path ~= path then
        preview.path = path
        require("pi.preview").fill(preview.buf, path)
        vim.b[preview.buf].pi_title = vim.fs.basename(path) .. (source and not source.is_directory and "" or "/")
        api.nvim_win_set_cursor(preview.win, { 1, 0 })
        require("pi.statusline").redraw()
    end
end

M.actions = {
    enter = function(buf)
        open_entry(buf)
    end,
    vertical = function(buf)
        open_entry(buf, "vsplit")
    end,
    horizontal = function(buf)
        open_entry(buf, "split")
    end,
    tab = function(buf)
        open_entry(buf, "tab")
    end,
    up = function(buf)
        local folder = listings[buf].folder
        if has_parent(folder) then
            M.open(vim.fs.dirname(folder), vim.fs.basename(folder) .. "/")
        end
    end,
    top = function()
        M.open(vim.fn.getcwd())
    end,
    cd = function(buf)
        vim.cmd.cd({ args = { listings[buf].folder }, magic = { file = false, bar = false } })
        util.say("Working folder: " .. vim.fn.fnamemodify(listings[buf].folder, ":~"))
    end,
    tab_cd = function(buf)
        vim.cmd.tcd({ args = { listings[buf].folder }, magic = { file = false, bar = false } })
        util.say("Working folder of this tab: " .. vim.fn.fnamemodify(listings[buf].folder, ":~"))
    end,
    refresh = function(buf)
        if vim.bo[buf].modified then
            util.say("Unsaved changes here: :w applies them, u takes them back")
            return
        end
        render_keeping_cursor(buf)
    end,
    toggle_hidden = function(buf)
        for each in pairs(listings) do
            if api.nvim_buf_is_loaded(each) and vim.bo[each].modified then
                util.say("Unsaved changes here: :w applies them, u takes them back")
                return
            end
        end
        show_hidden = not show_hidden
        render_keeping_cursor(buf)
    end,
    next_sort = function(buf)
        if vim.bo[buf].modified then
            util.say("Unsaved changes here: :w applies them, u takes them back")
            return
        end
        sort = sort % #SORTS + 1
        render_keeping_cursor(buf)
        require("pi.statusline").redraw()
    end,
    system = function(buf)
        local _, source = entry_under_cursor(buf)
        local path = source and source.path or listings[buf].folder
        local _, problem = vim.ui.open(path)
        if problem then
            util.error("No app opens " .. vim.fs.basename(path))
        end
    end,
    close = function()
        M.close_preview()
        local from = file_before()
        if from then
            api.nvim_win_set_buf(0, from)
        else
            vim.cmd.enew()
        end
    end,
    preview = function()
        if preview then
            M.close_preview()
            return
        end
        local here = api.nvim_get_current_win()
        local wide = api.nvim_win_get_width(here) >= 90
        local buf = require("pi.preview").buffer()
        local win = api.nvim_open_win(buf, false, {
            split = wide and "right" or "below",
            win = here,
            width = wide and math.floor(api.nvim_win_get_width(here) * 0.6) or nil,
            height = not wide and math.floor(api.nvim_win_get_height(here) * 0.6) or nil,
        })
        vim.wo[win][0].cursorline = false
        vim.wo[win][0].wrap = false
        preview = { win = win, buf = buf }
        api.nvim_create_autocmd({ "CursorMoved", "BufEnter", "WinClosed" }, {
            group = api.nvim_create_augroup("pi.files.preview", { clear = true }),
            callback = vim.schedule_wrap(update_preview),
        })
        update_preview()
        require("pi.statusline").titles()
    end,
    help = function()
        local lines = util.key_lines(require("pi.files.keys"))
        vim.list_extend(lines, {
            {},
            { { "A folder is a text: edit it, then ", "PiMuted" }, { ":w", "PiKey" } },
            { { "new line   ", "PiNote" }, { "a file; name/ is a folder", "PiMuted" } },
            { { "change     ", "PiNote" }, { "rename; src/name moves it", "PiMuted" } },
            { { "dd         ", "PiNote" }, { "to the trash; p moves it", "PiMuted" } },
            { { "yy p       ", "PiNote" }, { "a copy", "PiMuted" } },
        })
        require("pi.ask").tell("Files", lines)
    end,
}

-- :e pi-files:///some/folder, and jumping back to a listing that was unloaded
api.nvim_create_autocmd("BufReadCmd", {
    group = api.nvim_create_augroup("pi.files", { clear = true }),
    pattern = PREFIX .. "/*",
    callback = function(event)
        if listings[event.buf] then
            render(event.buf)
            return
        end
        set_up(event.buf, absolute(event.match:sub(#PREFIX + 1)))
        window_options()
    end,
})
-- A folder removed outside leaves nothing to watch, and closing tidies up
api.nvim_create_autocmd("VimLeavePre", {
    group = "pi.files",
    callback = function()
        for buf in pairs(listings) do
            stop_watching(buf)
        end
    end,
})

return M
