-- What the Cmd keys do, in whichever mode the user is.
local api = vim.api
local util = require("pi.util")
local M = {}

local function visual()
    local mode = api.nvim_get_mode().mode:sub(1, 1)
    return mode == "v" or mode == "V" or mode == "\22" or mode == "s" or mode == "S" or mode == "\19"
end

-- With :normal, not feedkeys: that would swallow what is typed on meanwhile.
local function press(keys)
    if api.nvim_get_mode().mode:match("^[sS\19]") then
        keys = "<C-g>" .. keys -- from Select to Visual
    end
    vim.cmd.normal({ vim.keycode(keys), bang = true })
end

local function writable()
    if vim.bo.modifiable then
        return true
    end
    util.error("This text cannot be changed")
    return false
end

function M.save()
    local kind = vim.bo.buftype
    if kind == "" and api.nvim_buf_get_name(0) == "" then
        util.error("This text has no name yet. Save it with :w name")
        return
    elseif kind ~= "" and kind ~= "acwrite" then
        util.error("There is nothing to save here")
        return
    end
    local ok, problem = pcall(vim.cmd.write)
    if not ok then
        util.error(util.plain_error(problem))
    end
end

function M.copy()
    local mode = api.nvim_get_mode().mode
    if visual() then
        press('"+y')
    elseif mode:sub(1, 1) == "c" then
        vim.fn.setreg("+", vim.fn.getcmdline())
    elseif mode ~= "t" then
        util.set_clipboard(api.nvim_get_current_line(), "V")
    end
end

function M.cut()
    local mode = api.nvim_get_mode().mode:sub(1, 1)
    if mode == "c" then
        vim.fn.setreg("+", vim.fn.getcmdline())
        vim.fn.setcmdline("")
    elseif mode ~= "t" and writable() then
        if visual() then
            press('"+d')
        else
            local lnum = api.nvim_win_get_cursor(0)[1]
            util.set_clipboard(api.nvim_get_current_line(), "V")
            api.nvim_buf_set_lines(0, lnum - 1, lnum, false, {})
        end
    end
end

-- Where the changed part of `after` ends, as { line, column }; nil without a change.
local function end_of_change(before, after)
    local first, shorter = 1, math.min(#before, #after)
    while first <= shorter and before[first] == after[first] do
        first = first + 1
    end
    if first > #before and first > #after then
        return nil
    end
    local same = 0
    while same <= shorter - first and before[#before - same] == after[#after - same] do
        same = same + 1
    end
    local line = #after - same
    if line < first then -- whole lines went
        return first == 1 and { 1, 0 } or { first - 1, #after[first - 1] }
    end
    local old, new = #before - same >= first and before[#before - same] or "", after[line]
    local tail, most = 0, math.min(#old, #new)
    if line == first and #before - same == first then
        local start = 0
        while start < most and old:byte(start + 1) == new:byte(start + 1) do
            start = start + 1
        end
        most = most - start
    end
    while tail < most and old:byte(#old - tail) == new:byte(#new - tail) do
        tail = tail + 1
    end
    local col = #new - tail
    return { line, col < #new and col + vim.str_utf_start(new, col + 1) or col }
end

local function step(command, key)
    return function()
        if visual() then
            press("<Esc>")
        end
        local mode = api.nvim_get_mode().mode:sub(1, 1)
        if mode ~= "c" and mode ~= "t" and writable() then
            if mode == "i" or mode == "R" then
                -- While the user types: the cursor behind what came back or went
                local before, here = api.nvim_buf_get_lines(0, 0, -1, false), api.nvim_win_get_cursor(0)
                press(key)
                api.nvim_win_set_cursor(0, end_of_change(before, api.nvim_buf_get_lines(0, 0, -1, false)) or here)
            else
                pcall(vim.cmd, "silent " .. command)
            end
        end
    end
end
M.undo = step("undo", "u")
M.redo = step("redo", "<C-r>")

return M
