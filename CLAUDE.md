# Nodaro: where things are

Read by AI coding sessions as they start, so keep it short: a map, not a manual.
Look here first, then search. `docs/ARCHITECTURE.md` explains the design (data model, sync,
encryption) and `docs/FEATURES.md` lists what exists: search them, don't read them whole.

## The code

| Folder | What's in it |
| --- | --- |
| `packages/core/src` | Shared by the app and the server: the note format (`schema.ts`), workspace and folders (`workspace.ts`), AI to-dos (`aiTasks.ts`), Markdown, trackers, folder fields (`noteFields.ts`), canvas, flash cards, quizzes, archive, packages |
| `apps/web/src/App.tsx` | The app's frame. `components/` has lists, pages and dialogs, `editor/` the note editor and its blocks, `drawing/` ink and canvas, `reader/` books, `lib/` the logic without a screen |
| `apps/server/src/http.ts` | The routes; each feature is a file beside it (`ask.ts`, `jobs.ts`, `shares.ts`, `newspaper.ts`, `fileLibrary.ts`…) |
| `apps/server/src/mcp.ts` | The tools AI apps use; `taskBrief.ts` and `mcpContext.ts` make what they're told |
| `apps/server/src/automations.ts` | Runs on to-dos: prompts, queue, limits. Beside it `codingAgents.ts` (Claude Code, Codex), `aiPlans.ts`, `autoCommit.ts`, `reviewChanges.ts`, `usage.ts`, `projects.ts` |
| `scripts/e2e-*.mjs` | Browser checks, one per feature (`npm run e2e:<name>`) |

Tests: `packages/core/test`, `apps/server/test`, and beside the code in `apps/web/src`.

## Rules that are easy to break

- **New kinds of block:** never add a node type. An app that hasn't updated yet deletes blocks it
  doesn't know from the synced note. Add attributes to a block that exists, and add them to
  `packages/core/src/packages.ts` too.
- **Going through notes:** leave out archived ones (`packages/core/src/archive.ts`; on the server
  `noteFilter` or `viewFor`), and never store or log the text of encrypted ones.
- **Start-up size:** the web app's start has a budget of 900 KB. Load new screens lazily.
- **Words in the app:** plain and short, no jargon.

## Checking

- While working, run only what you touched: `npx vitest run test/<name>.test.ts` in that
  workspace's folder, and `npm run typecheck`.
- Before finishing: `npm run check` once (all CI checks, about 3 minutes). Send its output to a
  file and read the end.
