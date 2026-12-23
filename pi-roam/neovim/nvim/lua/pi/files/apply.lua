-- Carries out a plan, and puts things back when a step fails. It gives
-- chunks for our own confirmation, uses the system's own trash or one that can never
-- overwrite, says readable reasons, and returns what was done.
local M = {}

local DIRECTORY_MODE = 493
local FILE_MODE = 420
local PRIVATE_MODE = 448
local TEMPORARY_PREFIX = ".pi-files-"

local function shown(path, directory, is_directory)
    local relative = directory ~= "/" and vim.fs.relpath(directory, path) or vim.fn.fnamemodify(path, ":~")
    return is_directory and relative .. "/" or relative
end

local WORDS = {
    create = { "New", "PiNew" },
    rename = { "Rename", "PiMoved" },
    move = { "Move", "PiMoved" },
    copy = { "Copy", "PiMoved" },
    trash = { "Trash", "PiGone" },
    delete = { "Delete for good", "PiGone" },
}

local function word_for(action, to_trash)
    if action.kind == "delete" then
        return to_trash and WORDS.trash or WORDS.delete
    elseif action.kind == "rename" and vim.fs.dirname(action.from) ~= vim.fs.dirname(action.path) then
        return WORDS.move
    end
    return WORDS[action.kind]
end

local function describe_action(action, directory, to_trash)
    local text = word_for(action, to_trash)[1] .. " "
    if action.from then
        text = text .. shown(action.from, directory, action.is_directory) .. " → "
    end
    return text .. shown(action.path, directory, action.is_directory)
end

-- One line of { text, highlight } per action, the words in one column.
function M.describe(actions, directory, to_trash)
    local widest = 0
    for _, action in ipairs(actions) do
        widest = math.max(widest, #word_for(action, to_trash)[1])
    end
    local lines = {}
    for _, action in ipairs(actions) do
        local word = word_for(action, to_trash)
        local line = { { word[1] .. (" "):rep(widest - #word[1] + 2), word[2] } }
        local name = shown(action.path, directory, action.is_directory)
        if action.from then
            line[#line + 1] = { shown(action.from, directory, action.is_directory), "PiMuted" }
            line[#line + 1] = { " → ", "PiFaint" }
        end
        line[#line + 1] = { name, "PiNote" }
        lines[#lines + 1] = line
    end
    return lines
end

local function attempt(ok, message)
    if not ok then
        -- "EACCES: permission denied: /a/b" -> "permission denied: /a/b"
        error((tostring(message):gsub("^E%u+: ", "")), 0)
    end
    return ok
end

local function same_file(a, b)
    local first, second = vim.uv.fs_lstat(a), vim.uv.fs_lstat(b)
    return first and second and first.ino == second.ino and first.dev == second.dev
end

-- Free is only what the system says does not exist. Any other answer (a folder it
-- may not look into, for instance) stops the step.
local function is_free(path)
    local stat, problem, code = vim.uv.fs_lstat(path)
    if stat then
        return false
    end
    return code == "ENOENT" or attempt(nil, problem)
end

local function rename_without_overwriting(from, to)
    if not is_free(to) and not same_file(from, to) then
        error(to .. " already exists", 0)
    end
    attempt(vim.uv.fs_rename(from, to))
end

local function rename_or_report_other_disk(from, to)
    if not is_free(to) and not same_file(from, to) then
        error(to .. " already exists", 0)
    end
    local ok, problem, code = vim.uv.fs_rename(from, to)
    if ok then
        return false
    end
    if code ~= "EXDEV" then
        attempt(nil, problem)
    end
    return true
end

local function make_parent(path)
    local parent = vim.fs.dirname(path)
    if vim.fn.isdirectory(parent) == 0 then
        attempt(pcall(vim.fn.mkdir, parent, "p"))
        attempt(vim.fn.isdirectory(parent) == 1, "could not make " .. parent)
    end
end

local function copy_tree(from, to, created)
    local stat = attempt(vim.uv.fs_lstat(from))
    if stat.type == "link" then
        attempt(vim.uv.fs_symlink(attempt(vim.uv.fs_readlink(from)), to))
        if created then
            created()
        end
    elseif stat.type == "directory" then
        local handle = attempt(vim.uv.fs_scandir(from)) -- vim.fs.dir says nothing of a folder it may not read
        attempt(vim.uv.fs_mkdir(to, PRIVATE_MODE))
        if created then
            created()
        end
        for name in vim.uv.fs_scandir_next, handle do
            copy_tree(vim.fs.joinpath(from, name), vim.fs.joinpath(to, name))
        end
        attempt(vim.uv.fs_chmod(to, stat.mode % 4096))
    else
        attempt(stat.type == "file", from .. " is a " .. stat.type .. ", which cannot be copied")
        attempt(vim.uv.fs_copyfile(from, to, { excl = true }))
        if created then
            created()
        end
    end
end

local function remove_tree(path)
    local stat = vim.uv.fs_lstat(path)
    if not stat then
        return
    end
    if stat.type == "directory" then
        for name in vim.fs.dir(path) do
            remove_tree(vim.fs.joinpath(path, name))
        end
        attempt(vim.uv.fs_rmdir(path))
    else
        attempt(vim.uv.fs_unlink(path))
    end
end

-- Moves `from` to the new name `to`. Every step that makes `to` fails when something
-- has that name, so nothing is ever overwritten, whatever happens meanwhile. False
-- when the name is taken; an error when it cannot be done, with `from` still there.
-- A second value tells what is left of `from` after a copy.
local function move_to_new(from, to)
    local stat = attempt(vim.uv.fs_lstat(from))
    local ok, problem, code
    if stat.type == "directory" then
        -- An empty folder holds the name; a rename replaces an empty folder only
        ok, problem, code = vim.uv.fs_mkdir(to, PRIVATE_MODE)
        if not ok then
            return code ~= "EEXIST" and attempt(nil, problem)
        end
        ok, problem, code = vim.uv.fs_rename(from, to)
        if ok then
            return true
        end
        vim.uv.fs_rmdir(to)
        if code ~= "EXDEV" then
            attempt(nil, problem)
        end
    elseif stat.type ~= "link" then
        ok, problem, code = vim.uv.fs_link(from, to)
        if code == "EEXIST" then
            return false
        end
    end
    if not ok then
        -- Another disk, a disk without hard links, or a symlink
        local created = false
        local copied
        copied, problem = pcall(copy_tree, from, to, function()
            created = true
        end)
        if not copied then
            if created then
                pcall(remove_tree, to)
            elseif vim.uv.fs_lstat(to) then
                return false
            end
            error(problem, 0)
        end
    end
    if stat.type == "directory" then
        local removed, why = pcall(remove_tree, from)
        return true, not removed and "it is in the trash, but could not be removed here: " .. why or nil
    end
    ok, problem = vim.uv.fs_unlink(from)
    if not ok then
        vim.uv.fs_unlink(to)
        attempt(nil, problem)
    end
    return true
end

-- Calls `take` with "name", "name 2", … until it says that the name was free.
local function with_free_name(name, take)
    for nth = 1, 1000 do
        local taken, left = take(nth == 1 and name or ("%s %d"):format(name, nth))
        if taken then
            return left
        end
    end
    error("the trash has too many files of this name", 0)
end

local function make_private_folder(path)
    if vim.fn.isdirectory(path) == 0 then
        attempt(pcall(vim.fn.mkdir, path, "p", PRIVATE_MODE))
    end
end

local function percent_encoded(path)
    return (path:gsub("[^%w/%-%._~]", function(character)
        return ("%%%02X"):format(character:byte())
    end))
end

local function trash_on_mac(path)
    local folder = vim.fs.joinpath(vim.env.HOME, ".Trash")
    make_private_folder(folder)
    return with_free_name(vim.fs.basename(path), function(name)
        return move_to_new(path, vim.fs.joinpath(folder, name))
    end)
end

-- As freedesktop.org describes it: the note is made first and holds the name.
local function trash_on_xdg(path)
    local data = vim.env.XDG_DATA_HOME
    if not data or data == "" then
        data = vim.fs.joinpath(vim.env.HOME, ".local", "share")
    end
    local files, info = vim.fs.joinpath(data, "Trash", "files"), vim.fs.joinpath(data, "Trash", "info")
    make_private_folder(files)
    make_private_folder(info)
    local text = table.concat({ "[Trash Info]", "Path=" .. percent_encoded(path), "DeletionDate=" .. os.date("%Y-%m-%dT%H:%M:%S"), "" }, "\n")
    return with_free_name(vim.fs.basename(path), function(name)
        local note = vim.fs.joinpath(info, name .. ".trashinfo")
        local file, problem, code = vim.uv.fs_open(note, "wx", FILE_MODE)
        if not file then
            return code ~= "EEXIST" and attempt(nil, problem)
        end
        local written, why = vim.uv.fs_write(file, text)
        vim.uv.fs_close(file)
        local ok, moved, left = pcall(function()
            attempt(written, why)
            return move_to_new(path, vim.fs.joinpath(files, name))
        end)
        if not ok or not moved then
            os.remove(note)
        end
        if not ok then
            error(moved, 0)
        end
        return moved, left
    end)
end

-- macOS 15 and later bring a program for it, which Finder's "Put Back" knows about.
-- It always takes the trash of the person who is logged in, whatever $HOME says: so
-- it is used only when $HOME is that person's, never with the home of a test.
M.system_trash = "/usr/bin/trash"

local function system_trash()
    local person = vim.uv.os_get_passwd()
    local own_home = person and vim.env.HOME and vim.fs.normalize(person.homedir) == vim.fs.normalize(vim.env.HOME)
    if vim.fn.has("mac") == 1 and own_home and vim.fn.executable(M.system_trash) == 1 then
        return M.system_trash
    end
end

-- Moves the paths to the trash. Returns by path what went wrong (those files are
-- where they were), and what is in the trash but could not be removed here.
local function trash(paths)
    local problems, left = {}, {}
    local program = system_trash()
    if program then
        -- All in one call: starting it is what takes the time
        for first = 1, #paths, 200 do
            local command = { program }
            vim.list_extend(command, paths, first, math.min(first + 199, #paths))
            pcall(function()
                vim.system(command, { cwd = "/", stdin = false, text = true }):wait(30000)
            end)
        end
    end
    for _, path in ipairs(paths) do
        -- Its answer is not what counts, but whether the file is still here
        local stat, _, code = vim.uv.fs_lstat(path)
        if stat or code ~= "ENOENT" or not program then
            local ok, problem = pcall(vim.fn.has("mac") == 1 and trash_on_mac or trash_on_xdg, path)
            if ok then
                left[path] = problem
            else
                -- Without the two long paths: "permission denied: /a -> /b"
                problems[path] = "Could not use the trash: " .. tostring(problem):gsub(": [^:]* %-> .*$", ""):gsub(": /.*$", "")
            end
        end
    end
    return problems, left
end

-- Whether there is a home folder to keep a trash in. Without one the
-- confirmation says that deleting is for good.
function M.has_trash()
    local home = vim.env.HOME
    return home ~= nil and home ~= "" and vim.fn.has("unix") == 1 and vim.uv.fs_access(home, "W") == true
end

local function create(action)
    make_parent(action.path)
    if action.is_directory then
        attempt(vim.uv.fs_mkdir(action.path, DIRECTORY_MODE))
        return
    end
    local file = attempt(vim.uv.fs_open(action.path, "wx", FILE_MODE))
    vim.uv.fs_close(file)
end

local function random_temporary_path(directory)
    return vim.fs.joinpath(directory, TEMPORARY_PREFIX .. vim.fn.sha256(tostring(vim.uv.hrtime()) .. math.random()):sub(1, 12))
end

local function free_temporary_path(directory, temporary_path)
    for _ = 1, 100 do
        local candidate = temporary_path(directory)
        if is_free(candidate) then
            return candidate
        end
    end
    error("found no free temporary name in " .. directory, 0)
end

function M.apply(actions, directory, to_trash, options)
    local temporary_path = options and options.temporary_path or random_temporary_path
    local done, parked, left_behind = {}, {}, {}
    local function line(action)
        return describe_action(action, directory, to_trash)
    end
    local function by_kind(kind)
        return vim.tbl_filter(function(action)
            return action.kind == kind
        end, actions)
    end

    local function put_parked_back()
        local stuck = {}
        for nth = #parked, 1, -1 do
            local item = parked[nth]
            local ok, problem = pcall(function()
                if item.action.kind == "copy" then
                    remove_tree(item.temporary)
                else
                    rename_without_overwriting(item.temporary, item.action.from)
                end
            end)
            if not ok then
                local what = item.action.kind == "copy" and "a partial copy of " .. item.action.from or item.action.from
                table.insert(stuck, ("Could not put back: %s is at %s (%s)"):format(what, item.temporary, problem))
            end
        end
        parked = {}
        return stuck
    end

    local temporaries = {}

    -- "permission denied: /a/.pi-files-1f -> /a/b": the line says both names already.
    -- What is left names files as the user knows them.
    local function readable(problem)
        problem = tostring(problem):gsub(": [^\n]- %-> [^\n]*$", "")
        for temporary, path in pairs(temporaries) do
            problem = problem:gsub(vim.pesc(temporary), (path:gsub("%%", "%%%%")))
        end
        return problem
    end

    local function report(failed, problem)
        problem = readable(problem)
        for _, path in ipairs({ failed.path, failed.from }) do
            if vim.endswith(problem, ": " .. path) then
                problem = problem:sub(1, -#path - 3)
            end
        end
        local message = { ("%s: %s"):format(line(failed), problem) }
        local stuck = put_parked_back()
        if #done == 0 and #stuck == 0 then
            table.insert(message, "Nothing was changed.")
        else
            for _, action in ipairs(done) do
                table.insert(message, "Done: " .. line(action))
            end
            for _, action in ipairs(actions) do
                if not vim.tbl_contains(done, action) then
                    table.insert(message, "Not done: " .. line(action))
                end
            end
        end
        vim.list_extend(message, stuck)
        vim.list_extend(message, left_behind)
        return false, table.concat(message, "\n"), #done > 0 or #stuck > 0, done
    end

    local deletes = by_kind("delete")
    if to_trash and #deletes > 0 then
        local problems, left = trash(vim.tbl_map(function(action)
            return action.path
        end, deletes))
        local failed
        for _, action in ipairs(deletes) do
            if problems[action.path] then
                failed = failed or action
            else
                table.insert(done, action)
                if left[action.path] then
                    table.insert(left_behind, line(action) .. ": " .. left[action.path])
                end
            end
        end
        if failed then
            return report(failed, problems[failed.path])
        end
    else
        for _, action in ipairs(deletes) do
            local ok, problem = pcall(remove_tree, action.path)
            if not ok then
                return report(action, problem)
            end
            table.insert(done, action)
        end
    end

    for _, kind in ipairs({ "copy", "rename" }) do
        for _, action in ipairs(by_kind(kind)) do
            local temporary
            local ok, problem = pcall(function()
                temporary = free_temporary_path(vim.fs.dirname(action.from), temporary_path)
                temporaries[temporary] = action.from
                if kind == "copy" then
                    copy_tree(action.from, temporary, function()
                        table.insert(parked, { action = action, temporary = temporary })
                    end)
                else
                    rename_without_overwriting(action.from, temporary)
                    table.insert(parked, { action = action, temporary = temporary })
                end
            end)
            if not ok then
                return report(action, problem)
            end
        end
    end

    local function arrive(item)
        make_parent(item.action.path)
        if not rename_or_report_other_disk(item.temporary, item.action.path) then
            return
        end
        local created = false
        local copied, problem = pcall(copy_tree, item.temporary, item.action.path, function()
            created = true
        end)
        if not copied then
            if created then
                pcall(remove_tree, item.action.path)
            end
            error(problem, 0)
        end
        item.copied_across = true
    end

    local function take_back(landed)
        if landed.copied_across then
            local removed, problem = pcall(remove_tree, landed.action.path)
            if not removed then
                return false, ("Could not remove the copy at %s (%s)"):format(landed.action.path, problem)
            end
            return true
        end
        return pcall(rename_without_overwriting, landed.action.path, landed.temporary)
    end

    local arriving = parked
    for nth, item in ipairs(arriving) do
        local ok, problem = pcall(arrive, item)
        if not ok then
            local left_over = {}
            for back = nth - 1, 1, -1 do
                local landed = arriving[back]
                local taken, why = take_back(landed)
                if taken then
                    done = vim.tbl_filter(function(action)
                        return action ~= landed.action
                    end, done)
                elseif landed.copied_across then
                    table.insert(left_over, why)
                else
                    parked = vim.tbl_filter(function(other)
                        return other ~= landed
                    end, parked)
                end
            end
            local failed, message, changed = report(item.action, problem)
            if #left_over > 0 then
                message = message .. "\n" .. table.concat(left_over, "\n")
            end
            return failed, message, changed or #left_over > 0, done
        end
        table.insert(done, item.action)
    end
    parked = {}

    for _, item in ipairs(arriving) do
        if item.copied_across then
            local removed, problem = pcall(remove_tree, item.temporary)
            if not removed then
                table.insert(left_behind, ("%s was copied to the other disk, but its old copy is still at %s (%s)"):format(line(item.action), item.temporary, problem))
            end
        end
    end

    for _, action in ipairs(by_kind("create")) do
        local ok, problem = pcall(create, action)
        if not ok then
            return report(action, problem)
        end
        table.insert(done, action)
    end
    if #left_behind > 0 then
        return true, table.concat(left_behind, "\n"), true, done
    end
    return true, nil, #done > 0, done
end

return M
