-- Which icon and which colour a file gets. The characters belong to our own
-- renderer: without it nothing is shown.
local M = {}

local BASE = 0x10F100
local CODE = {
    folder = 0x00, parent = 0x01, file = 0x02, text = 0x03, markdown = 0x04, code = 0x05, typescript = 0x06,
    javascript = 0x07, react = 0x08, html = 0x09, css = 0x0A, json = 0x0B, lua = 0x0C, python = 0x0D, rust = 0x0E,
    go = 0x0F, shell = 0x10, settings = 0x11, lock = 0x12, git = 0x13, image = 0x14, media = 0x15, archive = 0x16,
    data = 0x17, link = 0x18, search = 0x19, recent = 0x1A, symbol = 0x1B, key = 0x1C, buffer = 0x1D, c = 0x1E,
}
local COLOR = {
    folder = "Accent", parent = "Grey", file = "Grey", text = "Grey", markdown = "Blue", code = "Teal",
    typescript = "Blue", javascript = "Yellow", react = "Teal", html = "Orange", css = "Purple", json = "Yellow",
    lua = "Blue", python = "Green", rust = "Orange", go = "Teal", shell = "Green", settings = "Grey", lock = "Grey",
    git = "Orange", image = "Purple", media = "Purple", archive = "Orange", data = "Green", link = "Teal",
    search = "Grey", recent = "Grey", symbol = "Purple", key = "Grey", buffer = "Grey", c = "Blue",
}

local BY_NAME = {
    ["dockerfile"] = "settings", ["makefile"] = "shell", ["justfile"] = "shell", ["license"] = "text",
    ["licence"] = "text", ["go.sum"] = "lock", ["go.mod"] = "go", ["bun.lockb"] = "lock", ["package-lock.json"] = "lock",
    ["pnpm-lock.yaml"] = "lock", [".gitignore"] = "git", [".gitattributes"] = "git", [".gitmodules"] = "git",
    [".gitconfig"] = "git",
}

local BY_EXTENSION = {}
for kind, extensions in pairs({
    text = "txt log rst adoc org tex",
    markdown = "md markdown mdx",
    typescript = "ts mts cts",
    javascript = "js mjs cjs",
    react = "tsx jsx",
    html = "html htm xhtml xml vue svelte astro",
    css = "css scss sass less styl",
    json = "json jsonc json5 jsonl ndjson",
    lua = "lua luau",
    python = "py pyi pyw ipynb",
    rust = "rs",
    go = "go",
    shell = "sh bash zsh fish ps1 bat cmd nu",
    settings = "toml yaml yml ini conf cfg env properties editorconfig plist tf hcl nix service",
    lock = "lock sum",
    git = "diff patch",
    image = "png jpg jpeg gif webp svg ico bmp avif heic tiff psd fig",
    media = "mp4 mov mkv webm avi mp3 wav flac ogg m4a aac",
    archive = "zip tar gz tgz bz2 xz zst 7z rar jar dmg iso pkg deb rpm",
    data = "sql sqlite sqlite3 db csv tsv parquet",
    code = "vim java kt kts swift rb php cs fs hs ml mli ex exs erl clj scala dart zig nim r jl pl pm el lisp scm asm s wgsl glsl graphql gql proto",
    c = "c h cc cpp cxx hh hpp hxx m mm",
}) do
    for extension in extensions:gmatch("%S+") do
        BY_EXTENSION[extension] = kind
    end
end

M.shown = false -- the page says whether it draws them

local glyphs = {}

-- The character with the space it needs, and its highlight. nil: no icons here.
function M.get(kind)
    if not M.shown then
        return nil
    end
    local glyph = glyphs[kind]
    if not glyph then
        glyph = vim.fn.nr2char(BASE + CODE[kind]) .. " "
        glyphs[kind] = glyph
    end
    return glyph, "PiIcon" .. COLOR[kind]
end

function M.kind(name)
    local base = (name:match("[^/]+$") or name):lower()
    if BY_NAME[base] then
        return BY_NAME[base]
    end
    if base:find("^dockerfile") or base:find("^%.env") then
        return "settings"
    end
    local kind = BY_EXTENSION[base:match("%.([^.]+)$") or ""]
    if kind then
        return kind
    end
    return base:sub(1, 1) == "." and "settings" or "file"
end

function M.file(name)
    return M.get(M.kind(name))
end

return M
