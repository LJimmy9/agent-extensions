-- Colours: readable, live, and there without a page.
local t = require("lib")

local PAGE = {
    dark = true, bg = "#101010", fg = "#eeeeee", muted = "#a0a0a0", faint = "#6a6a6a", surface = "#1a1a1a", raised = "#202020",
    border = "#333333", selection = "#2a3a5a", accent = "#80a0ff", negative = "#ff8080", warning = "#e0c060", positive = "#80d080",
    info = "#70c0e0", comment = "#909090", keyword = "#c090ff", string = "#90d090", func = "#80b0ff", type = "#70d0d0",
    number = "#e0a070", variable = "#eeeeee", punctuation = "#a0a0a0",
}

-- Groups with their real colours, on every ground they may stand on
local READ = [[
    local contrast = require("pi.theme").contrast
    local colors = require("pi.theme").colors
    local least, low = ...
    local problems = {}
    local function hex(n) return ("#%06x"):format(n) end
    local FAINT = { LineNr = true, NonText = true, SpecialKey = true, SignColumn = true, FoldColumn = true, Conceal = true, Dimmed = true,
        qfLineNr = true, diffIndexLine = true, ComplHint = true, LspInlayHint = true, LineNrAbove = true, LineNrBelow = true, LspCodeLens = true, LspCodeLensSeparator = true, DiagnosticUnnecessary = true, Ignore = true, DiffDelete = "none", EndOfBuffer = "none", Whitespace = "none" }
    for _, name in ipairs(vim.fn.getcompletion("", "highlight")) do
        local spec = vim.api.nvim_get_hl(0, { name = name, link = false })
        local faint = FAINT[name] or (name:match("^Pi") and (name:match("Faint") or name:match("Quiet") or name:match("LineNr") or name:match("^PiIcon")))
        if name:match("delimiter%.vimdoc$") or name:match("Separator$") or name:match("Border$") or name == "PiFrame" or name == "VertSplit" then faint = "none" end
        if spec.fg and faint ~= "none" and not name:match("Cursor$") and name ~= "CursorIM" and not name:match("^Nvim") and not name:match("Shadow") then
            local ground = spec.bg and hex(spec.bg) or colors.bg
            local value = contrast(hex(spec.fg), ground)
            if value < (faint and 3 or 4.5) - 0.01 then problems[#problems + 1] = ("%s %.2f"):format(name, value) end
        end
    end
    return table.concat(problems, ", ")
]]

t.test("theme: everything can be read, in every look", function()
    local e = t.start({})
    t.equal(e:lua(READ), "", "ink, dark")
    e:lua("vim.o.background = 'light'")
    t.equal(e:lua("return vim.api.nvim_get_hl(0, { name = 'Normal' }).bg"), 0xfafaf8)
    t.equal(e:lua(READ), "", "ink, light")
    e:lua("require('pi.host').theme(...)", PAGE)
    t.equal(e:lua(READ), "", "a page's")
    -- A page that sends hardly readable colours
    local poor = vim.tbl_extend("force", PAGE, { comment = "#303030", muted = "#444444", faint = "#222222", string = "#205020", accent = "#203060" })
    e:lua("require('pi.host').theme(...)", poor)
    t.equal(e:lua(READ), "", "a poor page's")
    e:lua("require('pi.host').theme({ dark = false, bg = '#ffffff', fg = '#111111' })")
    t.equal(e:lua(READ), "", "half of the colours")
end)

t.test("theme: live, and the page's look stays", function()
    local e = t.start({})
    local function normal()
        return e:lua("local h = vim.api.nvim_get_hl(0, { name = 'Normal' }) return { h.fg, h.bg }")
    end
    e:lua("require('pi.host').theme(...)", PAGE)
    t.equal(normal(), { 0xeeeeee, 0x101010 })
    e:type(":colorscheme habamax<CR>", 60)
    t.equal(normal(), { 0xeeeeee, 0x101010 })
    e:type(":set background=light<CR>", 60)
    t.equal(normal(), { 0xeeeeee, 0x101010 })
    e:lua("require('pi.host').theme(...)", vim.tbl_extend("force", PAGE, { dark = false, bg = "#ffffff", fg = "#101010" }))
    t.equal(normal(), { 0x101010, 0xffffff })
    t.equal(e:lua("return vim.o.background"), "light")
    e:lua("require('pi.host').theme({ bg = 'nonsense' }) require('pi.host').theme({}) require('pi.host').theme(nil)")
    assert(e:lua("return vim.v.errmsg") == "")
    local none = t.start({ page = false })
    t.equal(none:lua("return vim.api.nvim_get_hl(0, { name = 'Normal' }).bg"), 0x1c1e23, "ink without a page")
end)

t.test("theme: calls plain, definitions coloured, italics only for emphasis", function()
    local folder = t.folder({ ["a.lua"] = "local function make() end\nmake()\n" })
    local e = t.start({ cwd = folder })
    e:lua("require('pi.host').theme(...)", PAGE)
    e:type(":e a.lua<CR>")
    local function color(row, col)
        return e:lua([[
            vim.treesitter.get_parser(0):parse()
            local found
            for _, each in ipairs(vim.treesitter.get_captures_at_pos(0, ...)) do
                local spec = vim.api.nvim_get_hl(0, { name = "@" .. each.capture, link = false })
                found = spec.fg or found
            end
            return found
        ]], row, col)
    end
    t.equal(color(0, 16), 0x80b0ff)
    t.equal(color(1, 0), 0xeeeeee)
    local italic = e:lua([[
        local names = {}
        for _, name in ipairs(vim.fn.getcompletion("", "highlight")) do
            if vim.api.nvim_get_hl(0, { name = name, link = false }).italic then names[#names + 1] = name end
        end
        return names
    ]])
    for _, name in ipairs(italic) do
        assert(name:lower():find("ital") or name:find("emph"), name .. " is italic")
    end
end)

t.test("theme: icons only when the page draws them", function()
    local folder = t.folder({ ["a.lua"] = "" })
    local with = t.start({ cwd = folder })
    with:type("-")
    assert(with:shows("\244\143\132\140 a.lua"), "U+10F10C and a space")
    local without = t.start({ cwd = folder, page = { icons = false } })
    without:type("-")
    assert(not without:shows("\244\143\132"))
    assert(without:shows("a.lua"))
end)

t.test("theme: the terminal's bright colours differ, and read as well", function()
    local light = vim.tbl_extend("force", PAGE, {
        dark = false, bg = "#ffffff", fg = "#1a1a1a", muted = "#5a5a5a", faint = "#8a8a8a", negative = "#b02020", warning = "#7a5a00",
        positive = "#207030", info = "#106080", keyword = "#7030a0", func = "#2040b0", type = "#106070", string = "#207030",
    })
    for _, page in ipairs({ PAGE, light }) do
        local e = t.start()
        e:lua("require('pi.theme').set(...)", page)
        t.equal(e:lua([[
            local contrast, bg = require("pi.theme").contrast, require("pi.theme").colors.bg
            local problems = {}
            for n = 1, 6 do
                local normal, bright = vim.g["terminal_color_" .. n], vim.g["terminal_color_" .. n + 8]
                if normal:lower() == bright:lower() then problems[#problems + 1] = n .. " is the same" end
                if contrast(bright, bg) < 4.49 then problems[#problems + 1] = n .. " is hard to read" end
                if contrast(bright, normal) < 1.1 then problems[#problems + 1] = n .. " looks the same" end
            end
            return problems
        ]]), {})
    end
end)
