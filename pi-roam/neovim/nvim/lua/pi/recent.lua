-- The files the user had open, newest first: this Neovim's own, then what the state
-- folder remembers from earlier ones.
local api = vim.api
local M = {}

local visited, count = {}, 0 -- path -> when

function M.setup()
    api.nvim_create_autocmd({ "BufEnter", "BufWritePost" }, {
        group = api.nvim_create_augroup("pi.recent", { clear = true }),
        callback = function(event)
            if require("pi.util").is_file(event.buf) then
                local name = api.nvim_buf_get_name(event.buf)
                if name ~= "" then
                    count = count + 1
                    visited[name] = count
                end
            end
        end,
    })
end

function M.list()
    local seen, paths = {}, {}
    for path in pairs(visited) do
        paths[#paths + 1] = path
        seen[path] = true
    end
    table.sort(paths, function(a, b)
        return visited[a] > visited[b]
    end)
    for _, path in ipairs(vim.v.oldfiles) do
        path = vim.fs.normalize(path)
        if not seen[path] and not path:find("^%a[%w%-]+://") and not path:find("/%.git/") then
            seen[path] = true
            paths[#paths + 1] = path
        end
    end
    return paths
end

return M
