-- Finds the places that the output of a command names, line by line, and puts them into
-- a quickfix list. Neovim reads the lines itself, by 'errorformat': it keeps in the list
-- what a line further down belongs to, so the lines may come one at a time.
local util = require("pi.util")
local M = {}

local FORMATS = {
    -- Never a place, though they look like one
    [[%-GIn file included from %.%#]],
    [[%-G%\s%#from %f:%l%.%#]],
    -- tsc, and tsc --pretty
    [[%f(%l\,%c): %trror TS%n: %m]],
    [[%f:%l:%c - %trror TS%n: %m]],
    -- cargo, rustc
    [[%E%\Cerror[E%n]: %m]],
    [[%E%\Cerror: %m]],
    [[%E%\Cerror[%.%#]: %m]],
    [[%W%\Cwarning: %m]],
    [[%W%\Cwarning[%.%#]: %m]],
    [[%Z %#--> %f:%l:%c]],
    [[%Ethread %.%#panicked at %f:%l:%c:]],
    -- node, bun, jest, vitest: the calls that led to an error
    [[%\s%#at %m (file://%f:%l:%c)]],
    [[%\s%#at %m (%f:%l:%c)]],
    [[%\s%#at async file://%f:%l:%c]],
    [[%\s%#at async %f:%l:%c]],
    [[%\s%#at file://%f:%l:%c]],
    [[%\s%#at %f:%l:%c]],
    [[%\s%#❯ %m %f:%l:%c]],
    [[%\s%#❯ %f:%l:%c]],
    -- python
    [[%A%\s%#File "%f"\, line %l%.%#]],
    -- biome
    [[%E%f:%l:%c %[%^ ]%#/%.%#━%#]],
    [[%Z  × %m]],
    [[%Z  ! %m]],
    [[%Z  ✖ %m]],
    -- gcc, clang, eslint -f unix, go, pytest, grep -n and most others
    [[%\s%#%f:%l:%c: fatal %trror: %m]],
    [[%\s%#%f:%l:%c: %trror: %m]],
    [[%\s%#%f:%l:%c: %tarning: %m]],
    [[%\s%#%f:%l:%c: %tote: %m]],
    [[%\s%#%f:%l: %trror: %m]],
    [[%\s%#%f:%l: %tarning: %m]],
    [[vet: %f:%l:%c: %m]],
    [[%f: line %l: %m]],
    [[%\s%#%f:%l:%c: %m]],
    [[%\s%#%f:%l: %m]],
    [[%\s%#%f:%l +0x%.%#]],
    [[%f:%l:%m]],
    -- node: a place alone, its text some lines below
    [[%A%f:%l]],
    -- What goes on: indented, or empty, until a line that says what was wrong
    [[%-C%\s%.%#]],
    [[%-C]],
    [[%Z%m]],
    [[%-G%.%#]],
}
local OURS = table.concat(FORMATS, ",")

-- For a format of the user's: the folder that the names are in, which with ours is
-- written into each line before Neovim reads it
local FOLDERS = table.concat({
    [[%D%*\a[%*\d]: Entering directory %*[`']%f']],
    [[%X%*\a[%*\d]: Leaving directory %*[`']%f']],
    [[%D%*\a: Entering directory %*[`']%f']],
    [[%X%*\a: Leaving directory %*[`']%f']],
}, ",")

-- The format that the user, or :compiler, has set for this buffer or for all.
function M.theirs(buf)
    local own = vim.api.nvim_buf_is_valid(buf) and vim.bo[buf].errorformat or ""
    if own == "" then
        own = vim.go.errorformat
    end
    if own == vim.api.nvim_get_option_info2("errorformat", {}).default then
        return nil
    end
    -- Last in many of them: it would keep every line from our own formats
    own = own:gsub(",%%%-G%%%.%%#$", "")
    return own ~= "" and own or nil
end

-- Where a line names its file: what is before it, the name, what is after it
local NAMES = {
    '^%s*File "()([^"]+)", line %d',
    "^ *%-%-> ()(.-):%d+:%d",
    "^thread .-panicked at ()(.-):%d+:%d+:$",
    "^%s*at .-%(()([^()]-):%d+:%d+%)$",
    "^%s*at async ()(%S-):%d+:%d+$",
    "^%s*at ()(%S-):%d+:%d+$",
    "^%s*❯ .-()(%S-):%d+:%d+$",
    "^()(%S.-)%(%d+,%d+%): ",
    "^()(%S.-): line %d+: ",
    "^vet: ()(.-):%d+:%d",
    "^%s*()(.-):%d+:",
    "^%s*()(.-):%d+$",
    "^%s*()(.-):%d+[ %-]",
}

-- What a line says its file is, and where in the line. nil: no place that we know of.
local function file_of(line)
    for _, pattern in ipairs(NAMES) do
        local at, name = line:match(pattern)
        if at then
            if vim.startswith(name, "file://") then
                at, name = at + 7, name:sub(8)
            end
            return name, at
        end
    end
end

-- Lines of a stack: "at name (file)", vitest's "❯ file"
local function is_call(line)
    return line:find("^%s*at ") ~= nil or line:find("^%s*❯ ") ~= nil
end

local Reader = {}
Reader.__index = Reader

-- list: the id of the quickfix list; folder: where the command runs; theirs: a format of
-- the user's, which goes before ours; command: may begin with "cd there &&"
function M.reader(list, folder, theirs, command)
    local self = setmetatable({ list = list, size = 0, folders = { folder }, seen = {}, theirs = theirs }, Reader)
    self.efm = theirs and table.concat({ theirs, FOLDERS, OURS }, ",") or OURS
    local below = command:match("^%s*cd%s+([^%s;&|'\"$`\\]+)%s*&&")
    below = below and vim.fs.normalize(vim.startswith(below, "/") and below or vim.fs.joinpath(folder, below))
    if below and vim.fn.isdirectory(below) == 1 then
        self.folders[2] = below
    end
    if theirs then
        for _, each in ipairs(self.folders) do
            self:feed(("make: Entering directory '%s'"):format(each))
        end
    end
    return self
end

function Reader:feed(line)
    vim.fn.setqflist({}, "a", { id = self.list, lines = { line }, efm = self.efm })
end

-- The file of this name, seen from where the command is by now. nil when there is none:
-- "12:30:45", "http://localhost:3000" and node's own files are no places.
function Reader:find(name)
    if self.seen[name] then
        return self.seen[name]
    end
    local function look(path)
        local stat = vim.uv.fs_stat(path)
        if stat and stat.type == "file" then
            self.seen[name] = path
        end
        return self.seen[name]
    end
    if vim.startswith(name, "/") then
        return look(name)
    end
    for nth = #self.folders, 1, -1 do
        local path = look(self.folders[nth] .. "/" .. name:gsub("^%./", ""))
        if path then
            return path
        end
    end
end

-- make, ninja: returns whether the line is about the folder.
function Reader:follow_folder(line)
    local where, name = line:match("^%a+[%[%d%]]*: (%a+) directory [`'](.-)'$")
    if where == "Entering" then
        self.folders[#self.folders + 1] = vim.startswith(name, "/") and name or vim.fs.joinpath(self.folders[#self.folders], name)
    elseif where == "Leaving" and #self.folders > 1 then
        table.remove(self.folders)
    else
        return false
    end
    self.seen = {}
    return true
end

-- What the line names, written so that its file is found from anywhere, or nil when it
-- names no place. eslint says the file once, above its places.
function Reader:place_in(line)
    if line == "" then
        self.above = nil
    elseif #line < 1000 and not line:find("^%s") and not line:find(":", 1, true) and self:find(line) then
        self.above = self:find(line)
        return nil
    end
    local lnum, col, kind, text = line:match("^%s+(%d+):(%d+)%s+(%a+)%s+(.*)$")
    if lnum and (kind == "error" or kind == "warning") then
        return self.above and ("%s:%s:%s: %s: %s"):format(self.above, lnum, col, kind, text) or nil
    end
    local name, at = file_of(line)
    local path = name and self:find(name)
    if path and is_call(line) then
        if path:find("/node_modules/", 1, true) then
            return nil
        elseif self.stack ~= "told" and self.said then -- the first says what went wrong
            local lnum_col = line:match(":(%d+:%d+)%)?$")
            return ("%s:%s: %s"):format(path, lnum_col, self.said)
        end
    end
    if path then
        return line:sub(1, at - 1) .. path .. line:sub(at + #name)
    elseif not name then
        return line
    end
    local known = self.theirs and vim.fn.getqflist({ lines = { line }, efm = self.theirs }).items[1]
    return known and known.valid == 1 and line or nil
end

-- E, W or I for a new place. The calls that led to an error are "I", except where it
-- began: that is the error, unless its place was named before.
function Reader:kind_of(line, item)
    local kind, called = item.type:upper(), is_call(line)
    local place = item.bufnr .. ":" .. item.lnum
    if kind == "N" or line:find('^%s*File "') or line:find("^%s*%S+:%d+ %+0x") then
        return "I"
    elseif called and (self.stack == "told" or self.last_error == place) then
        self.stack = "told"
        return "I"
    elseif line:find("%[Warning/[^%]]*%]$") then
        return "W"
    end
    self.stack = called and "told" or nil
    kind = kind == "" and "E" or kind
    if kind == "E" then
        self.last_error = place
    end
    return kind
end

-- Reads one line. Answers the place it stands for, or nil: { index, type = "E" | "W" |
-- "I", above = true when the line above is about it too }.
function Reader:read(line)
    line = util.no_nul(line)
    local before, frame = self.held, self.frame
    self.held = nil
    if not is_call(line) then
        self.stack = nil
        if line:find("^%S") then
            self.frame = nil
            self.said = line
        end
    end
    if not self.theirs and (line:find("^error[:%[]") or line:find("^warning[:%[]")) then
        -- cargo says where on the next line. Without it there is nowhere to go
        self.held = line
        return nil
    end
    if self:follow_folder(line) and not self.theirs then
        return nil
    end
    local shown = self:place_in(line)
    if not shown then
        return nil
    end
    local above = before and line:find("^ *%-%-> ") and true or nil
    if above then
        self:feed(before)
    end
    self:feed(shown)
    local size = vim.fn.getqflist({ id = self.list, size = 0 }).size or 0
    if size <= self.size then
        -- python: the calls first, then what went wrong in the last of them
        return frame and line:find("^[%a_][%w_.]*") and { index = frame, type = "E" } or nil
    end
    self.size = size
    local item = vim.fn.getqflist({ id = self.list, idx = size, items = 0 }).items[1]
    if not item or item.valid ~= 1 or item.bufnr == 0 then
        return nil
    end
    if line:find('^%s*File "') then
        self.frame = size
    end
    return { index = size, type = self:kind_of(line, item), above = above }
end

return M
