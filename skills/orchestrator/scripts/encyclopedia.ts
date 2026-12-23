#!/usr/bin/env node
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"

type Kind = "book" | "chapter" | "page"
type NodeMeta = { title: string; summary: string; tags: string[]; created?: string; updated?: string; verified?: string; related: string[] }
type Page = { kind: "page"; book: string; chapter: string; slug: string; file: string; meta: NodeMeta; hasFrontmatter: boolean; content: string; bodyStartLine: number }
type NodeIndex = { meta: NodeMeta; hasFrontmatter: boolean; indexExists: boolean; rawFrontmatter: string; body: string }
type Chapter = NodeIndex & { kind: "chapter"; book: string; slug: string; dir: string; indexFile: string; tocFile: string; pages: Page[] }
type Book = NodeIndex & { kind: "book"; slug: string; dir: string; indexFile: string; tocFile: string; chapters: Chapter[] }
type Issue = { category: string; path: string; message: string }
type Encyclopedia = { dir: string; indexFile: string; tocFile: string; books: Book[]; issues: Issue[] }
type Backlink = { from: Page; reasons: string[] }
type Backlinks = { pageBacklinks: Map<string, Backlink[]>; nodeBacklinks: Map<string, Backlink[]>; pageByFile: Map<string, Page> }
type SplitFile = { present: boolean; meta: Record<string, unknown>; rawFrontmatter: string; body: string; bodyStartLine: number }
type Flags = Map<string, string | boolean | string[]>
type SearchEntry = { kind: Kind; book: string; chapter?: string; page?: string; path: string; meta: NodeMeta; node?: Page }
type NodeFields = { title: string; summary: string; tags: string[]; related?: string[] }

const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, TAG = /^[a-z0-9][a-z0-9._:/-]*$/
const MAX_SLUG = 64, MAX_TAG = 64
const ENCYCLOPEDIA_DIR = "encyclopedia", INDEX_FILE = "index.md"
const TOC_FILE = "table_of_contents.md", PAGES_DIR = "pages"
const BOOLEAN_FLAGS = new Set(["append", "stdin", "verified", "full-text", "help"])
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/
const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/
const isAbsolutePath = (value: string) => value.startsWith("/") || value.startsWith("~") || /^[A-Za-z]:[\\/]/.test(value)
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index])

const printJson = (value: unknown) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
const errorCode = (error: unknown) => (error as { code?: string } | undefined)?.code
const toPosix = (value: string) => value.split("\\").join("/")
const pathLabel = (root: string, file: string) => toPosix(relative(root, file)) || "."
const nowTimestamp = () => new Date().toISOString()
const ensureTrailingNewline = (text: string) => (text.endsWith("\n") ? text : `${text}\n`)
const uniqueSorted = (values: string[]) => [...new Set(values)].sort()

const pathExists = async (path: string) => { try { await stat(path); return true } catch (error) { if (errorCode(error) === "ENOENT") return false; throw error } }
const readTextIfExists = async (file: string) => { try { return await readFile(file, "utf8") } catch (error) { if (errorCode(error) === "ENOENT") return undefined; throw error } }
const sortedEntries = async (dir: string) => {
  try { return (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name)) }
  catch (error) { if (errorCode(error) === "ENOENT") return []; throw error }
}
const isInside = (root: string, target: string) => { const rel = relative(root, target); return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)) }
const findProjectRoot = async () => {
  const start = resolve(process.cwd())
  let dir = start
  while (true) {
    if (await pathExists(join(dir, ".git"))) return dir
    if (await pathExists(join(dir, ".agents"))) return dir
    const parent = dirname(dir)
    if (parent === dir) return start
    dir = parent
  }
}

const usage = `Usage: encyclopedia <command> [options]

Content lives under <project>/.agents/encyclopedia/ with generated index.md and
table_of_contents.md at root, book, and chapter levels; pages are notes in
<book>/<chapter>/pages/<page>.md. Do not edit generated files by hand.

Frontmatter: title, summary, tags, created, updated, optional verified and page related
refs (ISO 8601 UTC). save-* sets created=updated on creation and bumps updated on changes;
verify records verified without bumping updated. read excludes frontmatter; inline links
and related refs are relative and produce backlinks.

Commands:
  search [--query <text>] [--tag <tag>]... [--tags <tags>] [--type <book|chapter|page>]...
         [--book <book>] [--chapter <chapter>] [--full-text] [--limit <n>]
    Metadata search matches slug, title, summary, tags, and path; --full-text searches
    page bodies and filenames with snippets; --chapter requires --book.
  read <book> [chapter] [page]
  save-book <book> --title <text> --summary <text> [--tag <tag>]... [--tags <tags>] [--verified]
  save-chapter <book> <chapter> --title <text> --summary <text> [--tag <tag>]... [--tags <tags>] [--verified]
  save-page <book> <chapter> <page> [--title <text>] [--summary <text>] [--tag <tag>]...
            [--tags <tags>] [--related <relative-path>]... [--content <text> | --content-file <path> | --stdin | <content>]
            [--append] [--verified]
    save-* upserts nodes. Title, summary, and content are required on creation; content
    sources are exclusive; omit content for metadata-only updates. Omit tags to preserve
    them; --related replaces refs; --append appends to existing content.
  verify <book> [chapter] [page]
    Set verified=now without bumping updated.
  remove-book <book>
  remove-chapter <book> <chapter>
  remove-page <book> <chapter> <page>
    Remove nodes and regenerate; chapter/page removals bump ancestors.
  rebuild | regenerate
    Regenerate table_of_contents.md outlines and index.md indexes.
  check
    Validate metadata, relative links, orphans, empty nodes, and generated navigation.
  help
`

const isValidSlug = (value: string) => Boolean(value) && value.length <= MAX_SLUG && SLUG.test(value)
const requireSlug = (value: string, label: string) => {
  if (!isValidSlug(value)) throw new Error(`${label} must be a kebab-case slug using lowercase letters, digits, - or _ (max ${MAX_SLUG} chars)`)
  return value
}
const validateTag = (item: string) => {
  const tag = item.trim().toLowerCase()
  if (!tag) return undefined
  if (tag.length <= MAX_TAG && TAG.test(tag)) return tag
  throw new Error(`invalid tag "${item}": use lowercase letters, digits, . _ : / - (max ${MAX_TAG} chars)`)
}
const normalizeTags = (items: string[]) =>
  uniqueSorted(items.flatMap((item) => item.split(",")).map(validateTag).filter((tag): tag is string => Boolean(tag)))
const listValue = (value: unknown) => Array.isArray(value) ? value : typeof value === "string" ? [value] : []
const sanitizeTags = (value: unknown) => {
  const tags: string[] = []
  for (const item of listValue(value)) if (typeof item === "string") try { const tag = validateTag(item); if (tag) tags.push(tag) } catch {}
  return uniqueSorted(tags)
}
const sanitizeRelated = (value: unknown) => {
  const refs: string[] = []
  for (const item of listValue(value)) if (typeof item === "string") { const ref = item.trim(); if (ref && !refs.includes(ref)) refs.push(ref) }
  return refs
}
const parseScalar = (raw: string) => {
  const value = raw.trim()
  if (!value) return ""
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'")
  if (value.startsWith('"') || value.startsWith("[") || value.startsWith("{")) { try { return JSON.parse(value) } catch { return value } }
  return value
}
const parseFrontmatterBlock = (lines: string[], end: number) => {
  const meta: Record<string, unknown> = {}
  for (let i = 1; i < end; i++) {
    const line = lines[i]
    if (!line.trim() || line.trim().startsWith("#")) continue
    const match = line.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/)
    if (!match) continue
    const key = match[1], raw = (match[2] ?? "").trim()
    if (raw) { meta[key] = parseScalar(raw); continue }
    const list: string[] = []
    let j = i + 1
    while (j < end) {
      const item = lines[j].match(/^\s*-\s+(.*)$/)
      if (!item) break
      const parsed = parseScalar(item[1])
      list.push(typeof parsed === "string" ? parsed : String(parsed)); j++
    }
    if (list.length) { meta[key] = list; i = j - 1 } else meta[key] = ""
  }
  return meta
}
const splitFrontmatter = (text: string): SplitFile => {
  const lines = text.replace(/\r\n/g, "\n").split("\n")
  if ((lines[0] ?? "").trim() !== "---") {
    return { present: false, meta: {}, rawFrontmatter: "", body: lines.join("\n"), bodyStartLine: 1 }
  }
  let end = -1
  for (let i = 1; i < lines.length; i++) if (lines[i].trim() === "---") { end = i; break }
  if (end === -1) throw new Error("unterminated YAML frontmatter")
  const rawFrontmatter = lines.slice(0, end + 1).join("\n")
  const rawBody = lines.slice(end + 1).join("\n")
  const hasLeadingBlank = rawBody.startsWith("\n")
  return {
    present: true, meta: parseFrontmatterBlock(lines, end), rawFrontmatter,
    body: hasLeadingBlank ? rawBody.slice(1) : rawBody, bodyStartLine: hasLeadingBlank ? end + 3 : end + 2,
  }
}
const sanitizeTimestamp = (value: unknown) => {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  if (!ISO_TIMESTAMP.test(trimmed)) return undefined
  const time = Date.parse(trimmed)
  return Number.isNaN(time) ? undefined : new Date(time).toISOString()
}
const emptyMeta = (): NodeMeta => ({ title: "", summary: "", tags: [], related: [] })
const parseMeta = (record: Record<string, unknown>): NodeMeta => ({
  title: typeof record.title === "string" ? record.title.trim() : "",
  summary: typeof record.summary === "string" ? record.summary.trim() : "",
  tags: sanitizeTags(record.tags), created: sanitizeTimestamp(record.created),
  updated: sanitizeTimestamp(record.updated), verified: sanitizeTimestamp(record.verified),
  related: sanitizeRelated(record.related),
})
const serializeMeta = (meta: NodeMeta, kind: Kind) => {
  const lines = ["---", `title: ${JSON.stringify(meta.title)}`, `summary: ${JSON.stringify(meta.summary)}`, `tags: ${JSON.stringify(meta.tags)}`]
  const dates: Array<[string, string | undefined]> = [["created", meta.created], ["updated", meta.updated], ["verified", meta.verified]]
  for (const [key, value] of dates) if (value) lines.push(`${key}: ${JSON.stringify(value)}`)
  if (kind === "page" && meta.related.length) lines.push(`related: ${JSON.stringify(meta.related)}`)
  return [...lines, "---"].join("\n")
}
const serializeDocument = (meta: NodeMeta, kind: Kind, content: string) => {
  const body = content.replace(/^\n+/, ""), frontmatter = serializeMeta(meta, kind)
  return body ? `${frontmatter}\n\n${ensureTrailingNewline(body)}` : `${frontmatter}\n`
}
const serializePageFile = (meta: NodeMeta, content: string) => serializeDocument(meta, "page", content)
const validateRelativeRef = (value: string, label: string) => {
  const ref = value.trim()
  if (!ref) throw new Error(`${label} cannot be empty`)
  if (isAbsolutePath(ref)) throw new Error(`${label} "${ref}" must be a relative path`)
  if (ref.includes("\\")) throw new Error(`${label} "${ref}" must use forward slashes`)
  if (URL_SCHEME.test(ref)) throw new Error(`${label} "${ref}" must be a relative path, not a URL`)
  return ref
}
const pushOrphan = (issues: Issue[], root: string, file: string, message: string) =>
  issues.push({ category: "orphan", path: pathLabel(root, file), message })

const parseIndexText = (root: string, file: string, text: string, issues: Issue[]) => {
  try {
    const split = splitFrontmatter(text)
    return {
      meta: split.present ? parseMeta(split.meta) : emptyMeta(), hasFrontmatter: split.present,
      rawFrontmatter: split.rawFrontmatter, body: split.body, bodyStartLine: split.bodyStartLine,
    }
  } catch (error) {
    issues.push({ category: "invalid-frontmatter", path: pathLabel(root, file), message: errorText(error) })
    return { meta: emptyMeta(), hasFrontmatter: false, rawFrontmatter: "", body: text.replace(/\r\n/g, "\n"), bodyStartLine: 1 }
  }
}
const readNodeIndex = async (root: string, indexFile: string, issues: Issue[]): Promise<NodeIndex> => {
  const text = await readTextIfExists(indexFile)
  if (text === undefined) return { meta: emptyMeta(), hasFrontmatter: false, indexExists: false, rawFrontmatter: "", body: "" }
  const parsed = parseIndexText(root, indexFile, text, issues)
  return { meta: parsed.meta, hasFrontmatter: parsed.hasFrontmatter, indexExists: true, rawFrontmatter: parsed.rawFrontmatter, body: parsed.body }
}
const readPage = async (root: string, file: string, book: string, chapter: string, slug: string, issues: Issue[]): Promise<Page> => {
  const text = await readFile(file, "utf8")
  const parsed = parseIndexText(root, file, text, issues)
  return { kind: "page", book, chapter, slug, file, meta: parsed.meta, hasFrontmatter: parsed.hasFrontmatter, content: parsed.body, bodyStartLine: parsed.bodyStartLine }
}
const loadChapter = async (root: string, encyclopediaDir: string, bookSlug: string, chapterSlug: string, issues: Issue[]): Promise<Chapter> => {
  const dir = join(encyclopediaDir, bookSlug, chapterSlug), indexFile = join(dir, INDEX_FILE)
  const index = await readNodeIndex(root, indexFile, issues), pagesDir = join(dir, PAGES_DIR)
  const pages: Page[] = []
  for (const dirent of await sortedEntries(pagesDir)) {
    if (dirent.name.startsWith(".")) continue
    const full = join(pagesDir, dirent.name)
    if (dirent.isFile() && dirent.name.endsWith(".md")) {
      const slug = dirent.name.slice(0, -3)
      if (!isValidSlug(slug)) { pushOrphan(issues, root, full, "page file name must be a kebab-case slug ending in .md"); continue }
      pages.push(await readPage(root, full, bookSlug, chapterSlug, slug, issues))
    } else if (dirent.isDirectory()) pushOrphan(issues, root, full, "nested directories under pages/ are not supported")
    else pushOrphan(issues, root, full, "stray file under pages/ (expected <page>.md)")
  }
  return { ...index, kind: "chapter", book: bookSlug, slug: chapterSlug, dir, indexFile, tocFile: join(dir, TOC_FILE), pages }
}
const loadBook = async (root: string, encyclopediaDir: string, slug: string, issues: Issue[]): Promise<Book> => {
  const dir = join(encyclopediaDir, slug), indexFile = join(dir, INDEX_FILE)
  const index = await readNodeIndex(root, indexFile, issues)
  const chapters: Chapter[] = []
  for (const dirent of await sortedEntries(dir)) {
    if (dirent.name.startsWith(".")) continue
    if (dirent.name === INDEX_FILE || dirent.name === TOC_FILE) continue
    const full = join(dir, dirent.name)
    if (dirent.name === PAGES_DIR) pushOrphan(issues, root, full, "pages/ must live inside a chapter, not directly under a book")
    else if (dirent.isDirectory()) {
      if (!isValidSlug(dirent.name)) { pushOrphan(issues, root, full, "chapter folder name must be a kebab-case slug"); continue }
      chapters.push(await loadChapter(root, encyclopediaDir, slug, dirent.name, issues))
    } else pushOrphan(issues, root, full, "stray file under book folder (expected index.md, table_of_contents.md, or chapter folders)")
  }
  return { ...index, kind: "book", slug, dir, indexFile, tocFile: join(dir, TOC_FILE), chapters }
}
const loadEncyclopedia = async (root: string): Promise<Encyclopedia> => {
  const dir = join(root, ".agents", ENCYCLOPEDIA_DIR), issues: Issue[] = [], books: Book[] = []
  for (const dirent of await sortedEntries(dir)) {
    if (dirent.name.startsWith(".")) continue
    if (dirent.name === INDEX_FILE || dirent.name === TOC_FILE) continue
    const full = join(dir, dirent.name)
    if (!dirent.isDirectory()) pushOrphan(issues, root, full, "stray file at encyclopedia root (expected index.md, table_of_contents.md, or book folders)")
    else if (!isValidSlug(dirent.name)) pushOrphan(issues, root, full, "book folder name must be a kebab-case slug")
    else books.push(await loadBook(root, dir, dirent.name, issues))
  }
  return { dir, indexFile: join(dir, INDEX_FILE), tocFile: join(dir, TOC_FILE), books, issues }
}

const analyzeLinkTarget = (raw: string) => {
  const target = raw.trim().replace(/^<|>$/g, "")
  if (!target || target.startsWith("#")) return { kind: "skip" } as const
  if (target.startsWith("file:")) return { kind: "invalid", message: "absolute file link is not allowed; use a relative path" } as const
  if (URL_SCHEME.test(target)) return { kind: "skip" } as const
  const pathPart = target.split("#")[0].split("?")[0]
  if (!pathPart) return { kind: "skip" } as const
  let decoded = pathPart
  try { decoded = decodeURIComponent(pathPart) } catch {}
  if (isAbsolutePath(decoded)) {
    return { kind: "invalid", message: `absolute path "${target}" is not allowed; use a relative path` } as const
  }
  if (decoded.includes("\\")) return { kind: "invalid", message: `relative link "${target}" must use forward slashes` } as const
  return { kind: "relative", path: decoded } as const
}
const extractMarkdownLinks = (content: string) =>
  [...content.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)].map((match) => match[1])
const buildBacklinks = (encyclopedia: Encyclopedia): Backlinks => {
  const pageByFile = new Map<string, Page>()
  const nodeFiles = new Set<string>([encyclopedia.indexFile])
  for (const book of encyclopedia.books) {
    nodeFiles.add(book.indexFile)
    for (const chapter of book.chapters) {
      nodeFiles.add(chapter.indexFile)
      for (const page of chapter.pages) pageByFile.set(page.file, page)
    }
  }
  const pageBacklinks = new Map<string, Backlink[]>()
  const nodeBacklinks = new Map<string, Backlink[]>()
  const add = (map: Map<string, Backlink[]>, targetFile: string, from: Page, reason: string) => {
    const list = map.get(targetFile) ?? []
    if (!map.has(targetFile)) map.set(targetFile, list)
    const existing = list.find((item) => item.from.file === from.file)
    if (!existing) list.push({ from, reasons: [reason] })
    else if (!existing.reasons.includes(reason)) existing.reasons.push(reason)
  }
  for (const page of pageByFile.values()) {
    const targets: Array<{ path: string; reason: string }> = []
    for (const raw of extractMarkdownLinks(page.content)) {
      const analyzed = analyzeLinkTarget(raw)
      if (analyzed.kind === "relative") targets.push({ path: analyzed.path, reason: "link" })
    }
    for (const ref of page.meta.related) {
      const analyzed = analyzeLinkTarget(ref)
      if (analyzed.kind === "relative") targets.push({ path: analyzed.path, reason: "related" })
    }
    for (const target of targets) {
      const abs = resolve(dirname(page.file), target.path)
      if (pageByFile.has(abs) && abs !== page.file) add(pageBacklinks, abs, page, target.reason)
      if (nodeFiles.has(abs)) add(nodeBacklinks, abs, page, target.reason)
    }
  }
  for (const map of [pageBacklinks, nodeBacklinks]) {
    for (const list of map.values()) {
      list.sort((a, b) => a.from.file.localeCompare(b.from.file))
      for (const item of list) item.reasons.sort()
    }
  }
  return { pageBacklinks, nodeBacklinks, pageByFile }
}

const relativeLink = (fromFile: string, toFile: string) => toPosix(relative(dirname(fromFile), toFile)) || toPosix(toFile)
const mdText = (value: string) => value.replace(/\[/g, "\\[").replace(/\]/g, "\\]")
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim()
const tocBody = (entries: Array<{ title: string; summary: string; file: string }>, fromFile: string, empty: string) => {
  const lines = ["# Table of Contents", ""]
  if (!entries.length) lines.push(empty)
  for (const entry of entries) {
    const brief = oneLine(entry.summary) || "(no summary)"
    lines.push(`- [${mdText(entry.title)}](${relativeLink(fromFile, entry.file)}) — ${brief}`)
  }
  return ensureTrailingNewline(lines.join("\n"))
}
const rootTocBody = (encyclopedia: Encyclopedia) => tocBody(
  encyclopedia.books.map((book) => ({ title: book.meta.title || book.slug, summary: book.meta.summary, file: book.indexFile })), encyclopedia.tocFile, "_No books yet._",
)
const bookTocBody = (book: Book) => tocBody(
  book.chapters.map((chapter) => ({ title: chapter.meta.title || chapter.slug, summary: chapter.meta.summary, file: chapter.indexFile })), book.tocFile, "_No chapters yet._",
)
const chapterTocBody = (chapter: Chapter) => tocBody(
  chapter.pages.map((page) => ({ title: page.meta.title || page.slug, summary: page.meta.summary, file: page.file })), chapter.tocFile, "_No pages yet._",
)

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const indexTagsForRoot = (encyclopedia: Encyclopedia) => uniqueSorted(encyclopedia.books.flatMap((book) => book.meta.tags))
const classificationTagsForChapter = (chapter: Chapter) => uniqueSorted(chapter.pages.flatMap((page) => page.meta.tags))
const classificationTagsForBook = (book: Book) =>
  uniqueSorted(book.chapters.flatMap((chapter) => [...chapter.meta.tags, ...chapter.pages.flatMap((page) => page.meta.tags)]))
const classificationTagsForRoot = (encyclopedia: Encyclopedia) =>
  uniqueSorted(encyclopedia.books.flatMap((book) => classificationTagsForBook(book)))
const tagMatchTerms = (tag: string) => {
  const slug = tag.toLowerCase()
  const humanized = slug.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim()
  return humanized && humanized !== slug ? [slug, humanized] : [slug]
}
const tagMatchPatterns = (tag: string) =>
  tagMatchTerms(tag).map((term) => new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(term)}(?![A-Za-z0-9_])`, "i"))
const indexEntryLines = (tag: string, page: Page) => {
  const patterns = tagMatchPatterns(tag)
  const terms = tagMatchTerms(tag)
  const matches: Array<{ line: number; snippet: string }> = []
  const bodyLines = page.content.split("\n")
  for (let i = 0; i < bodyLines.length; i++) {
    const rawLine = bodyLines[i]
    if (!rawLine.trim()) continue
    if (patterns.some((pattern) => pattern.test(rawLine))) {
      matches.push({ line: page.bodyStartLine + i, snippet: makeSnippet(oneLine(rawLine), terms, 160) })
    }
  }
  return matches
}
const metaHasTag = (meta: NodeMeta, tag: string) => meta.tags.some((item) => item.toLowerCase() === tag.toLowerCase())
const indexMatchesForTag = (tag: string, pages: Page[]) => pages
  .map((page) => ({ page, lines: indexEntryLines(tag, page) })).filter(({ page, lines }) => metaHasTag(page.meta, tag) || lines.length > 0)
const chapterMatchesTag = (tag: string, chapter: Chapter) =>
  metaHasTag(chapter.meta, tag) || chapter.pages.some((page) => metaHasTag(page.meta, tag) || indexEntryLines(tag, page).length > 0)
const bookMatchesTag = (tag: string, book: Book) =>
  metaHasTag(book.meta, tag) || book.chapters.some((chapter) => chapterMatchesTag(tag, chapter))

const renderTagSection = (heading: string, tags: string[], render: (tag: string) => string[]) => {
  const lines = [`## ${heading}`, ""]
  if (!tags.length) return [...lines, "_None._"]
  tags.forEach((tag, index) => {
    if (index > 0) lines.push("")
    lines.push(`### \`${tag}\``, ...render(tag))
  })
  return lines
}
const indexDocument = (tags: string[], classifications: string[], render: (tag: string) => string[]) => {
  const tagSet = new Set(tags.map((tag) => tag.toLowerCase()))
  const remaining = classifications.filter((tag) => !tagSet.has(tag.toLowerCase()))
  return ensureTrailingNewline(
    ["# Index", "", ...renderTagSection("Tags", tags, render), "", ...renderTagSection("Classifications", remaining, render)].join("\n"),
  )
}
const renderPageMatches = (tag: string, pages: Page[], fromFile: string) => {
  const matches = indexMatchesForTag(tag, pages)
  if (!matches.length) return ["_No matching pages._"]
  return matches.flatMap(({ page, lines }) => {
    const link = relativeLink(fromFile, page.file)
    const title = mdText(page.meta.title || page.slug)
    return [`- [${title}](${link})`, ...lines.map((item) => `  - [L${item.line}](${link}#L${item.line}): ${item.snippet}`)]
  })
}
const linkIndexBody = (
  tags: string[], classifications: string[], fromFile: string, emptyLabel: string,
  targetsForTag: (tag: string) => Array<{ title: string; file: string }>,
) => indexDocument(tags, classifications, (tag) => {
  const targets = targetsForTag(tag)
  if (!targets.length) return [`_No matching ${emptyLabel}._`]
  return targets.map((target) => `- [${mdText(target.title)}](${relativeLink(fromFile, target.file)})`)
})
const rootIndexBody = (encyclopedia: Encyclopedia) => linkIndexBody(
  indexTagsForRoot(encyclopedia), classificationTagsForRoot(encyclopedia), encyclopedia.indexFile, "books",
  (tag) => encyclopedia.books.filter((book) => bookMatchesTag(tag, book))
    .map((book) => ({ title: book.meta.title || book.slug, file: book.indexFile })),
)
const bookIndexBody = (book: Book) => linkIndexBody(
  uniqueSorted(book.meta.tags), classificationTagsForBook(book), book.indexFile, "chapters",
  (tag) => book.chapters.filter((chapter) => chapterMatchesTag(tag, chapter))
    .map((chapter) => ({ title: chapter.meta.title || chapter.slug, file: chapter.indexFile })),
)
const chapterIndexBody = (chapter: Chapter) => indexDocument(
  uniqueSorted(chapter.meta.tags), classificationTagsForChapter(chapter),
  (tag) => renderPageMatches(tag, chapter.pages, chapter.indexFile),
)

const buildGeneratedFiles = (encyclopedia: Encyclopedia) => {
  const files = [
    { file: encyclopedia.tocFile, content: rootTocBody(encyclopedia) }, { file: encyclopedia.indexFile, content: rootIndexBody(encyclopedia) },
  ]
  const skipped: Issue[] = []
  const addNodeIndex = (node: Book | Chapter, body: string) => {
    if (node.hasFrontmatter && node.indexExists) files.push({ file: node.indexFile, content: `${node.rawFrontmatter}\n\n${body}` })
    else skipped.push({
      category: "missing-metadata", path: pathLabel(dirname(dirname(encyclopedia.dir)), node.indexFile),
      message: "cannot regenerate index.md without YAML frontmatter metadata",
    })
  }
  for (const book of encyclopedia.books) {
    files.push({ file: book.tocFile, content: bookTocBody(book) })
    addNodeIndex(book, bookIndexBody(book))
    for (const chapter of book.chapters) {
      files.push({ file: chapter.tocFile, content: chapterTocBody(chapter) })
      addNodeIndex(chapter, chapterIndexBody(chapter))
    }
  }
  return { files, skipped }
}
const writeIfChanged = async (file: string, content: string) => {
  const existing = await readTextIfExists(file)
  if (existing === content) return false
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content, "utf8")
  return true
}
const regenerateAll = async (root: string) => {
  const encyclopedia = await loadEncyclopedia(root)
  const { files, skipped } = buildGeneratedFiles(encyclopedia)
  const changed: string[] = []
  for (const item of files) {
    if (await writeIfChanged(item.file, item.content)) changed.push(pathLabel(root, item.file))
  }
  return { encyclopedia, files: files.map((item) => pathLabel(root, item.file)), changed, skipped }
}
const touchIndexUpdated = async (file: string, kind: Kind, now: string) => {
  const text = await readTextIfExists(file)
  if (text === undefined) return
  let split: SplitFile
  try { split = splitFrontmatter(text) } catch { return }
  if (!split.present) return
  const meta = parseMeta(split.meta)
  meta.created = meta.created ?? meta.updated ?? now; meta.updated = now
  await writeFile(file, serializeDocument(meta, kind, split.body), "utf8")
}
const touchAncestors = async (encyclopedia: Encyclopedia, bookSlug: string, chapterSlug: string | undefined, now: string) => {
  const book = encyclopedia.books.find((item) => item.slug === bookSlug)
  if (chapterSlug) {
    const chapter = book?.chapters.find((item) => item.slug === chapterSlug)
    if (chapter) await touchIndexUpdated(chapter.indexFile, "chapter", now)
  }
  if (book) await touchIndexUpdated(book.indexFile, "book", now)
}
const publicMeta = (meta: NodeMeta, kind: Kind) => ({
  title: meta.title, summary: meta.summary, tags: meta.tags, created: meta.created,
  updated: meta.updated, verified: meta.verified,
  ...(kind === "page" && meta.related.length ? { related: meta.related } : {}),
})
const publicBacklinks = (root: string, items: Backlink[] | undefined) => (items ?? []).map((item) => ({
  book: item.from.book, chapter: item.from.chapter, page: item.from.slug,
  title: item.from.meta.title || item.from.slug, path: pathLabel(root, item.from.file), reasons: item.reasons,
}))

const parseArgs = (args: string[]) => {
  const positionals: string[] = []
  const flags: Flags = new Map()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === "--help" || arg === "-h") { flags.set("help", true); continue }
    if (!arg.startsWith("--")) { positionals.push(arg); continue }
    const key = arg.slice(2)
    if (BOOLEAN_FLAGS.has(key)) { flags.set(key, true); continue }
    const value = args[i + 1]
    if (value === undefined || value.startsWith("--")) throw new Error(`missing value for --${key}`)
    i++
    const existing = flags.get(key)
    if (existing === undefined) flags.set(key, value)
    else if (Array.isArray(existing)) existing.push(value)
    else if (typeof existing === "string") flags.set(key, [existing, value])
    else flags.set(key, value)
  }
  return { positionals, flags }
}
const flagStrings = (flags: Flags, key: string) => {
  const value = flags.get(key)
  if (value === undefined) return []
  if (typeof value === "string") return [value]
  if (Array.isArray(value)) return value
  throw new Error(`--${key} requires a value`)
}
const flagString = (flags: Flags, key: string) => flagStrings(flags, key).at(-1)
const flagBool = (flags: Flags, key: string) => flags.get(key) === true
const hasFlag = (flags: Flags, key: string) => flags.has(key)
const tagInputs = (flags: Flags) => [...flagStrings(flags, "tag"), ...flagStrings(flags, "tags")]
const hasTagInput = (flags: Flags) => hasFlag(flags, "tag") || hasFlag(flags, "tags")
const readStdin = async () => {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString("utf8")
}
const queryTerms = (query: string) => query.toLowerCase().split(/\s+/).map((term) => term.trim()).filter((term) => term.length > 0)
const matchesTerms = (text: string, terms: string[]) => {
  const lower = text.toLowerCase()
  return terms.every((term) => lower.includes(term))
}
const makeSnippet = (text: string, terms: string[], size = 500) => {
  const lower = text.toLowerCase()
  let index = -1
  for (const term of terms) {
    const found = lower.indexOf(term)
    if (found !== -1 && (index === -1 || found < index)) index = found
  }
  const start = Math.max(0, (index === -1 ? 0 : index) - 150)
  const end = Math.min(text.length, start + size)
  const body = text.slice(start, end).replace(/\s+/g, " ").trim()
  return `${start > 0 ? "..." : ""}${body}${end < text.length ? "..." : ""}`
}

const validateNodeMeta = (
  root: string, file: string, kind: Kind, meta: NodeMeta,
  hasFrontmatter: boolean, indexExists: boolean | undefined, issues: Issue[],
) => {
  const path = pathLabel(root, file)
  const fail = (message: string) => issues.push({ category: "missing-metadata", path, message })
  if (indexExists === false) return fail(`missing ${kind} index.md`)
  if (!hasFrontmatter) return fail("missing YAML frontmatter metadata")
  const missing: Array<[boolean, string]> = [
    [!meta.title, "title"], [!meta.summary, "summary"], [!meta.tags.length, "tags"],
    [!meta.created, "created timestamp"], [!meta.updated, "updated timestamp"],
  ]
  for (const [absent, message] of missing) if (absent) fail(`missing ${message}`)
}
const checkLinks = async (root: string, encyclopedia: Encyclopedia, issues: Issue[]) => {
  const backlinks = buildBacklinks(encyclopedia)
  const pageFiles = new Set(backlinks.pageByFile.keys())
  const verifyTarget = async (fromFile: string, raw: string, label: string, related: boolean) => {
    const analyzed = analyzeLinkTarget(raw)
    if (analyzed.kind === "skip") return
    const fail = (message: string) => issues.push({ category: "broken-link", path: pathLabel(root, fromFile), message: `${label}: ${message}` })
    if (analyzed.kind === "invalid") return fail(analyzed.message)
    const target = resolve(dirname(fromFile), analyzed.path)
    if (!isInside(root, target)) return fail(`relative link "${raw}" escapes the project root`)
    if (!(await pathExists(target))) return fail(`broken relative link "${raw}"`)
    if (related && !pageFiles.has(target)) fail(`related ref "${raw}" does not target a page`)
  }
  for (const page of backlinks.pageByFile.values()) {
    for (const raw of extractMarkdownLinks(page.content)) await verifyTarget(page.file, raw, "markdown link", false)
    for (const ref of page.meta.related) await verifyTarget(page.file, ref, "related ref", true)
  }
}
const checkGenerated = async (root: string, encyclopedia: Encyclopedia, issues: Issue[]) => {
  const { files } = buildGeneratedFiles(encyclopedia)
  for (const item of files) {
    const path = pathLabel(root, item.file)
    const actual = await readTextIfExists(item.file)
    if (actual === undefined) {
      const isRootIndex = item.file === encyclopedia.indexFile
      const isNodeIndex = item.file.endsWith(`/${INDEX_FILE}`) && !isRootIndex
      if (isNodeIndex) continue
      issues.push({ category: "missing-generated", path, message: "missing generated file" })
      continue
    }
    if (actual.replace(/\r\n/g, "\n") !== item.content) {
      issues.push({ category: "stale-generated", path, message: "generated navigation is stale; run encyclopedia rebuild" })
    }
  }
}
const checkEncyclopedia = async (root: string) => {
  const encyclopedia = await loadEncyclopedia(root)
  const issues: Issue[] = [...encyclopedia.issues]
  if (!encyclopedia.books.length) issues.push({ category: "empty-node", path: pathLabel(root, encyclopedia.dir), message: "encyclopedia has no books" })
  const checkMeta = (file: string, kind: Kind, meta: NodeMeta, hasFrontmatter: boolean, indexExists?: boolean) =>
    validateNodeMeta(root, file, kind, meta, hasFrontmatter, indexExists, issues)
  for (const book of encyclopedia.books) {
    checkMeta(book.indexFile, "book", book.meta, book.hasFrontmatter, book.indexExists)
    if (!book.chapters.length) issues.push({ category: "empty-node", path: pathLabel(root, book.dir), message: "book has no chapters" })
    for (const chapter of book.chapters) {
      checkMeta(chapter.indexFile, "chapter", chapter.meta, chapter.hasFrontmatter, chapter.indexExists)
      if (!chapter.pages.length) issues.push({ category: "empty-node", path: pathLabel(root, chapter.dir), message: "chapter has no pages" })
      for (const page of chapter.pages) {
        checkMeta(page.file, "page", page.meta, page.hasFrontmatter, true)
        if (!page.content.trim()) issues.push({ category: "empty-node", path: pathLabel(root, page.file), message: "page has empty content" })
      }
    }
  }
  await checkLinks(root, encyclopedia, issues)
  await checkGenerated(root, encyclopedia, issues)
  return { encyclopedia, issues }
}

const findBook = (encyclopedia: Encyclopedia, slug: string) => encyclopedia.books.find((book) => book.slug === slug)
const findChapter = (book: Book, slug: string) => book.chapters.find((chapter) => chapter.slug === slug)
const findPage = (chapter: Chapter, slug: string) => chapter.pages.find((page) => page.slug === slug)
const requireFound = <T>(item: T | undefined, message: string) => {
  if (!item) throw new Error(message)
  return item
}
const requireBook = (encyclopedia: Encyclopedia, slug: string) =>
  requireFound(findBook(encyclopedia, slug), `no book found for slug "${slug}"`)
const requireChapter = (book: Book, slug: string) =>
  requireFound(findChapter(book, slug), `no chapter "${book.slug}/${slug}" found`)
const requirePage = (chapter: Chapter, slug: string) =>
  requireFound(findPage(chapter, slug), `no page "${chapter.book}/${chapter.slug}/${slug}" found`)
const parseNodeArgs = (positionals: string[], command: string) => {
  if (positionals.length < 1 || positionals.length > 3) throw new Error(`${command} requires <book> [chapter] [page]`)
  const bookSlug = requireSlug(positionals[0], "book")
  const chapterSlug = positionals[1] ? requireSlug(positionals[1], "chapter") : undefined
  const pageSlug = positionals[2] ? requireSlug(positionals[2], "page") : undefined
  if (pageSlug && !chapterSlug) throw new Error("page requires <book> <chapter> <page>")
  return { bookSlug, chapterSlug, pageSlug }
}
const resolveFields = (existing: NodeMeta | undefined, flags: Flags, kind: Kind): NodeFields => {
  const titleInput = flagString(flags, "title")
  const summaryInput = flagString(flags, "summary")
  if (titleInput !== undefined && !titleInput.trim()) throw new Error("title cannot be empty")
  if (summaryInput !== undefined && !summaryInput.trim()) throw new Error("summary cannot be empty")
  const title = titleInput?.trim() ?? existing?.title ?? ""
  const summary = summaryInput?.trim() ?? existing?.summary ?? ""
  if (!title) throw new Error(`title is required when creating a new ${kind}`)
  if (!summary) throw new Error(`summary is required when creating a new ${kind}`)
  const tags = hasTagInput(flags) ? normalizeTags(tagInputs(flags)) : existing?.tags ?? []
  return { title, summary, tags }
}
const sameCoreFields = (meta: NodeMeta, fields: NodeFields) =>
  meta.title === fields.title && meta.summary === fields.summary && sameList(meta.tags, fields.tags)
const composeMeta = (
  existing: NodeMeta | undefined, fields: NodeFields, created: boolean,
  changed: boolean, verified: boolean, now: string,
): NodeMeta => ({
  title: fields.title, summary: fields.summary, tags: fields.tags,
  created: created ? now : existing?.created ?? existing?.updated ?? now,
  updated: created ? now : changed ? now : existing?.updated ?? now,
  verified: verified ? now : existing?.verified, related: fields.related ?? [],
})

const collectSearchEntries = (
  encyclopedia: Encyclopedia, root: string, scopeAllowed: (book: string, chapter?: string) => boolean,
) => {
  const entries: SearchEntry[] = []
  const add = (kind: Kind, book: string, path: string, meta: NodeMeta, chapter?: string, page?: string, node?: Page) =>
    entries.push({ kind, book, ...(chapter ? { chapter } : {}), ...(page ? { page } : {}), path, meta, ...(node ? { node } : {}) })
  for (const book of encyclopedia.books) {
    if (scopeAllowed(book.slug)) add("book", book.slug, pathLabel(root, book.indexFile), book.meta)
    for (const chapter of book.chapters) {
      if (scopeAllowed(book.slug, chapter.slug)) add("chapter", book.slug, pathLabel(root, chapter.indexFile), chapter.meta, chapter.slug)
      for (const page of chapter.pages) {
        if (scopeAllowed(book.slug, chapter.slug)) add("page", book.slug, pathLabel(root, page.file), page.meta, chapter.slug, page.slug, page)
      }
    }
  }
  return entries
}

const runSearch = async (root: string, encyclopediaDir: string, positionals: string[], flags: Flags) => {
  const encyclopedia = await loadEncyclopedia(root)
  const tagsFilter = normalizeTags(tagInputs(flags))
  const types = new Set<Kind>()
  for (const input of [...flagStrings(flags, "type"), ...flagStrings(flags, "kind")]) {
    for (const part of input.split(",")) {
      const value = part.trim().toLowerCase()
      if (!value) continue
      if (value !== "book" && value !== "chapter" && value !== "page") throw new Error(`invalid type "${part}": use book, chapter, or page`)
      types.add(value)
    }
  }
  const bookFilterInput = flagString(flags, "book"), chapterFilterInput = flagString(flags, "chapter")
  const bookFilter = bookFilterInput ? requireSlug(bookFilterInput, "book") : undefined
  const chapterFilter = chapterFilterInput ? requireSlug(chapterFilterInput, "chapter") : undefined
  if (chapterFilter && !bookFilter) throw new Error("--chapter requires --book")
  const fullText = flagBool(flags, "full-text"), queryInput = flagString(flags, "query") ?? positionals.join(" ")
  const terms = queryTerms(queryInput), limitRaw = flagString(flags, "limit")
  let limit: number | undefined
  if (limitRaw !== undefined) {
    const value = Number(limitRaw)
    if (!Number.isInteger(value) || value < 1) throw new Error("limit must be a positive integer")
    limit = Math.min(value, 100)
  }
  if (fullText && !terms.length) throw new Error("full-text search requires a query")
  const typeAllowed = (kind: Kind) => !types.size || types.has(kind)
  const scopeAllowed = (bookSlug: string, chapterSlug?: string) =>
    (!bookFilter || bookSlug === bookFilter) && (!chapterFilter || chapterSlug === chapterFilter)
  const tagAllowed = (tags: string[]) => tagsFilter.every((tag) => tags.includes(tag))
  const results: Array<Record<string, unknown>> = []
  let searchedPages = 0, truncated = false
  const entryResult = (entry: SearchEntry) => ({
    kind: entry.kind, book: entry.book,
    ...(entry.chapter ? { chapter: entry.chapter } : {}),
    ...(entry.page ? { page: entry.page } : {}),
    path: entry.path, ...publicMeta(entry.meta, entry.kind),
  })
  if (!fullText) {
    for (const entry of collectSearchEntries(encyclopedia, root, scopeAllowed)) {
      if (!typeAllowed(entry.kind) || !tagAllowed(entry.meta.tags)) continue
      if (terms.length) {
        const haystack = [
          entry.kind, entry.book, entry.chapter ?? "", entry.page ?? "", entry.meta.title,
          entry.meta.summary, entry.meta.tags.join(" "), entry.path,
        ].join(" ").toLowerCase()
        if (!terms.every((term) => haystack.includes(term))) continue
      }
      if (limit !== undefined && results.length >= limit) { truncated = true; break }
      results.push(entryResult(entry))
    }
  } else if (typeAllowed("page")) {
    for (const entry of collectSearchEntries(encyclopedia, root, scopeAllowed)) {
      const page = entry.node
      if (!page || !tagAllowed(page.meta.tags)) continue
      searchedPages++
      if (!matchesTerms(`${page.slug}\n${page.content}`, terms)) continue
      if (limit !== undefined && results.length >= limit) { truncated = true; break }
      results.push({ ...entryResult(entry), snippet: makeSnippet(page.content.trim() ? page.content : page.slug, terms) })
    }
  }
  printJson({
    ok: true, mode: fullText ? "full-text" : "metadata",
    note: fullText
      ? "Full-text search: searches page bodies and page filenames, not frontmatter metadata. --tag filters page tags."
      : "Metadata search: matches slug, title, summary, tags, and path across books, chapters, and pages; use --full-text for page bodies.",
    encyclopedia: encyclopediaDir, query: queryInput,
    filters: { tags: tagsFilter, types: [...types], book: bookFilter ?? null, chapter: chapterFilter ?? null },
    ...(fullText ? { searchedPages } : {}), results, truncated, issues: encyclopedia.issues,
  })
}

const runRead = async (root: string, encyclopediaDir: string, positionals: string[]) => {
  const { bookSlug, chapterSlug, pageSlug } = parseNodeArgs(positionals, "read")
  const encyclopedia = await loadEncyclopedia(root)
  const book = requireBook(encyclopedia, bookSlug)
  const backlinks = buildBacklinks(encyclopedia)
  if (!chapterSlug) {
    printJson({
      ok: true, kind: "book", encyclopedia: encyclopediaDir, book: book.slug,
      path: pathLabel(root, book.indexFile), ...publicMeta(book.meta, "book"), content: book.body,
      chapters: book.chapters.map((chapter) => ({
        chapter: chapter.slug, path: pathLabel(root, chapter.indexFile),
        ...publicMeta(chapter.meta, "chapter"), pageCount: chapter.pages.length,
      })),
      backlinks: publicBacklinks(root, backlinks.nodeBacklinks.get(book.indexFile)),
    })
    return
  }
  const chapter = requireChapter(book, chapterSlug)
  if (!pageSlug) {
    printJson({
      ok: true, kind: "chapter", encyclopedia: encyclopediaDir, book: book.slug, chapter: chapter.slug,
      path: pathLabel(root, chapter.indexFile), ...publicMeta(chapter.meta, "chapter"), content: chapter.body,
      pages: chapter.pages.map((page) => ({
        page: page.slug, path: pathLabel(root, page.file), ...publicMeta(page.meta, "page"),
        backlinks: publicBacklinks(root, backlinks.pageBacklinks.get(page.file)),
      })),
      backlinks: publicBacklinks(root, backlinks.nodeBacklinks.get(chapter.indexFile)),
    })
    return
  }
  const page = requirePage(chapter, pageSlug)
  printJson({
    ok: true, kind: "page", encyclopedia: encyclopediaDir, book: book.slug, chapter: chapter.slug,
    page: page.slug, path: pathLabel(root, page.file), ...publicMeta(page.meta, "page"),
    content: page.content, backlinks: publicBacklinks(root, backlinks.pageBacklinks.get(page.file)),
  })
}

const saveNodeMetadata = async (
  root: string, encyclopediaDir: string, kind: "book" | "chapter", bookSlug: string,
  chapterSlug: string | undefined, existing: Book | Chapter | undefined, encyclopedia: Encyclopedia, flags: Flags, now: string,
) => {
  const fields = resolveFields(existing?.meta, flags, kind)
  const action = existing?.indexExists ? "updated" : "created"
  const created = action === "created"
  const metaChanged = created || !existing || !sameCoreFields(existing.meta, fields)
  const meta = composeMeta(existing?.meta, fields, created, metaChanged, flagBool(flags, "verified"), now)
  const indexFile = kind === "book" ? join(encyclopediaDir, bookSlug, INDEX_FILE) : join(encyclopediaDir, bookSlug, chapterSlug, INDEX_FILE)
  await mkdir(dirname(indexFile), { recursive: true })
  await writeFile(indexFile, `${serializeMeta(meta, kind)}\n`, "utf8")
  if (kind === "chapter" && (created || metaChanged)) await touchAncestors(encyclopedia, bookSlug, undefined, now)
  const regenerated = await regenerateAll(root)
  const name = kind === "book" ? bookSlug : `${bookSlug}/${chapterSlug}`
  printJson({
    ok: true, action, message: created ? `Created new ${kind}: ${name}` : `Updated existing ${kind}: ${name}`,
    encyclopedia: encyclopediaDir, kind, book: bookSlug,
    ...(chapterSlug ? { chapter: chapterSlug } : {}), path: pathLabel(root, indexFile),
    ...publicMeta(meta, kind), changed: regenerated.changed,
  })
}
const requireExistingBook = (encyclopedia: Encyclopedia, slug: string) => {
  const book = findBook(encyclopedia, slug)
  if (!book || !book.indexExists) throw new Error(`no book "${slug}" found; create it with save-book first`)
  return book
}
const requireExistingChapter = (book: Book, slug: string) => {
  const chapter = findChapter(book, slug)
  if (!chapter || !chapter.indexExists) throw new Error(`no chapter "${book.slug}/${slug}" found; create it with save-chapter first`)
  return chapter
}
const runSaveBook = async (root: string, encyclopediaDir: string, positionals: string[], flags: Flags, now: string) => {
  const slug = requireSlug(positionals[0] ?? flagString(flags, "book") ?? "", "book")
  const encyclopedia = await loadEncyclopedia(root)
  await saveNodeMetadata(root, encyclopediaDir, "book", slug, undefined, findBook(encyclopedia, slug), encyclopedia, flags, now)
}
const runSaveChapter = async (root: string, encyclopediaDir: string, positionals: string[], flags: Flags, now: string) => {
  const bookSlug = requireSlug(positionals[0] ?? "", "book")
  const chapterSlug = requireSlug(positionals[1] ?? "", "chapter")
  if (chapterSlug === PAGES_DIR) throw new Error('chapter slug "pages" is reserved')
  const encyclopedia = await loadEncyclopedia(root)
  const book = requireExistingBook(encyclopedia, bookSlug)
  await saveNodeMetadata(root, encyclopediaDir, "chapter", bookSlug, chapterSlug, findChapter(book, chapterSlug), encyclopedia, flags, now)
}
const runSavePage = async (root: string, encyclopediaDir: string, positionals: string[], flags: Flags, now: string) => {
  const bookSlug = requireSlug(positionals[0] ?? "", "book")
  const chapterSlug = requireSlug(positionals[1] ?? "", "chapter")
  const pageSlug = requireSlug(positionals[2] ?? "", "page")
  const encyclopedia = await loadEncyclopedia(root)
  const chapter = requireExistingChapter(requireExistingBook(encyclopedia, bookSlug), chapterSlug)
  const existing = findPage(chapter, pageSlug)
  const fields = resolveFields(existing?.meta, flags, "page")
  const related = hasFlag(flags, "related")
    ? flagStrings(flags, "related").map((ref) => validateRelativeRef(ref, "related ref"))
    : existing?.meta.related ?? []
  const dedupedRelated = [...new Set(related)]
  const contentFlag = flagString(flags, "content"), contentFile = flagString(flags, "content-file")
  const useStdin = flagBool(flags, "stdin"), positionalContent = positionals.length > 3
  const sources = [contentFlag !== undefined, contentFile !== undefined, useStdin, positionalContent].filter(Boolean).length
  if (sources > 1) throw new Error("provide exactly one content source: --content, --content-file, --stdin, or positional content")
  let contentInput: string | undefined
  if (contentFlag !== undefined) contentInput = contentFlag
  else if (contentFile !== undefined) contentInput = await readFile(resolve(contentFile), "utf8")
  else if (useStdin) contentInput = await readStdin()
  else if (positionalContent) contentInput = positionals.slice(3).join(" ")
  if (contentInput !== undefined && !contentInput.trim()) throw new Error("page content cannot be empty")
  if (!existing && contentInput === undefined) throw new Error("content is required when creating a new page")
  const append = flagBool(flags, "append")
  let nextBody = existing?.content ?? ""
  if (contentInput !== undefined) {
    nextBody = append && existing
      ? `${[existing.content.trim(), contentInput.trim()].filter(Boolean).join("\n\n")}\n`
      : `${contentInput.replace(/^\n+/, "")}\n`
  }
  const action = existing ? "updated" : "created", created = !existing
  const metadataChanged = created || !existing || !sameCoreFields(existing.meta, fields) || !sameList(existing.meta.related, dedupedRelated)
  const contentProvided = contentInput !== undefined
  const meta = composeMeta(
    existing?.meta, { ...fields, related: dedupedRelated }, created,
    metadataChanged || contentProvided, flagBool(flags, "verified"), now,
  )
  const file = join(encyclopediaDir, bookSlug, chapterSlug, PAGES_DIR, `${pageSlug}.md`)
  await mkdir(dirname(file), { recursive: true }); await writeFile(file, serializePageFile(meta, nextBody), "utf8")
  if (created || metadataChanged || contentProvided) await touchAncestors(encyclopedia, bookSlug, chapterSlug, now)
  const regenerated = await regenerateAll(root)
  printJson({
    ok: true, action,
    message: created ? `Created new page: ${bookSlug}/${chapterSlug}/${pageSlug}` : `Updated existing page: ${bookSlug}/${chapterSlug}/${pageSlug}`,
    encyclopedia: encyclopediaDir, kind: "page", book: bookSlug, chapter: chapterSlug, page: pageSlug,
    path: pathLabel(root, file), ...publicMeta(meta, "page"),
    mode: contentProvided ? (append ? "append" : "replace") : "metadata", changed: regenerated.changed,
  })
}

const runVerify = async (root: string, encyclopediaDir: string, positionals: string[], now: string) => {
  const { bookSlug, chapterSlug, pageSlug } = parseNodeArgs(positionals, "verify")
  const encyclopedia = await loadEncyclopedia(root)
  const book = requireBook(encyclopedia, bookSlug)
  let kind: Kind, targetFile: string, meta: NodeMeta, pageContent = ""
  if (!chapterSlug) {
    kind = "book"
    if (!book.indexExists) throw new Error(`no book index found for "${bookSlug}"`)
    targetFile = book.indexFile; meta = { ...book.meta }
  } else {
    const chapter = requireChapter(book, chapterSlug)
    if (!pageSlug) {
      kind = "chapter"
      if (!chapter.indexExists) throw new Error(`no chapter index found for "${bookSlug}/${chapterSlug}"`)
      targetFile = chapter.indexFile; meta = { ...chapter.meta }
    } else {
      const page = requirePage(chapter, pageSlug)
      kind = "page"; targetFile = page.file; meta = { ...page.meta }; pageContent = page.content
    }
  }
  meta.created = meta.created ?? meta.updated ?? now; meta.updated = meta.updated ?? now; meta.verified = now
  if (kind === "page") await writeFile(targetFile, serializePageFile(meta, pageContent), "utf8")
  else {
    const split = splitFrontmatter(await readFile(targetFile, "utf8"))
    await writeFile(targetFile, serializeDocument(meta, kind, split.body), "utf8")
  }
  const regenerated = await regenerateAll(root)
  const targetName = kind === "book" ? bookSlug : kind === "chapter" ? `${bookSlug}/${chapterSlug}` : `${bookSlug}/${chapterSlug}/${pageSlug}`
  printJson({
    ok: true, action: "verified", message: `Marked ${kind} verified: ${targetName}`,
    encyclopedia: encyclopediaDir, kind, book: bookSlug,
    ...(chapterSlug ? { chapter: chapterSlug } : {}), ...(pageSlug ? { page: pageSlug } : {}),
    path: pathLabel(root, targetFile), ...publicMeta(meta, kind), changed: regenerated.changed,
  })
}

const runRemove = async (root: string, encyclopediaDir: string, positionals: string[], now: string, kind: Kind) => {
  const bookSlug = requireSlug(positionals[0] ?? "", "book")
  const chapterSlug = kind === "book" ? undefined : requireSlug(positionals[1] ?? "", "chapter")
  if (chapterSlug === PAGES_DIR) throw new Error('chapter slug "pages" is reserved')
  const pageSlug = kind === "page" ? requireSlug(positionals[2] ?? "", "page") : undefined
  const target = kind === "book" ? join(encyclopediaDir, bookSlug)
    : kind === "chapter" ? join(encyclopediaDir, bookSlug, chapterSlug)
      : join(encyclopediaDir, bookSlug, chapterSlug, PAGES_DIR, `${pageSlug}.md`)
  const removed = await pathExists(target)
  if (removed) {
    if (kind === "book") await rm(target, { recursive: true, force: true })
    else {
      const encyclopedia = await loadEncyclopedia(root)
      await rm(target, { recursive: kind === "chapter", force: true })
      await touchAncestors(encyclopedia, bookSlug, chapterSlug, now)
    }
    await regenerateAll(root)
  }
  printJson({
    ok: true, action: "removed", kind, book: bookSlug,
    ...(chapterSlug ? { chapter: chapterSlug } : {}), ...(pageSlug ? { page: pageSlug } : {}),
    encyclopedia: encyclopediaDir, removed,
  })
}

const main = async () => {
  const argv = process.argv.slice(2), command = argv[0]
  if (!command || command === "help" || command === "--help" || command === "-h") { process.stdout.write(`${usage}\n`); return }
  const { positionals, flags } = parseArgs(argv.slice(1))
  if (flagBool(flags, "help")) { process.stdout.write(`${usage}\n`); return }
  const root = await findProjectRoot(), encyclopediaDir = join(root, ".agents", ENCYCLOPEDIA_DIR), now = nowTimestamp()
  if (command === "search") return runSearch(root, encyclopediaDir, positionals, flags)
  if (command === "read") return runRead(root, encyclopediaDir, positionals)
  if (command === "save-book") return runSaveBook(root, encyclopediaDir, positionals, flags, now)
  if (command === "save-chapter") return runSaveChapter(root, encyclopediaDir, positionals, flags, now)
  if (command === "save-page") return runSavePage(root, encyclopediaDir, positionals, flags, now)
  if (command === "verify") return runVerify(root, encyclopediaDir, positionals, now)
  if (command === "remove-book") return runRemove(root, encyclopediaDir, positionals, now, "book")
  if (command === "remove-chapter") return runRemove(root, encyclopediaDir, positionals, now, "chapter")
  if (command === "remove-page") return runRemove(root, encyclopediaDir, positionals, now, "page")
  if (command === "rebuild" || command === "regenerate") {
    const result = await regenerateAll(root)
    printJson({ ok: result.skipped.length === 0, action: "rebuilt", encyclopedia: encyclopediaDir, files: result.files, changed: result.changed, errors: result.skipped })
    return
  }
  if (command === "check") {
    const { encyclopedia, issues } = await checkEncyclopedia(root)
    const chapters = encyclopedia.books.reduce((count, book) => count + book.chapters.length, 0)
    const pages = encyclopedia.books.reduce((sum, book) => sum + book.chapters.reduce((n, chapter) => n + chapter.pages.length, 0), 0)
    const ok = issues.length === 0
    printJson({ ok, encyclopedia: encyclopediaDir, summary: { books: encyclopedia.books.length, chapters, pages, issues: issues.length }, issues })
    if (!ok) process.exitCode = 1
    return
  }
  throw new Error(`unknown command "${command}". Run help for usage.`)
}

main().catch((error) => {
  process.stderr.write(`Error: ${errorText(error)}\n`)
  process.exitCode = 1
})
