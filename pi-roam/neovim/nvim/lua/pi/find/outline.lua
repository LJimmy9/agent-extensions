-- What a file consists of, without a language server: functions, classes, types,
-- headings. Treesitter where Neovim ships a parser, line patterns otherwise.
local M = {}

-- capture name = kind
local QUERIES = {
    lua = [[
        (function_declaration name: (_) @function)
        (assignment_statement (variable_list name: (_) @function) (expression_list value: (function_definition)))
        (field name: (identifier) @function value: (function_definition))
    ]],
    c = [[
        (function_definition declarator: (function_declarator declarator: (_) @function))
        (function_definition declarator: (pointer_declarator declarator: (function_declarator declarator: (_) @function)))
        (struct_specifier name: (_) @struct body: (_))
        (enum_specifier name: (_) @enum body: (_))
        (type_definition declarator: (type_identifier) @type)
        (preproc_function_def name: (_) @macro)
    ]],
    markdown = [[
        (atx_heading heading_content: (_) @heading)
        (setext_heading heading_content: (_) @heading)
    ]],
    vim = [[
        (function_definition (function_declaration name: (_) @function))
    ]],
    vimdoc = [[
        (h1 (heading) @heading)
        (h2 (heading) @heading)
        (h3 (heading) @heading)
    ]],
}

local function from_treesitter(buf, language)
    local ok, parser = pcall(vim.treesitter.get_parser, buf, language)
    if not ok or not parser then
        return nil
    end
    local parsed, query = pcall(vim.treesitter.query.parse, language, QUERIES[language])
    if not parsed then
        return nil
    end
    local found, seen = {}, {}
    local tree = parser:parse()[1]
    for id, node in query:iter_captures(tree:root(), buf) do
        local row, col = node:start()
        local text = vim.trim(vim.treesitter.get_node_text(node, buf):match("^[^\n]*"))
        local depth = 0
        if language == "markdown" then
            local line = vim.api.nvim_buf_get_lines(buf, row, row + 1, false)[1]
            depth = #(line:match("^%s*(#+)") or "#") - 1
        else
            local parent = node:parent()
            while parent do
                if parent:type():find("^function_definition") or parent:type():find("^function_declaration") then
                    depth = depth + 1
                end
                parent = parent:parent()
            end
            depth = math.max(0, depth - 1)
        end
        if text ~= "" and not seen[row .. ":" .. col] then
            seen[row .. ":" .. col] = true
            found[#found + 1] = { text = text, kind = query.captures[id], line = row + 1, col = col + 1, depth = depth }
        end
    end
    table.sort(found, function(a, b)
        return a.line < b.line or (a.line == b.line and a.col < b.col)
    end)
    return found
end

local NOT_A_NAME = {}
for word in ("if for while switch catch return function else do try with elseif await new typeof throw constructor_ super case sizeof using lock foreach match when until unless"):gmatch("%S+") do
    NOT_A_NAME[word] = true
end

-- Modifiers in front of what we look for, taken off one by one.
local MODIFIERS = {}
for word in ("export default declare abstract async public private protected static readonly override final open internal sealed virtual partial inline extern unsafe pub data suspend get set pub(crate) const_ local"):gmatch("%S+") do
    MODIFIERS[word] = true
end

local function bare(line)
    local text = line:match("^%s*(.*)$")
    while true do
        local word, rest = text:match("^([%w_%(%)]+)%s+(.+)$")
        if not word or not MODIFIERS[word] then
            return text
        end
        text = rest
    end
end

local WORDS = {
    ["function"] = "function", ["function*"] = "function", func = "function", fn = "function", fun = "function", def = "function", sub = "function", proc = "function",
    class = "class", interface = "interface", struct = "struct", enum = "enum", trait = "trait", impl = "impl",
    type = "type", object = "class", module = "module", mod = "module", namespace = "module", protocol = "interface",
    extension = "class", record = "class", union = "type", defmodule = "module", defp = "function", macro_rules = "macro",
}

local function code(line)
    local text = bare(line)
    local word, rest = text:match("^([%a_]+%*?)!?%s+(.+)$")
    local kind = word and WORDS[word]
    if kind then
        if word == "func" and rest:sub(1, 1) == "(" then
            rest = rest:gsub("^%b()%s*", "") -- Go: the receiver
        elseif word == "impl" then
            return (rest:gsub("%s*{.*$", "")), "impl"
        elseif word == "enum" then
            rest = rest:gsub("^class%s+", "")
        end
        local name = rest:match("^[%w_%$%.:#?!]+")
        if word == "type" and rest:find("^%w+%s+struct") then
            kind = "struct"
        elseif word == "type" and rest:find("^%w+%s+interface") then
            kind = "interface"
        end
        if name and name ~= "from" and not (word == "type" and rest:find("^[%w_]+%s*:")) then
            return name:gsub(":$", ""), kind
        end
        return nil
    end
    -- const name = (…) => , const name = function
    local name, value = text:match("^[clv][oea][nrt]s?t?%s+([%w_%$]+)[^=]*=%s*(.*)$")
    if name then
        if value:find("^async%s") or value:find("^function") or value:find("=>") or value:find("^%([^%)]*$") then
            return name, "function"
        end
        return nil
    end
    -- A method: name(…) {
    if line:find("^%s") and line:find("{%s*$") then
        name = text:match("^%*?#?([%w_%$]+)%s*%b<>%s*%(") or text:match("^%*?#?([%w_%$]+)%s*%(")
        if name and not NOT_A_NAME[name] then
            return name, "method"
        end
        -- With a type in front: Java, C#, C++
        name = text:match("^[%w_<>%[%],%.%*&:%s]+%s[%*&]?([%w_~]+)%s*%b()[^=;]*{%s*$")
        if name and not NOT_A_NAME[name] and not NOT_A_NAME[text:match("^[%w_]+")] then
            return name, "method"
        end
    elseif line:find("^[%w_]") and line:find("%)[^;=]*{?%s*$") then
        name = text:match("^[%w_<>%[%],%.%*&:%s]+%s[%*&]?([%w_:~]+)%s*%(")
        if name and not NOT_A_NAME[name] and not NOT_A_NAME[text:match("^[%w_]+")] then
            return name, "function"
        end
    end
end

local BY_TYPE = {
    markdown = function(line)
        local marks, text = line:match("^(#+)%s+(.-)%s*#*$")
        if marks then
            return text, "heading", #marks - 1
        end
    end,
    sh = function(line)
        local name = line:match("^%s*([%w_%-:]+)%s*%(%)") or line:match("^%s*function%s+([%w_%-:]+)")
        if name then
            return name, "function"
        end
    end,
    make = function(line)
        local name = line:match("^([%w_%.%-/%%]+)%s*:[^=]") or line:match("^([%w_%.%-/%%]+)%s*:$")
        if name and name:sub(1, 1) ~= "." then
            return name, "target"
        end
    end,
    toml = function(line)
        local name = line:match("^%s*%[+([^%]]+)%]+")
        if name then
            return name, "section"
        end
    end,
    yaml = function(line)
        local name = line:match("^([%w_%-%.\"'/]+):")
        if name then
            return name, "key"
        end
    end,
    json = function(line)
        local space, name = line:match('^(%s*)"([^"]+)"%s*:')
        if name and #space <= 4 then
            return name, "key"
        end
    end,
    css = function(line)
        local name = line:match("^%s*([^%s].-)%s*{%s*$")
        if name then
            return name, name:sub(1, 1) == "@" and "rule" or "selector"
        end
    end,
    sql = function(line)
        local what, name = line:match("^%s*[Cc][Rr][Ee][Aa][Tt][Ee]%s+(%a+)%s+([%w_%.\"`]+)")
        if name then
            return name, what:lower()
        end
    end,
    html = function(line)
        local level, text = line:match("<[hH]([1-6])[^>]*>([^<]+)")
        if level then
            return vim.trim(text), "heading", tonumber(level) - 1
        end
        local name = line:match('%sid="([^"]+)"')
        if name then
            return "#" .. name, "id"
        end
    end,
}
for _, pair in ipairs({
    { "bash", "sh" }, { "zsh", "sh" }, { "fish", "sh" }, { "dosini", "toml" }, { "conf", "toml" }, { "gitconfig", "toml" },
    { "jsonc", "json" }, { "json5", "json" }, { "scss", "css" }, { "less", "css" }, { "sass", "css" }, { "xhtml", "html" },
}) do
    BY_TYPE[pair[1]] = BY_TYPE[pair[2]]
end

-- Entries for the finder, in the order of the file. pause: called often, to let
-- other work in.
function M.read(buf, pause)
    local filetype = vim.bo[buf].filetype
    local language = vim.treesitter.language.get_lang(filetype) or filetype
    if QUERIES[language] and vim.api.nvim_buf_line_count(buf) < 20000 then
        local found = from_treesitter(buf, language)
        if found and #found > 0 then
            return found
        end
    end
    local read = BY_TYPE[filetype] or code
    local found, width = {}, vim.bo[buf].shiftwidth > 0 and vim.bo[buf].shiftwidth or vim.bo[buf].tabstop
    local fenced = false
    for nth, line in ipairs(vim.api.nvim_buf_get_lines(buf, 0, -1, false)) do
        if filetype == "markdown" and line:find("^%s*```") then
            fenced = not fenced
        end
        if #line < 500 and line ~= "" and not fenced then
            local name, kind, depth = read(line)
            if name and name ~= "" then
                local indent = line:match("^%s*")
                depth = depth or math.floor((#indent:gsub("\t", "") + #indent:gsub("[^\t]", "") * width) / width)
                local col = line:find(name, 1, true) or 1
                found[#found + 1] = { text = name, kind = kind, line = nth, col = col, depth = math.min(depth, 6) }
            end
        end
        if nth % 200 == 0 then
            pause()
        end
    end
    return found
end

return M
