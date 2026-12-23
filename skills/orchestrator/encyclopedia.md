# Using the project encyclopedia

The encyclopedia is the project's durable knowledge, kept in `.agents/encyclopedia/`. Books contain chapters, and chapters contain pages (`<book>/<chapter>/pages/<page>.md`).

Use the CLI at `scripts/encyclopedia.ts` beside this file. Run it with `node` or `bun` from inside the project you are working on. Run `help` for full syntax.

## Before you start

If the project has no `.agents/encyclopedia/` yet, skip this; create it only when you have a fact worth saving.

1. Run `search "<topic>"` to match titles, summaries, and tags. Add `--full-text` to search page bodies.
2. Run `read <book> [chapter] [page]` on likely matches.
3. Check a fact before relying on it: if its recorded version still matches, use it; if not, run its quick check first.
4. If a fact is wrong, correct or delete that page right then. Never add a second page.

## When to save

- Save what a later agent would need and could not quickly get from the code or README: constraints, surprising behavior, and how to verify.
- Do not save what costs as much to confirm as to find again. Decisions are the exception: save them with the date, reason, and limits.
- If you learned nothing like that, save nothing and say so in your report.
- Correct any page your work made wrong.

## How to save

- Search first, then update the existing page. Create a page, chapter, or book only for a distinct topic, not for each task.
- Use `save-page`, `save-chapter`, or `save-book`. Omit tags to keep them; supplied tags replace the old ones.
- Run `verify` only on content you have just checked against the code.
- Merge duplicate pages into one and remove the rest with `remove-page`.
- If you edit a file directly, keep `created`, set `updated` to the current UTC time in ISO 8601, then run `rebuild`.
- Finish every change with `check`, and fix the issues you caused.

Never hand-edit `table_of_contents.md` or the body of `index.md`. The CLI generates both. Book and chapter metadata lives in the `index.md` frontmatter, which you may edit.

## What to write

- Give each page one topic, with a specific title and a one-line summary.
- Each fact records: the fact; when it was checked and against which version; what would make it change; and a quick check (a command or a specific look) that confirms it. Use `--verified` for the check time and the page body for the rest.
- Choose tags that separate a page from its neighbors. Skip tags that would fit most pages.
- Link claims about code to the source lines with a relative path, for example `[src/index.ts:5-37](../../../../../src/index.ts#L5-L37)`.
- Say so when a claim is about behavior outside the repo.
- Link related pages with relative links instead of copying their content.
- In verification pages, record the commands and manual steps to run, not the results of a past run.
- Leave out anything specific to a person: user preferences, secrets, and local git or workspace quirks. Paths are fine when the fact is about the machine; write them with `~` where possible.
