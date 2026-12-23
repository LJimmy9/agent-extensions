-- One colour scheme, built from the page's colours.
-- Definitions get a colour and calls stay plain, so that you see where things
-- live. Italics are kept for emphasis in Markdown.
local api = vim.api
local M = {}

-- For when no page sent colours: a scheme of our own, "ink".
local INK = {
    dark = {
        dark = true,
        bg = "#1c1e23", fg = "#d8dbe0", muted = "#a9aeb7", faint = "#787e89",
        surface = "#22252b", raised = "#262930", border = "#474c56", selection = "#33415a",
        accent = "#86b4ef", negative = "#f28b86", warning = "#e6c877", positive = "#a5cf8c", info = "#7fcdc8",
        comment = "#959aa3", keyword = "#c6a6ea", string = "#a5cf8c", func = "#86b4ef", type = "#7fcdc8",
        number = "#e8ad7c", variable = "#d8dbe0", punctuation = "#a9aeb7",
    },
    light = {
        dark = false,
        bg = "#fafaf8", fg = "#24272d", muted = "#4f545e", faint = "#82878f",
        surface = "#f1f1ee", raised = "#efefeb", border = "#c2c5cb", selection = "#cbdaf0",
        accent = "#174c90", negative = "#9e1c1c", warning = "#6a4c00", positive = "#24591f", info = "#0a5654",
        comment = "#626770", keyword = "#7238a8", string = "#24591f", func = "#174c90", type = "#0a5654",
        number = "#823a0b", variable = "#24272d", punctuation = "#4f545e",
    },
}

M.colors = nil -- in use now

local function channels(hex)
    return tonumber(hex:sub(2, 3), 16), tonumber(hex:sub(4, 5), 16), tonumber(hex:sub(6, 7), 16)
end

-- share of `color` painted over `under`
local function mix(color, under, share)
    local r, g, b = channels(color)
    local ur, ug, ub = channels(under)
    local function one(over, below)
        return math.floor(over * share + below * (1 - share) + 0.5)
    end
    return ("#%02x%02x%02x"):format(one(r, ur), one(g, ug), one(b, ub))
end

local function luminance(hex)
    local function linear(value)
        value = value / 255
        return value <= 0.03928 and value / 12.92 or ((value + 0.055) / 1.055) ^ 2.4
    end
    local r, g, b = channels(hex)
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
end

function M.contrast(a, b)
    local x, y = luminance(a), luminance(b)
    if x < y then
        x, y = y, x
    end
    return (x + 0.05) / (y + 0.05)
end

-- `color`, moved toward `toward` until it can be read on every one of `grounds`.
local function readable(color, grounds, toward, least)
    least = least or 4.5
    local function worst(candidate)
        local lowest = math.huge
        for _, ground in ipairs(grounds) do
            lowest = math.min(lowest, M.contrast(candidate, ground))
        end
        return lowest
    end
    if worst(color) >= least then
        return color
    end
    for step = 1, 20 do
        local candidate = mix(toward, color, step / 20)
        if worst(candidate) >= least then
            return candidate
        end
    end
    return worst(toward) >= worst(color) and toward or color
end

local function is_color(value)
    return type(value) == "string" and value:match("^#%x%x%x%x%x%x$") ~= nil
end

local function complete(colors)
    local dark = colors.dark
    if dark == nil and is_color(colors.bg) then
        dark = luminance(colors.bg) < 0.4
    end
    local full = vim.deepcopy(dark == false and INK.light or INK.dark)
    for name in pairs(full) do
        if is_color(colors[name]) then
            full[name] = colors[name]
        end
    end
    full.dark = dark ~= false
    return full
end

-- Built-in methods and globals that Vim's TypeScript syntax paints as
-- keywords, though they are ordinary calls.
local TYPESCRIPT_PLAIN = {
    "GlobalMethod", "NumberStaticMethod", "NumberMethod", "StringStaticMethod", "StringMethod", "ArrayStaticMethod",
    "ArrayMethod", "ObjectStaticMethod", "ObjectMethod", "SymbolStaticMethod", "FunctionMethod", "MathStaticMethod",
    "DateStaticMethod", "DateMethod", "JSONStaticMethod", "RegExpMethod", "ES6MapMethod", "ES6SetMethod",
    "PromiseStaticMethod", "PromiseMethod", "ReflectMethod", "IntlMethod", "BOMWindowMethod", "BOMNavigatorMethod",
    "ServiceWorkerMethod", "BOMLocationMethod", "BOMHistoryMethod", "ConsoleMethod", "XHRMethod", "FileMethod",
    "FileReaderMethod", "FileListMethod", "BlobMethod", "URLStaticMethod", "SubtleCryptoMethod", "CryptoMethod",
    "HeadersMethod", "RequestMethod", "ResponseMethod", "CacheMethod", "EncodingMethod", "GeolocationMethod",
    "DOMNodeMethod", "DOMElemFuncs", "DOMDocMethod", "DOMEventTargetMethod", "DOMEventMethod", "DOMStorageMethod",
    "DOMFormMethod", "DOMNodeProp", "DOMDocProp", "DOMEventProp", "BOMWindowProp", "BOMLocationProp", "XHRProp",
    "Global", "TestGlobal", "FuncCallArg", "Call", "CallImpl", "Identifier", "IdentifierName", "ObjectLabel", "Property",
    "Member", "VariableDeclaration", "DestructureVariable", "GlobalObjects", "NodeGlobal",
}

local function groups(c)
    local fg, bg, surface = c.fg, c.bg, c.surface
    local faint = readable(c.faint, { bg }, fg, 3)
    local faint_surface = readable(c.faint, { surface }, fg, 3)
    local function text(color)
        return readable(color, { bg }, fg)
    end
    local function on(color, ...)
        return readable(color, { ... }, fg)
    end
    local red, yellow, green, blue = text(c.negative), text(c.warning), text(c.positive), text(c.info)
    local add, change, delete = mix(c.positive, bg, 0.14), mix(c.info, bg, 0.12), mix(c.negative, bg, 0.14)
    local changed_text = mix(c.info, bg, 0.3)
    local match_bg = mix(c.warning, bg, 0.26)
    local bar = mix(c.raised, bg, 0.6)
    local const = text(c.number)
    local cursor = readable(c.accent, { bg }, fg, 3)

    local function mode(color)
        local tint = mix(color, bg, 0.18)
        return { fg = readable(color, { tint }, fg), bg = tint, bold = true }
    end

    local g = {
        -- The editor
        Normal = { fg = fg, bg = bg },
        NormalNC = { fg = fg, bg = bg },
        NormalFloat = { fg = fg, bg = surface },
        FloatBorder = { fg = c.border, bg = surface },
        FloatTitle = { fg = fg, bg = surface, bold = true },
        FloatFooter = { fg = on(c.muted, surface), bg = surface },
        FloatShadow = {},
        FloatShadowThrough = {},
        Cursor = { fg = readable(bg, { cursor }, fg), bg = cursor },
        lCursor = { link = "Cursor" },
        CursorIM = { link = "Cursor" },
        TermCursor = { link = "Cursor" },
        MCursor = { fg = bg, bg = mix(c.accent, bg, 0.65) },
        MCursorVisual = { bg = c.selection },
        CursorLine = { bg = c.raised },
        CursorColumn = { bg = c.raised },
        ColorColumn = { bg = c.raised },
        CursorLineNr = { fg = on(c.muted, c.raised), bg = c.raised, bold = true },
        CursorLineSign = { bg = c.raised },
        CursorLineFold = { bg = c.raised },
        LineNr = { fg = faint },
        LineNrAbove = { link = "LineNr" },
        LineNrBelow = { link = "LineNr" },
        SignColumn = { fg = faint },
        FoldColumn = { fg = faint },
        Folded = { fg = on(c.muted, c.raised), bg = c.raised },
        NonText = { fg = faint },
        Whitespace = { fg = c.border },
        SpecialKey = { fg = faint },
        EndOfBuffer = { fg = bg },
        Conceal = { fg = faint },
        Dimmed = { fg = faint },
        Directory = { fg = text(c.accent) },
        Title = { fg = fg, bold = true },
        Visual = { bg = c.selection },
        VisualNOS = { link = "Visual" },
        Search = { bg = match_bg },
        CurSearch = { fg = readable(bg, { yellow }, fg), bg = yellow, bold = true },
        IncSearch = { link = "CurSearch" },
        Substitute = { link = "CurSearch" },
        MatchParen = { bg = mix(c.accent, bg, 0.22), bold = true },
        QuickFixLine = { bg = c.selection },
        qfFileName = { fg = text(c.accent) },
        qfLineNr = { fg = faint },
        WinSeparator = { fg = c.border },
        VertSplit = { link = "WinSeparator" },
        StatusLine = { fg = on(c.muted, bar), bg = bar },
        StatusLineNC = { fg = on(c.muted, bar), bg = bar },
        StatusLineTerm = { link = "StatusLine" },
        StatusLineTermNC = { link = "StatusLineNC" },
        WinBar = { fg = text(c.muted), bg = bg },
        WinBarNC = { fg = text(c.muted), bg = bg },
        TabLine = { fg = on(c.muted, bar), bg = bar },
        TabLineFill = { bg = bar },
        TabLineSel = { fg = fg, bg = bg, bold = true },
        MsgArea = { fg = fg, bg = bg },
        MsgSeparator = { fg = c.border, bg = bg },
        ModeMsg = { fg = text(c.muted) },
        MoreMsg = { fg = text(c.muted) },
        Question = { fg = text(c.accent) },
        OkMsg = { fg = green },
        StderrMsg = { fg = red },
        StdoutMsg = { fg = fg },
        WarningMsg = { fg = on(c.warning, bg, surface) },
        ErrorMsg = { fg = on(c.negative, bg, surface) },
        NvimInternalError = { link = "ErrorMsg" },
        Pmenu = { fg = fg, bg = surface },
        PmenuBorder = { fg = c.border, bg = surface },
        PmenuSel = { bg = c.selection },
        PmenuKind = { fg = on(c.muted, surface), bg = surface },
        PmenuKindSel = { fg = on(c.muted, c.selection), bg = c.selection },
        PmenuExtra = { fg = on(c.muted, surface), bg = surface },
        PmenuExtraSel = { fg = on(c.muted, c.selection), bg = c.selection },
        PmenuMatch = { fg = on(c.accent, surface), bold = true },
        PmenuMatchSel = { fg = on(c.accent, c.selection), bold = true },
        PmenuSbar = { bg = surface },
        PmenuThumb = { bg = c.border },
        WildMenu = { link = "PmenuSel" },
        ComplMatchIns = { fg = text(c.muted) },
        SpellBad = { sp = red, undercurl = true },
        SpellCap = { sp = yellow, undercurl = true },
        SpellLocal = { sp = blue, undercurl = true },
        SpellRare = { sp = text(c.keyword), undercurl = true },

        -- Differences: a tint behind the code, which stays readable
        DiffAdd = { bg = add },
        DiffChange = { bg = change },
        DiffDelete = { fg = bar, bg = bar }, -- only the room for lines of the other side
        DiffText = { bg = changed_text },
        DiffTextAdd = { bg = mix(c.positive, bg, 0.3) },
        Added = { fg = green },
        Changed = { fg = blue },
        Removed = { fg = red },
        diffAdded = { fg = green, bg = add },
        diffRemoved = { fg = red, bg = delete },
        diffLine = { fg = text(c.muted) },
        diffSubname = { fg = text(c.muted) },
        diffFile = { fg = fg, bold = true },
        diffIndexLine = { fg = faint },

        DiagnosticError = { fg = red },
        DiagnosticWarn = { fg = yellow },
        DiagnosticInfo = { fg = blue },
        DiagnosticHint = { fg = text(c.muted) },
        DiagnosticOk = { fg = green },
        DiagnosticUnderlineError = { sp = red, undercurl = true },
        DiagnosticUnderlineWarn = { sp = yellow, undercurl = true },
        DiagnosticUnderlineInfo = { sp = blue, underline = true },
        DiagnosticUnderlineHint = { sp = faint, underline = true },
        DiagnosticUnderlineOk = { sp = green, underline = true },
        DiagnosticDeprecated = { sp = faint, strikethrough = true },
        DiagnosticUnnecessary = { fg = faint },
        SnippetTabstop = { bg = c.raised },

        -- Code: Vim's own groups
        Comment = { fg = text(c.comment) },
        SpecialComment = { fg = text(c.comment), bold = true },
        Todo = { fg = yellow, bold = true },
        Constant = { fg = const },
        Number = { fg = const },
        Float = { fg = const },
        Boolean = { fg = const },
        String = { fg = text(c.string) },
        Character = { fg = text(c.string) },
        Identifier = { fg = text(c.variable) },
        Function = { fg = text(c.func) },
        Statement = { fg = text(c.keyword) },
        Keyword = { fg = text(c.keyword) },
        Conditional = { fg = text(c.keyword) },
        Repeat = { fg = text(c.keyword) },
        Label = { fg = text(c.keyword) },
        Exception = { fg = text(c.keyword) },
        Operator = { fg = text(c.punctuation) },
        PreProc = { fg = text(c.keyword) },
        Include = { fg = text(c.keyword) },
        Define = { fg = text(c.keyword) },
        Macro = { fg = text(c.keyword) },
        PreCondit = { fg = text(c.keyword) },
        Type = { fg = text(c.type) },
        StorageClass = { fg = text(c.keyword) },
        Structure = { fg = text(c.keyword) },
        Typedef = { fg = text(c.keyword) },
        Special = { fg = fg },
        SpecialChar = { fg = const },
        Delimiter = { fg = text(c.punctuation) },
        Tag = { fg = text(c.keyword) },
        Debug = { fg = yellow },
        Underlined = { underline = true },
        Ignore = { fg = faint },
        Error = { fg = red },

        -- Code: treesitter
        ["@variable"] = { fg = text(c.variable) },
        ["@variable.builtin"] = { fg = text(c.keyword) },
        ["@variable.parameter"] = { fg = text(c.variable) },
        ["@variable.member"] = { fg = text(c.variable) },
        ["@property"] = { fg = text(c.variable) },
        ["@constant"] = { fg = text(c.variable) },
        ["@constant.builtin"] = { link = "Constant" },
        ["@constant.macro"] = { link = "Constant" },
        ["@module"] = { fg = fg },
        ["@module.builtin"] = { fg = fg },
        ["@label"] = { link = "Label" },
        ["@string.escape"] = { link = "SpecialChar" },
        ["@string.regexp"] = { link = "SpecialChar" },
        ["@string.special"] = { link = "SpecialChar" },
        ["@string.special.url"] = { fg = text(c.accent), underline = true },
        ["@type.builtin"] = { link = "Type" },
        ["@attribute"] = { fg = text(c.muted) },
        ["@attribute.builtin"] = { fg = text(c.muted) },
        ["@function"] = { link = "Function" },
        ["@function.method"] = { link = "Function" },
        ["@function.call"] = { fg = fg },
        ["@function.method.call"] = { fg = fg },
        ["@function.builtin"] = { fg = fg },
        ["@function.macro"] = { fg = fg },
        ["@constructor"] = { fg = text(c.punctuation) },
        ["@operator"] = { link = "Operator" },
        ["@punctuation"] = { link = "Delimiter" },
        ["@punctuation.special"] = { link = "Delimiter" },
        ["@comment.error"] = { fg = red, bold = true },
        ["@comment.warning"] = { fg = yellow, bold = true },
        ["@comment.note"] = { fg = blue, bold = true },
        ["@comment.todo"] = { link = "Todo" },
        ["@tag"] = { link = "Tag" },
        ["@tag.builtin"] = { link = "Tag" },
        ["@tag.attribute"] = { fg = text(c.variable) },
        ["@tag.delimiter"] = { link = "Delimiter" },
        ["@diff.plus"] = { link = "diffAdded" },
        ["@diff.minus"] = { link = "diffRemoved" },
        ["@diff.delta"] = { link = "Changed" },

        -- Prose
        ["@markup.heading"] = { fg = fg, bold = true },
        ["@markup.strong"] = { bold = true },
        ["@markup.italic"] = { italic = true },
        ["@markup.strikethrough"] = { strikethrough = true },
        ["@markup.underline"] = { underline = true },
        ["@markup.raw"] = { fg = text(c.string) },
        ["@markup.raw.block"] = { fg = fg },
        ["@markup.link"] = { fg = text(c.accent) },
        ["@markup.link.label"] = { fg = text(c.accent) },
        ["@markup.link.url"] = { fg = text(c.muted), underline = true },
        ["@markup.list"] = { fg = text(c.punctuation) },
        ["@markup.quote"] = { fg = text(c.comment) },
        ["@markup.math"] = { fg = const },
        markdownH1 = { link = "Title" },
        markdownItalic = { italic = true },
        markdownBold = { bold = true },
        markdownCode = { fg = text(c.string) },
        markdownCodeBlock = { fg = fg },
        markdownUrl = { fg = text(c.muted), underline = true },
        htmlItalic = { italic = true },
        htmlArg = { fg = text(c.variable) },
        htmlTagName = { link = "Tag" },
        htmlTag = { link = "Delimiter" },
        htmlEndTag = { link = "Delimiter" },
        ["@lsp.type.function"] = {},
        ["@lsp.type.method"] = {},

        -- JavaScript and TypeScript, where Vim's syntax tells definitions apart
        typescriptBraces = { link = "Delimiter" },
        typescriptParens = { link = "Delimiter" },
        typescriptFuncName = { link = "Function" },
        typescriptMethodName = { link = "Function" },
        typescriptClassName = { link = "Type" },
        typescriptInterfaceName = { link = "Type" },
        typescriptAliasDeclaration = { link = "Type" },
        typescriptTypeReference = { link = "Type" },
        typescriptPredefinedType = { link = "Type" },
        typescriptVariable = { link = "Keyword" },
        typescriptEnumKeyword = { link = "Keyword" },
        typescriptImport = { link = "Keyword" },
        typescriptExport = { link = "Keyword" },
        typescriptOperator = { link = "Keyword" }, -- new, typeof, in
        typescriptArrowFunc = { link = "Operator" },
        typescriptEndColons = { link = "Delimiter" },
        typescriptDocParam = { link = "Comment" },
        typescriptDocNumParam = { link = "Comment" },
        typescriptDocEventRef = { link = "Comment" },
        typescriptBOM = { fg = text(c.variable) },
        typescriptTemplateSB = { link = "SpecialChar" },
        javaScriptBraces = { link = "Delimiter" },
        javaScriptParens = { link = "Delimiter" },
        javaScriptFunction = { link = "Keyword" },
        javaScriptIdentifier = { link = "Keyword" },
        javaScriptMember = { fg = text(c.variable) },
        javaScriptGlobal = { fg = text(c.variable) },
        jsonKeyword = { fg = text(c.variable) },
        jsonQuote = { link = "Delimiter" },
        jsonBraces = { link = "Delimiter" },
        jsonNoise = { link = "Delimiter" },
        cssBraces = { link = "Delimiter" },
        cssClassName = { link = "Type" },
        cssTagName = { link = "Tag" },
        cssProp = { fg = text(c.variable) },
        luaTable = { link = "Delimiter" },
        luaParen = { link = "Delimiter" },
        luaFunc = { fg = fg },
        pythonBuiltin = { fg = fg },
        pythonDecorator = { fg = text(c.muted) },
        pythonDecoratorName = { fg = text(c.muted) },
        rustFuncCall = { fg = fg },
        rustModPath = { fg = fg },
        goFunctionCall = { fg = fg },
        shVariable = { fg = text(c.variable) },
        shDerefSimple = { fg = text(c.variable) },
        helpHeader = { link = "Title" },
        helpHyperTextJump = { fg = text(c.accent) },

        -- Ours: lists and floats
        PiNote = { fg = on(fg, surface) },
        PiMuted = { fg = on(c.muted, surface, c.selection, bg) },
        PiFaint = { fg = readable(c.faint, { surface, c.selection, bg }, fg, 3) },
        PiQuiet = { fg = faint },
        PiAccent = { fg = on(c.accent, surface, bg) },
        PiMatch = { fg = on(c.accent, surface, c.selection), bold = true },
        PiPicked = { bg = c.selection },
        PiFrame = { fg = c.border, bg = surface },
        PiFrameText = { fg = on(c.muted, surface), bg = surface },
        PiFloatTitle = { fg = fg, bg = surface, bold = true },
        PiLineNr = { fg = faint_surface, bg = surface },
        PiKey = { fg = on(c.accent, surface, bg), bold = true },
        PiNew = { fg = on(c.positive, bg, c.raised, surface) },
        PiMoved = { fg = on(c.info, bg, c.raised, surface) },
        PiGone = { fg = on(c.negative, bg, c.raised, surface) },
        PiWarn = { fg = on(c.warning, bg, c.raised, surface) },
        PiFolder = { fg = on(c.accent, bg, c.raised) },

        -- Ours: status line and title lines
        PiBarName = { fg = on(fg, bar), bg = bar },
        PiBarMuted = { fg = on(c.muted, bar), bg = bar },
        PiBarFaint = { fg = readable(c.faint, { bar }, fg, 3), bg = bar },
        PiBarMark = { fg = on(c.warning, bar), bg = bar },
        PiBarLive = { fg = on(c.negative, bar), bg = bar, bold = true },
        PiTitle = { fg = fg, bg = bg },
        PiTitleMuted = { fg = text(c.muted), bg = bg },
        PiTitleFaint = { fg = faint, bg = bg },
        PiTitleMark = { fg = yellow, bg = bg },
        PiTitleKey = { fg = text(c.accent), bg = bg },
        PiModeNormal = mode(c.accent),
        PiModeInsert = mode(c.positive),
        PiModeVisual = mode(c.info),
        PiModeReplace = mode(c.negative),
        PiModeCommand = mode(c.warning),
        PiModeTerminal = mode(c.type),
    }

    -- The strip over a file that changed on disk
    local strip = mix(c.warning, bg, 0.13)
    g.PiStrip = { fg = readable(fg, { strip }, fg), bg = strip }
    g.PiStripMark = { fg = readable(c.warning, { strip }, fg), bg = strip, bold = true }
    g.PiStripKey = { fg = readable(c.muted, { strip }, fg), bg = strip }
    g.PiStripButton = { fg = readable(c.accent, { strip }, fg), bg = strip, bold = true }

    local icon = {
        Blue = c.func, Teal = c.type, Green = c.string, Orange = c.number, Purple = c.keyword,
        Yellow = c.warning, Red = c.negative, Grey = c.muted, Accent = c.accent,
    }
    for name, color in pairs(icon) do
        g["PiIcon" .. name] = { fg = readable(color, { bg, surface, c.selection }, fg, 3) }
    end
    for _, name in ipairs(TYPESCRIPT_PLAIN) do
        g["typescript" .. name] = { fg = text(c.variable) }
    end
    return g
end

function M.apply()
    local c = M.colors
    -- The terminal's bright colours: the same ones, nearer to the text, so that they
    -- are never harder to read
    local function bright(color)
        return mix(c.fg, color, 0.4)
    end
    for name, spec in pairs(groups(c)) do
        api.nvim_set_hl(0, name, spec)
    end
    local terminal = {
        c.raised, c.negative, c.positive, c.warning, c.func, c.keyword, c.type, c.muted,
        c.faint, bright(c.negative), bright(c.positive), bright(c.warning), bright(c.func), bright(c.keyword), bright(c.type), c.fg,
    }
    for nth, color in ipairs(terminal) do
        vim.g["terminal_color_" .. (nth - 1)] = color
    end
    vim.g.colors_name = "pi"
end

local applying = false

-- colors: the page's, or nil for the defaults in the current 'background'.
function M.set(colors)
    colors = complete(colors or { dark = vim.o.background ~= "light" })
    if vim.deep_equal(colors, M.colors) then
        return
    end
    M.colors = colors
    applying = true
    local background = colors.dark and "dark" or "light"
    if vim.o.background ~= background then
        -- Without a name, or Neovim loads the scheme a second time
        vim.g.colors_name = nil
        vim.o.background = background
    end
    M.apply()
    applying = false
end

function M.setup()
    M.set(nil)
    M.from_page = false
    local group = api.nvim_create_augroup("pi.theme", { clear = true })
    -- The page decides the colours, so they survive a :colorscheme.
    api.nvim_create_autocmd("ColorScheme", {
        group = group,
        callback = function()
            if not applying and M.colors then
                applying = true
                vim.cmd.highlight("clear")
                M.apply()
                applying = false
            end
        end,
    })
    api.nvim_create_autocmd("OptionSet", {
        group = group,
        pattern = "background",
        callback = function()
            if not applying and not M.from_page then
                M.set({ dark = vim.o.background == "dark" })
            end
        end,
    })
end

return M
