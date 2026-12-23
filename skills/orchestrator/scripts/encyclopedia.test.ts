#!/usr/bin/env node
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const cliPath = fileURLToPath(new URL("./encyclopedia.ts", import.meta.url))
const runtime = process.execPath
const tempBase = await mkdtemp(join(tmpdir(), "encyclopedia-test-"))
const project = join(tempBase, "project")
const fixtureDir = join(tempBase, "fixtures")
await mkdir(join(project, ".git"), { recursive: true })
await mkdir(fixtureDir, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const encDir = join(project, ".agents", "encyclopedia")

const runRaw = (args, options = {}) => {
  const result = spawnSync(runtime, [cliPath, ...args], {
    cwd: options.cwd ?? project,
    encoding: "utf8",
    input: options.input,
    env: { ...process.env },
  })
  if (result.error) throw result.error
  return result
}

const runJson = (args, options = {}) => {
  const result = runRaw(args, options)
  assert.equal(result.status, 0, `command failed: ${args.join(" ")}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`)
  return JSON.parse(result.stdout)
}

const runError = (args, options = {}) => {
  const result = runRaw(args, options)
  assert.notEqual(result.status, 0, `command unexpectedly succeeded: ${args.join(" ")}`)
  assert.ok(result.stderr.includes("Error:"), `missing error prefix: ${result.stderr}`)
  return result
}

const exists = async (path) => {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

const readJsonFile = async (path) => readFile(path, "utf8")

const tests = []
const test = (name, fn) => tests.push({ name, fn })
let context = {}

test("help documents encyclopedia commands and lowercase layout", async () => {
  const result = runRaw(["help"])
  assert.equal(result.status, 0)
  const text = result.stdout
  for (const token of [
    ".agents/encyclopedia/",
    "table_of_contents.md",
    "index.md",
    "search",
    "read",
    "save-book",
    "save-chapter",
    "save-page",
    "verify",
    "remove-book",
    "remove-chapter",
    "remove-page",
    "rebuild",
    "regenerate",
    "check",
  ]) {
    assert.ok(text.includes(token), `help missing ${token}`)
  }
  assert.ok(!text.includes([".agents", ["TABLE", "OF", "CONTENTS.md"].join("_")].join("/")))
  assert.ok(!text.includes([".agents", "catalog"].join("/")))
})

test("save-book, save-chapter, save-page create structure and metadata", async () => {
  const book = runJson([
    "save-book",
    "alpha",
    "--title",
    "Alpha Book",
    "--summary",
    "First book summary",
    "--tag",
    "Zeta",
    "--tags",
    "alpha,zeta",
  ])
  assert.equal(book.action, "created")
  assert.equal(book.message, "Created new book: alpha")
  assert.deepEqual(book.tags, ["alpha", "zeta"])
  assert.match(book.created, iso)
  assert.equal(book.created, book.updated)
  assert.equal(book.verified, undefined)
  assert.ok(await exists(join(encDir, "index.md")))
  assert.ok(await exists(join(encDir, "table_of_contents.md")))
  assert.ok(await exists(join(encDir, "alpha", "index.md")))
  assert.ok(await exists(join(encDir, "alpha", "table_of_contents.md")))
  assert.ok(!(await exists(join(project, ".agents", "index.md"))))
  assert.ok(!(await exists(join(project, ".agents", "table_of_contents.md"))))
  const rootToc = await readJsonFile(join(encDir, "table_of_contents.md"))
  assert.ok(rootToc.includes("[Alpha Book](alpha/index.md) — First book summary"))
  const bookFile = await readJsonFile(join(encDir, "alpha", "index.md"))
  assert.ok(bookFile.startsWith('---\ntitle: "Alpha Book"'))
  context.bookCreated = book.created
  context.bookUpdated = book.updated

  await sleep(20)
  const chapter = runJson([
    "save-chapter",
    "alpha",
    "basics",
    "--title",
    "Basics",
    "--summary",
    "Basic chapter summary",
    "--tags",
    "zeta,basics",
  ])
  assert.equal(chapter.action, "created")
  assert.deepEqual(chapter.tags, ["basics", "zeta"])
  assert.match(chapter.created, iso)
  assert.equal(chapter.created, chapter.updated)
  assert.ok(await exists(join(encDir, "alpha", "basics", "index.md")))
  assert.ok(await exists(join(encDir, "alpha", "basics", "table_of_contents.md")))
  const bookAfterChapter = runJson(["read", "alpha"])
  assert.equal(bookAfterChapter.created, context.bookCreated)
  assert.ok(bookAfterChapter.updated > context.bookUpdated)
  context.bookUpdated = bookAfterChapter.updated
  context.chapterCreated = chapter.created
  context.chapterUpdated = chapter.updated

  await sleep(20)
  const first = runJson([
    "save-page",
    "alpha",
    "basics",
    "first",
    "--title",
    "First Page",
    "--summary",
    "First page summary",
    "--tags",
    "page-tag,alpha",
    "--content",
    "First body with [second page](second.md) inline link.",
    "--related",
    "second.md",
  ])
  assert.equal(first.action, "created")
  assert.deepEqual(first.tags, ["alpha", "page-tag"])
  assert.deepEqual(first.related, ["second.md"])
  assert.match(first.created, iso)
  assert.equal(first.mode, "replace")
  assert.ok(await exists(join(encDir, "alpha", "basics", "pages", "first.md")))
  context.first = first

  const fixtureFile = join(fixtureDir, "second.md")
  await writeFile(fixtureFile, "Second body with [first](first.md) back link.\n", "utf8")
  await sleep(20)
  const second = runJson([
    "save-page",
    "alpha",
    "basics",
    "second",
    "--title",
    "Second Page",
    "--summary",
    "Second page summary",
    "--tags",
    "page-tag,beta",
    "--content-file",
    fixtureFile,
  ])
  assert.equal(second.action, "created")
  assert.deepEqual(second.tags, ["beta", "page-tag"])
  context.second = second

  await sleep(20)
  const third = runJson(
    [
      "save-page",
      "alpha",
      "basics",
      "third",
      "--title",
      "Third Page",
      "--summary",
      "Third page summary",
      "--tags",
      "temp",
      "--stdin",
    ],
    { input: "Third body UniqueBodyOnlyPhrase with [first page](first.md).\n" },
  )
  assert.equal(third.action, "created")
  context.third = third

  const fourth = runJson([
    "save-page",
    "alpha",
    "basics",
    "fourth",
    "--title",
    "Fourth Page",
    "--summary",
    "Fourth page summary",
    "--tags",
    "temp",
    "Fourth body positional.",
  ])
  assert.equal(fourth.action, "created")
  context.fourth = fourth

  const chapterAfterPages = runJson(["read", "alpha", "basics"])
  assert.ok(chapterAfterPages.updated > context.chapterUpdated)
  const bookAfterPages = runJson(["read", "alpha"])
  assert.ok(bookAfterPages.updated > context.bookUpdated)
  const chapterIndex = await readJsonFile(join(encDir, "alpha", "basics", "index.md"))
  assert.ok(chapterIndex.startsWith('---\ntitle: "Basics"'))
  assert.ok(chapterIndex.includes("# Index\n\n## Tags\n\n### `basics`"))
  assert.ok(chapterIndex.includes("## Classifications"))
  assert.ok(chapterIndex.includes("- [First Page](pages/first.md)"))
  assert.ok(chapterIndex.includes("### `page-tag`"))
  assert.ok(!chapterIndex.includes("Created:"))
  assert.ok(!chapterIndex.includes("Verified:"))
  assert.ok(!chapterIndex.includes("Backlinks:"))
  assert.ok(!chapterIndex.includes("First page summary"))
  const bookIndex = await readJsonFile(join(encDir, "alpha", "index.md"))
  assert.ok(bookIndex.includes("- [Basics](basics/index.md)"))
  assert.ok(!bookIndex.includes("pages/first.md"))
  assert.ok(!bookIndex.includes("Created:"))
  assert.ok(!bookIndex.includes("First page summary"))
  const rootIndex = await readJsonFile(join(encDir, "index.md"))
  assert.ok(rootIndex.startsWith("# Index\n"))
  assert.ok(rootIndex.includes("### `alpha`"))
  assert.ok(rootIndex.includes("- [Alpha Book](alpha/index.md)"))
  assert.ok(!rootIndex.includes("pages/first.md"))
  assert.ok(!rootIndex.includes("[Basics](alpha/basics/index.md)"))
  assert.ok(!rootIndex.includes("Created:"))
  assert.ok(!rootIndex.includes("](/)") && !rootIndex.includes("](.agents/"))
})

test("backlinks are generated from markdown links and related refs", async () => {
  const chapter = runJson(["read", "alpha", "basics"])
  const second = chapter.pages.find((page) => page.page === "second")
  assert.ok(second)
  const backlinkPages = second.backlinks.map((item) => item.page).sort()
  assert.deepEqual(backlinkPages, ["first"])
  assert.deepEqual(second.backlinks[0].reasons, ["link", "related"])
  const first = chapter.pages.find((page) => page.page === "first")
  assert.ok(first)
  assert.ok(first.backlinks.some((item) => item.page === "second"))
  assert.ok(first.backlinks.some((item) => item.page === "third"))
  const chapterIndex = await readJsonFile(join(encDir, "alpha", "basics", "index.md"))
  assert.ok(chapterIndex.includes("- [Second Page](pages/second.md)"))
  assert.ok(!chapterIndex.includes("(link, related)"))
  assert.ok(!chapterIndex.includes("Backlinks:"))
})

test("read returns metadata, strips frontmatter, and reports missing nodes", async () => {
  const page = runJson(["read", "alpha", "basics", "first"])
  assert.equal(page.kind, "page")
  assert.equal(page.book, "alpha")
  assert.equal(page.chapter, "basics")
  assert.equal(page.page, "first")
  assert.equal(page.title, "First Page")
  assert.equal(page.summary, "First page summary")
  assert.match(page.content, /First body with \[second page\]\(second\.md\) inline link\./)
  assert.ok(!page.content.startsWith("---"))
  assert.deepEqual(page.tags, ["alpha", "page-tag"])
  assert.deepEqual(page.related, ["second.md"])
  assert.ok(page.backlinks.length >= 2)

  const book = runJson(["read", "alpha"])
  assert.equal(book.kind, "book")
  assert.equal(book.chapters.length, 1)
  assert.equal(book.chapters[0].chapter, "basics")
  assert.ok(book.content.includes("# Index"))
  assert.ok(!book.content.startsWith("---"))

  const chapter = runJson(["read", "alpha", "basics"])
  assert.equal(chapter.kind, "chapter")
  assert.equal(chapter.pages.length, 4)
  assert.ok(chapter.content.includes("## Classifications"))
  assert.ok(!chapter.content.startsWith("---"))

  runError(["read", "missing-book"])
  runError(["read", "alpha", "missing-chapter"])
  runError(["read", "alpha", "basics", "missing-page"])
})

test("updates preserve created, bump updated, preserve omitted tags, and support append", async () => {
  const before = runJson(["read", "alpha", "basics", "first"])
  await sleep(20)
  const updated = runJson([
    "save-page",
    "alpha",
    "basics",
    "first",
    "--title",
    "First Page Updated",
    "--summary",
    "Updated summary",
    "--tags",
    "tag-new",
    "--content",
    "Updated body with [second](second.md) and [third](third.md).",
    "--related",
    "second.md",
    "--related",
    "third.md",
  ])
  assert.equal(updated.action, "updated")
  assert.equal(updated.message, "Updated existing page: alpha/basics/first")
  assert.equal(updated.created, before.created)
  assert.ok(updated.updated > before.updated)
  assert.deepEqual(updated.tags, ["tag-new"])
  assert.deepEqual(updated.related, ["second.md", "third.md"])
  const afterUpdate = runJson(["read", "alpha", "basics", "first"])
  assert.equal(afterUpdate.created, before.created)
  assert.ok(afterUpdate.updated > before.updated)
  assert.ok(afterUpdate.content.includes("Updated body"))

  await sleep(20)
  const metadataOnly = runJson([
    "save-page",
    "alpha",
    "basics",
    "second",
    "--title",
    "Second Page Renamed",
  ])
  assert.equal(metadataOnly.mode, "metadata")
  assert.equal(metadataOnly.action, "updated")
  assert.deepEqual(metadataOnly.tags, ["beta", "page-tag"])
  assert.equal(metadataOnly.created, context.second.created)
  assert.ok(metadataOnly.updated > context.second.updated)
  const secondAfter = runJson(["read", "alpha", "basics", "second"])
  assert.equal(secondAfter.title, "Second Page Renamed")
  assert.equal(secondAfter.summary, "Second page summary")
  assert.ok(secondAfter.content.includes("Second body"))

  const secondBeforeAppend = runJson(["read", "alpha", "basics", "second"])
  await sleep(20)
  const appended = runJson([
    "save-page",
    "alpha",
    "basics",
    "second",
    "--content",
    "Appended section.",
    "--append",
  ])
  assert.equal(appended.mode, "append")
  assert.equal(appended.created, secondBeforeAppend.created)
  assert.ok(appended.updated > secondBeforeAppend.updated)
  const secondAfterAppend = runJson(["read", "alpha", "basics", "second"])
  assert.ok(secondAfterAppend.content.includes("Second body"))
  assert.ok(secondAfterAppend.content.includes("Appended section."))

  const bookBeforeNoop = runJson(["read", "alpha"])
  await sleep(20)
  const bookNoop = runJson([
    "save-book",
    "alpha",
    "--title",
    "Alpha Book",
    "--summary",
    "First book summary",
  ])
  assert.equal(bookNoop.action, "updated")
  assert.equal(bookNoop.created, bookBeforeNoop.created)
  assert.equal(bookNoop.updated, bookBeforeNoop.updated)
  assert.deepEqual(bookNoop.tags, bookBeforeNoop.tags)
})

test("verify stamps verified without bumping updated and supports all node kinds", async () => {
  const before = runJson(["read", "alpha", "basics", "first"])
  await sleep(20)
  const verified = runJson(["verify", "alpha", "basics", "first"])
  assert.equal(verified.action, "verified")
  assert.equal(verified.created, before.created)
  assert.equal(verified.updated, before.updated)
  assert.match(verified.verified, iso)
  assert.ok(verified.verified >= before.updated)
  const after = runJson(["read", "alpha", "basics", "first"])
  assert.equal(after.updated, before.updated)
  assert.equal(after.verified, verified.verified)

  const chapterBefore = runJson(["read", "alpha", "basics"])
  await sleep(20)
  const chapterVerify = runJson(["verify", "alpha", "basics"])
  assert.equal(chapterVerify.kind, "chapter")
  assert.equal(chapterVerify.updated, chapterBefore.updated)
  assert.match(chapterVerify.verified, iso)

  const bookBefore = runJson(["read", "alpha"])
  await sleep(20)
  const bookVerify = runJson(["verify", "alpha"])
  assert.equal(bookVerify.kind, "book")
  assert.equal(bookVerify.updated, bookBefore.updated)
  assert.match(bookVerify.verified, iso)
  const chapterIndex = await readJsonFile(join(encDir, "alpha", "basics", "index.md"))
  const chapterBody = chapterIndex.slice(chapterIndex.indexOf("\n---\n", 3) + 5).replace(/^\n/, "")
  assert.ok(chapterBody.startsWith("# Index"))
  assert.ok(!chapterBody.includes("Verified"))
})

test("search filters metadata by tags/type/scope and full-text searches page bodies", async () => {
  const byTag = runJson(["search", "--tag", "beta"])
  assert.equal(byTag.mode, "metadata")
  assert.deepEqual(byTag.results.map((item) => `${item.kind}:${item.page}`), ["page:second"])

  const books = runJson(["search", "--type", "book"])
  assert.deepEqual(books.results.map((item) => item.kind), ["book"])
  assert.equal(books.results[0].title, "Alpha Book")
  const chapters = runJson(["search", "--type", "chapter"])
  assert.deepEqual(chapters.results.map((item) => item.chapter), ["basics"])
  const pagesWithTag = runJson(["search", "--type", "page", "--tag", "tag-new"])
  assert.deepEqual(pagesWithTag.results.map((item) => item.page), ["first"])

  const scoped = runJson(["search", "--book", "alpha", "--chapter", "basics", "--query", "Renamed"])
  assert.ok(scoped.results.every((item) => item.kind === "page"))
  assert.deepEqual(scoped.results.map((item) => item.page), ["second"])

  const metadataNoBody = runJson(["search", "UniqueBodyOnlyPhrase"])
  assert.equal(metadataNoBody.results.length, 0)
  const fullText = runJson(["search", "UniqueBodyOnlyPhrase", "--full-text"])
  assert.equal(fullText.mode, "full-text")
  assert.equal(fullText.results.length, 1)
  assert.equal(fullText.results[0].page, "third")
  assert.ok(fullText.results[0].snippet.includes("UniqueBodyOnlyPhrase"))
  assert.ok(fullText.searchedPages >= 4)

  const fullTextTag = runJson(["search", "body", "--full-text", "--tag", "temp"])
  assert.ok(fullTextTag.results.length >= 1)
  assert.ok(fullTextTag.results.every((item) => item.tags.includes("temp")))

  const limited = runJson(["search", "body", "--full-text", "--limit", "1"])
  assert.equal(limited.results.length, 1)
  assert.equal(limited.truncated, true)
  runError(["search", "--full-text"])
  runError(["search", "--chapter", "basics"])
  runError(["search", "--type", "unknown"])
})

test("check detects stale generated navigation and rebuild preserves index frontmatter", async () => {
  const tocPath = join(encDir, "table_of_contents.md")
  const originalToc = await readJsonFile(tocPath)
  await writeFile(tocPath, `${originalToc}stale\n`, "utf8")
  const stale = runRaw(["check"])
  assert.equal(stale.status, 1)
  const staleJson = JSON.parse(stale.stdout)
  assert.equal(staleJson.ok, false)
  assert.ok(
    staleJson.issues.some(
      (issue) => issue.category === "stale-generated" && issue.path.endsWith("table_of_contents.md"),
    ),
  )
  await writeFile(tocPath, originalToc, "utf8")

  const bookIndexPath = join(encDir, "alpha", "index.md")
  const bookIndexText = await readJsonFile(bookIndexPath)
  const edited = bookIndexText.replace(
    'summary: "First book summary"',
    'summary: "Edited book summary"',
  )
  const lines = edited.split("\n")
  const closing = lines.findIndex((line, index) => index > 0 && line === "---")
  lines.splice(closing, 0, 'custom: "preserved"')
  await writeFile(bookIndexPath, lines.join("\n"), "utf8")

  const rebuilt = runJson(["rebuild"])
  assert.equal(rebuilt.ok, true)
  const rebuiltText = await readJsonFile(bookIndexPath)
  const rebuiltBody = rebuiltText.slice(rebuiltText.indexOf("\n---\n", 3) + 5).replace(/^\n/, "")
  assert.ok(rebuiltText.startsWith("---"))
  assert.ok(rebuiltText.includes('custom: "preserved"'))
  assert.ok(rebuiltText.includes('summary: "Edited book summary"'))
  assert.ok(rebuiltBody.startsWith("# Index"))
  assert.ok(!rebuiltBody.includes("Edited book summary"))
  const rereadBook = runJson(["read", "alpha"])
  assert.equal(rereadBook.summary, "Edited book summary")
  const aliasRebuild = runJson(["regenerate"])
  assert.equal(aliasRebuild.ok, true)
  const okCheck = runJson(["check"])
  assert.equal(okCheck.ok, true)
  assert.equal(okCheck.summary.issues, 0)
  assert.equal(okCheck.summary.books, 1)
  assert.equal(okCheck.summary.chapters, 1)
  assert.equal(okCheck.summary.pages, 4)

  const chapterToc = join(encDir, "alpha", "basics", "table_of_contents.md")
  await rm(chapterToc)
  const missing = runRaw(["check"])
  assert.equal(missing.status, 1)
  const missingJson = JSON.parse(missing.stdout)
  assert.ok(
    missingJson.issues.some(
      (issue) => issue.category === "missing-generated" && issue.path.endsWith("table_of_contents.md"),
    ),
  )
  runJson(["rebuild"])
  assert.ok(await exists(chapterToc))
  runJson(["check"])
})

test("check detects missing metadata, broken links, orphan files, and empty nodes", async () => {
  const noMetaPath = join(encDir, "alpha", "basics", "pages", "no-meta.md")
  await writeFile(noMetaPath, "Plain markdown without metadata.\n", "utf8")
  const missingMeta = runRaw(["check"])
  assert.equal(missingMeta.status, 1)
  const missingMetaJson = JSON.parse(missingMeta.stdout)
  assert.ok(
    missingMetaJson.issues.some(
      (issue) => issue.category === "missing-metadata" && issue.path.endsWith("no-meta.md"),
    ),
  )
  await rm(noMetaPath)

  runJson([
    "save-page",
    "alpha",
    "basics",
    "broken-page",
    "--title",
    "Broken Page",
    "--summary",
    "Temporary page with bad links",
    "--tags",
    "temp",
    "--content",
    "Broken [link](nope.md) and [absolute](/etc/passwd).",
    "--related",
    "gone.md",
  ])
  await sleep(20)
  const brokenCheck = runRaw(["check"])
  assert.equal(brokenCheck.status, 1)
  const brokenJson = JSON.parse(brokenCheck.stdout)
  const brokenIssues = brokenJson.issues.filter(
    (issue) => issue.category === "broken-link" && issue.path.endsWith("broken-page.md"),
  )
  assert.ok(brokenIssues.length >= 3)

  const chapterBeforeRemove = runJson(["read", "alpha", "basics"])
  await sleep(20)
  const removedPage = runJson(["remove-page", "alpha", "basics", "broken-page"])
  assert.equal(removedPage.removed, true)
  assert.ok(!(await exists(join(encDir, "alpha", "basics", "pages", "broken-page.md"))))
  const chapterAfterRemove = runJson(["read", "alpha", "basics"])
  assert.ok(chapterAfterRemove.updated > chapterBeforeRemove.updated)
  const chapterToc = await readJsonFile(join(encDir, "alpha", "basics", "table_of_contents.md"))
  assert.ok(!chapterToc.includes("Broken Page"))
  const absentRemove = runJson(["remove-page", "alpha", "basics", "broken-page"])
  assert.equal(absentRemove.removed, false)
  runJson(["check"])

  const strayPath = join(encDir, "alpha", "stray.txt")
  await writeFile(strayPath, "stray\n", "utf8")
  await sleep(20)
  const emptyChapter = runJson([
    "save-chapter",
    "alpha",
    "empty-chapter",
    "--title",
    "Empty Chapter",
    "--summary",
    "Temporary empty chapter",
    "--tags",
    "temp",
  ])
  assert.equal(emptyChapter.action, "created")
  const structural = runRaw(["check"])
  assert.equal(structural.status, 1)
  const structuralJson = JSON.parse(structural.stdout)
  assert.ok(
    structuralJson.issues.some(
      (issue) => issue.category === "orphan" && issue.path.endsWith("stray.txt"),
    ),
  )
  assert.ok(
    structuralJson.issues.some(
      (issue) => issue.category === "empty-node" && issue.path.endsWith("empty-chapter"),
    ),
  )
  await rm(strayPath)
  const bookBeforeRemoveChapter = runJson(["read", "alpha"])
  await sleep(20)
  const removedChapter = runJson(["remove-chapter", "alpha", "empty-chapter"])
  assert.equal(removedChapter.removed, true)
  assert.ok(!(await exists(join(encDir, "alpha", "empty-chapter"))))
  const bookAfterRemoveChapter = runJson(["read", "alpha"])
  assert.ok(bookAfterRemoveChapter.updated > bookBeforeRemoveChapter.updated)
  const bookToc = await readJsonFile(join(encDir, "alpha", "table_of_contents.md"))
  assert.ok(!bookToc.includes("Empty Chapter"))

  runJson(["save-book", "temp-book", "--title", "Temp Book", "--summary", "Temporary book", "--tags", "temp"])
  runJson(["save-chapter", "temp-book", "temp-chapter", "--title", "Temp Chapter", "--summary", "Temporary chapter", "--tags", "temp"])
  runJson([
    "save-page",
    "temp-book",
    "temp-chapter",
    "temp-page",
    "--title",
    "Temp Page",
    "--summary",
    "Temporary page",
    "--tags",
    "temp",
    "--content",
    "Temporary content.",
  ])
  const rootTocWithTemp = await readJsonFile(join(encDir, "table_of_contents.md"))
  assert.ok(rootTocWithTemp.includes("Temp Book"))
  const removedBook = runJson(["remove-book", "temp-book"])
  assert.equal(removedBook.removed, true)
  assert.ok(!(await exists(join(encDir, "temp-book"))))
  const rootTocAfterBook = await readJsonFile(join(encDir, "table_of_contents.md"))
  assert.ok(!rootTocAfterBook.includes("Temp Book"))
  const finalCheck = runJson(["check"])
  assert.equal(finalCheck.ok, true)
  assert.equal(finalCheck.summary.issues, 0)
})

test("index.md lists tags and classifications with clickable page and line links", async () => {
  runJson([
    "save-book",
    "idx",
    "--title",
    "Index Book",
    "--summary",
    "Index book brief",
    "--tags",
    "book-tag",
  ])
  runJson([
    "save-chapter",
    "idx",
    "topics",
    "--title",
    "Index Chapter",
    "--summary",
    "Index chapter brief",
    "--tags",
    "chapter-tag,shared-tag",
  ])
  const alphaContent = [
    "Intro line without a match.",
    "Use commit-composer to wire the tool.",
    "Also Commit Composer appears humanized.",
    "This mentions Shared Tag in prose.",
    "Trailing line.",
  ].join("\n")
  runJson([
    "save-page",
    "idx",
    "topics",
    "alpha-page",
    "--title",
    "Alpha Page",
    "--summary",
    "Alpha brief",
    "--tags",
    "shared-tag,commit-composer,front-only",
    "--content",
    alphaContent,
  ])
  runJson([
    "save-page",
    "idx",
    "topics",
    "beta-page",
    "--title",
    "Beta Page",
    "--summary",
    "Beta brief",
    "--tags",
    "other-tag",
    "--content",
    "No shared phrase here.\nMentions shared-tag inline.",
  ])

  const splitIndexBody = (text) =>
    text.slice(text.indexOf("\n---\n", 3) + 5).replace(/^\n/, "")

  const chapterIndex = await readJsonFile(join(encDir, "idx", "topics", "index.md"))
  assert.ok(chapterIndex.startsWith('---\ntitle: "Index Chapter"'))
  const chapterBody = splitIndexBody(chapterIndex)
  assert.ok(chapterBody.startsWith("# Index\n\n## Tags\n\n"))
  assert.ok(chapterBody.includes("### `chapter-tag`\n_No matching pages._"))
  const tagsSection = chapterBody.slice(
    chapterBody.indexOf("## Tags"),
    chapterBody.indexOf("## Classifications"),
  )
  const sharedTagBlock = tagsSection.slice(tagsSection.indexOf("### `shared-tag`"))
  assert.ok(
    sharedTagBlock.includes(
      "- [Alpha Page](pages/alpha-page.md)\n  - [L12](pages/alpha-page.md#L12): This mentions Shared Tag in prose.",
    ),
  )
  assert.ok(
    sharedTagBlock.includes(
      "- [Beta Page](pages/beta-page.md)\n  - [L10](pages/beta-page.md#L10): Mentions shared-tag inline.",
    ),
  )
  assert.ok(!tagsSection.includes("### `commit-composer`"))

  const classifications = chapterBody.slice(chapterBody.indexOf("## Classifications"))
  assert.ok(!classifications.includes("### `chapter-tag`"))
  assert.ok(!classifications.includes("### `shared-tag`"))
  const commitBlock = classifications.slice(
    classifications.indexOf("### `commit-composer`"),
    classifications.indexOf("### `front-only`"),
  )
  assert.ok(
    commitBlock.includes(
      "- [Alpha Page](pages/alpha-page.md)\n" +
        "  - [L10](pages/alpha-page.md#L10): Use commit-composer to wire the tool.\n" +
        "  - [L11](pages/alpha-page.md#L11): Also Commit Composer appears humanized.",
    ),
  )
  const frontOnlyBlock = classifications.slice(
    classifications.indexOf("### `front-only`"),
    classifications.indexOf("### `other-tag`"),
  )
  assert.ok(frontOnlyBlock.includes("- [Alpha Page](pages/alpha-page.md)"))
  assert.ok(!frontOnlyBlock.includes("  - [L"))
  const otherTagBlock = classifications.slice(
    classifications.indexOf("### `other-tag`"),
    classifications.indexOf("### `shared-tag`"),
  )
  assert.ok(otherTagBlock.includes("- [Beta Page](pages/beta-page.md)"))
  assert.ok(!otherTagBlock.includes("  - [L"))

  assert.ok(!chapterBody.includes("Index chapter brief"))
  assert.ok(!chapterBody.includes("Alpha brief"))
  assert.ok(!chapterBody.includes("Created:"))
  assert.ok(!chapterBody.includes("Verified:"))
  assert.ok(!chapterBody.includes("Backlinks:"))
  assert.ok(!chapterBody.includes("Related:"))
  assert.ok(!chapterBody.includes("Chapter:"))
  assert.ok(!chapterBody.includes("Page:"))

  const bookIndex = await readJsonFile(join(encDir, "idx", "index.md"))
  assert.ok(bookIndex.startsWith('---\ntitle: "Index Book"'))
  const bookBody = splitIndexBody(bookIndex)
  assert.ok(bookBody.includes("### `book-tag`\n_No matching chapters._"))
  const bookClassifications = bookBody.slice(bookBody.indexOf("## Classifications"))
  for (const tag of ["chapter-tag", "shared-tag", "commit-composer", "front-only", "other-tag"]) {
    const start = bookClassifications.indexOf("### `" + tag + "`")
    assert.ok(start >= 0, tag)
    const next = bookClassifications.indexOf("\n### `", start + 1)
    const block = bookClassifications.slice(start, next === -1 ? undefined : next)
    assert.ok(block.includes("- [Index Chapter](topics/index.md)"), tag)
    assert.ok(!block.includes("pages/"), tag)
    assert.ok(!block.includes("  - [L"), tag)
  }
  assert.ok(!bookBody.includes("Index book brief"))
  assert.ok(!bookBody.includes("Alpha brief"))

  const rootIndex = await readJsonFile(join(encDir, "index.md"))
  assert.ok(rootIndex.startsWith("# Index\n"))
  assert.ok(rootIndex.includes("## Tags"))
  assert.ok(rootIndex.includes("### `book-tag`"))
  assert.ok(rootIndex.includes("- [Index Book](idx/index.md)"))
  const rootClassifications = rootIndex.slice(rootIndex.indexOf("## Classifications"))
  for (const tag of ["chapter-tag", "shared-tag", "commit-composer", "front-only", "other-tag"]) {
    const start = rootClassifications.indexOf("### `" + tag + "`")
    assert.ok(start >= 0, tag)
    const next = rootClassifications.indexOf("\n### `", start + 1)
    const block = rootClassifications.slice(start, next === -1 ? undefined : next)
    assert.ok(block.includes("- [Index Book](idx/index.md)"), tag)
    assert.ok(!block.includes("idx/topics/"), tag)
    assert.ok(!block.includes("  - [L"), tag)
  }
  assert.ok(!rootIndex.includes("pages/"))
  assert.ok(!rootIndex.includes("Index book brief"))
  assert.ok(!rootIndex.includes("Alpha brief"))

  runJson([
    "save-chapter",
    "idx",
    "empty-tags",
    "--title",
    "Empty Tags",
    "--summary",
    "Temporary untagged chapter",
  ])
  const emptyIndex = await readJsonFile(join(encDir, "idx", "empty-tags", "index.md"))
  assert.ok(emptyIndex.includes("## Tags\n\n_None._\n\n## Classifications\n\n_None._"))
  runJson(["remove-chapter", "idx", "empty-tags"])
  runJson(["remove-book", "idx"])
  const ok = runJson(["check"])
  assert.equal(ok.ok, true)
  assert.equal(ok.summary.issues, 0)
})
let failed = false
for (const item of tests) {
  try {
    await item.fn()
    process.stdout.write(`ok - ${item.name}\n`)
  } catch (error) {
    failed = true
    process.stderr.write(`not ok - ${item.name}\n${error instanceof Error ? error.stack : String(error)}\n`)
  }
}

await rm(tempBase, { recursive: true, force: true })
if (failed) process.exit(1)
process.stdout.write(`${tests.length} tests passed (${runtime})\n`)
