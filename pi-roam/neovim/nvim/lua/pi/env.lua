-- The two folders the server hands over. The variables are taken out of the
-- environment afterwards, so that programs started from Neovim do not get them.
local M = {
    config = nil, -- the plugin's nvim folder
    state = nil, -- the one folder this configuration may write to; nil: remember nothing
}

-- Makes a folder that only the user can read. Another Neovim may make the same one in
-- the same moment, and then mkdir() fails although the folder is there.
function M.make_folder(path)
    local ok, problem = pcall(vim.fn.mkdir, path, "p", 448)
    if not ok and vim.fn.isdirectory(path) == 0 then
        error(problem, 0)
    end
end

function M.read()
    local here = debug.getinfo(1, "S").source:sub(2)
    M.config = vim.env.PI_NVIM_CONFIG or vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(here)))
    local state = vim.env.PI_NVIM_STATE
    if state and state ~= "" then
        state = vim.fs.normalize(state)
        if vim.uv.fs_stat(state) or pcall(M.make_folder, state) then
            M.state = state
        end
    end
    vim.env.PI_NVIM_CONFIG = nil
    vim.env.PI_NVIM_STATE = nil
    vim.env.NVIM_LOG_FILE = nil
end

return M
