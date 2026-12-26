import * as Y from 'yjs'
import { findAiTasks, noteDocName, plainOf } from '@nodaro/core'
import type { Store } from './store'
import { currentRef } from './itemLinks'
import type { SyncEngine } from './sync'
import { addNeedsYou, changeTask } from './aiTaskWrite'
import { COMMIT_MODES, behindRemote, webOf, type CommitMode } from './projects'
import { sh, type UserSsh } from './userSsh'

/**
 * Committing what an AI to-do changed
 * ===================================
 *
 * When an Automation's run finishes its to-do, the files Claude changed during
 * that run become one commit and it's pushed. The message is the one the AI
 * wrote for it (complete_task's commit_message), else one made from the summary
 * it wrote under the to-do. The to-do's own words never go in: they're the
 * user's prompt, written for the AI, not for the project's history. The commit is linked at the
 * end of the ✅ line, so each finished to-do points at its own commit.
 *
 * "Changed during the run": the dirty files (against HEAD, new ones too) are
 * looked at before the run starts and after it ends, each with its content's
 * hash. Only those that are new or different afterwards go in: your own
 * uncommitted work that the run didn't touch is left as it was. Files that
 * look like secrets (.env, keys, credentials, settings.local.json) never go in.
 *
 * A file that was already changed before the run (by an earlier to-do that
 * wasn't committed, or by you) goes in with only the run's own changes: the
 * snapshot stores each dirty file's content in git (hash-object -w), and the
 * run's change (before → after) is merged onto the committed version
 * (git merge-file). The earlier lines stay in the folder, uncommitted. When
 * that can't be done (the changes overlap, a binary file, a file that isn't
 * committed yet, branch mode, a snapshot from before this), the whole file goes
 * in and the commit message names it.
 *
 * A file that isn't committed at all yet, was already there before the run and
 * wasn't touched by it, still goes in when the run's changes name its path (a
 * README showing docs/logo.svg, a script run from package.json): an earlier
 * run that didn't finish can leave such files behind, and a commit pointing at
 * a file it doesn't carry is broken for everyone else (see namedScript).
 *
 * A to-do that takes more than one run (cut off, out of credits, a question to
 * you) is compared with before its first one: Automations keeps that snapshot,
 * and the one from when the run ended, until the to-do is done (resumeFrom).
 * What still has changes from before the run after the commit is named under the
 * to-do, so work left in the folder never looks shipped.
 *
 * Per project (Workspace › Edit project › When an AI to-do is done):
 *  - main:   commit on the branch it's on and push (after a rebase onto the
 *            remote when it's behind);
 *  - branch: a branch of its own per to-do (ai/…), pushed, with a pull request
 *            when gh is signed in; the copy goes back to the branch it was on,
 *            so those changes leave the working folder;
 *  - off:    nothing is committed.
 * Not chosen: main when the project has CI (.github/workflows, .gitlab-ci.yml),
 * else off.
 *
 * A project with more repositories: each has its own snapshot, and gets a commit
 * of its own when the run changed it (Automations.commitRun), with the same mode
 * and message. The ✅ line then has one "· committed …" for each.
 */

export type { CommitMode }

/** What the project's git looked like at one moment. */
export interface Snapshot {
  head: string
  branch: string
  ci: boolean
  origin: string
  /** dirty paths (against HEAD, untracked too) → their content's hash ('-': deleted) */
  files: Map<string, string>
  /** files an earlier try at the to-do changed that were changed again before this one: whose they are can't be told */
  aside?: string[]
  /** the last commit the AI made itself in an earlier try, when others came after it: not pushed along by itself */
  earlier?: string
}

/** What became of the commit. */
export interface CommitResult {
  hash: string
  branch: string
  pushed: boolean
  /** the commit (or pull request) on the web, when the remote is GitHub or the like */
  url: string | null
  pr: string | null
  files: string[]
  /** files Claude changed that were left out (they look like secrets) */
  skipped: string[]
  /** files that went in whole though they had changes from before the run (named in the message) */
  carried: string[]
  /** files not committed yet, left from before the run, that went in because the run's changes name them */
  named: string[]
  /** files that still have changes from before the run, not committed: those this to-do changed too first */
  left: string[]
  /** what went wrong pushing, said plainly */
  problem: string | null
  /** one of the project's other repositories, by name; none: the main one */
  repo?: string
}

/** The shell lines that print a snapshot (see parseSnapshot). */
export function snapshotScript(dir: string): string {
  return [
    `cd ${sh(dir)} || exit 3`,
    'git rev-parse --git-dir >/dev/null 2>&1 || exit 4',
    `printf '@@head\\n'; git rev-parse -q --verify HEAD 2>/dev/null`,
    `printf '@@branch\\n'; git symbolic-ref -q --short HEAD 2>/dev/null`,
    `printf '@@ci\\n'; if ls .github/workflows/*.yml .github/workflows/*.yaml .gitlab-ci.yml 2>/dev/null | grep -q .; then echo yes; fi`,
    `printf '@@origin\\n'; git remote get-url origin 2>/dev/null`,
    `printf '@@files\\n'`,
    // (no HEAD yet: nothing to compare with, and nothing is committed)
    `git rev-parse -q --verify HEAD >/dev/null && { git diff --name-only -z HEAD 2>/dev/null; git ls-files -z -o --exclude-standard 2>/dev/null; } | sort -zu | while IFS= read -r -d '' f; do if [ -f "$f" ] || [ -L "$f" ]; then h=$(git hash-object -w -- "$f" 2>/dev/null || echo '?'); else h=-; fi; printf '%s\\t%s\\0' "$h" "$f"; done`,
    'true',
  ].join('\n')
}

export function parseSnapshot(out: string): Snapshot | null {
  const m = /@@head\n([\s\S]*?)@@branch\n([\s\S]*?)@@ci\n([\s\S]*?)@@origin\n([\s\S]*?)@@files\n([\s\S]*)$/.exec(out)
  if (!m) return null
  const files = new Map<string, string>()
  for (const rec of m[5].split('\0')) {
    const tab = rec.indexOf('\t')
    if (tab > 0) files.set(rec.slice(tab + 1), rec.slice(0, tab))
  }
  return { head: m[1].trim(), branch: m[2].trim(), ci: m[3].trim() === 'yes', origin: m[4].trim(), files }
}

/** A snapshot as plain JSON, to keep with a run that's going (so a run picked up after a restart can still commit). */
export interface SavedSnapshot {
  head: string
  branch: string
  ci: boolean
  origin: string
  files: [string, string][]
  aside?: string[]
  earlier?: string
}

export function saveSnapshot(s: Snapshot): SavedSnapshot {
  return { head: s.head, branch: s.branch, ci: s.ci, origin: s.origin, files: [...s.files], ...(s.aside?.length ? { aside: s.aside } : {}), ...(s.earlier ? { earlier: s.earlier } : {}) }
}

export function loadSnapshot(o: SavedSnapshot | null | undefined): Snapshot | null {
  if (!o || typeof o.head !== 'string' || !o.head || !Array.isArray(o.files)) return null
  return { head: o.head, branch: o.branch ?? '', ci: Boolean(o.ci), origin: o.origin ?? '', files: new Map(o.files), ...(o.aside?.length ? { aside: o.aside } : {}), ...(o.earlier ? { earlier: o.earlier } : {}) }
}

/** An earlier try at a to-do that didn't finish it: the project's git before it and when it ended (null: couldn't be read). */
export interface Try {
  before: Snapshot
  end: Snapshot | null
}

/**
 * What the next try at a to-do is compared with: the git as it is `now`, but for what the earlier tries changed as it
 * was before them, so their work is committed with it. Only files that are still as the try left them: one changed
 * since (by you, or another to-do) counts as it is now, and is put `aside`, to be named instead of committed silently.
 */
export function resumeFrom(now: Snapshot, tries: Try[]): Snapshot {
  const files = new Map(now.files)
  const aside = new Set<string>()
  for (const { before, end } of tries) {
    for (const f of before.aside ?? []) aside.add(f)
    for (const f of changedPaths(before, end ?? now)) {
      const is = now.files.get(f)
      // (not known how the try left it: can't be told either)
      if (!end || is !== end.files.get(f)) aside.add(f)
      else {
        const was = before.files.get(f)
        if (was === undefined) files.delete(f)
        else files.set(f, was)
      }
    }
  }
  // HEAD as it is now, or your own commits since would count as the AI's: unless the only ones since are its own
  const made = tries.filter((t) => t.end && t.end.head !== t.before.head)
  const last = made[made.length - 1]
  const own = last?.end?.head === now.head ? last : undefined
  const earlier = own ? undefined : (last?.end?.head ?? tries.map((t) => t.before.earlier).filter(Boolean).pop())
  // one committed or undone since isn't left any more, and one a later try left as it is now is known after all
  const left = [...aside].filter((f) => now.files.has(f) && files.get(f) === now.files.get(f))
  const { aside: _a, earlier: _e, ...rest } = now
  return { ...rest, head: own ? own.before.head : now.head, files, ...(left.length ? { aside: left } : {}), ...(earlier ? { earlier } : {}) }
}

/** Files by name for a line under a to-do: three at most (long paths by their end), then how many more. */
export function nameFiles(files: string[]): string {
  const names = files.slice(0, 3).map((f) => (f.length > 50 ? `…${f.slice(-49)}` : f))
  const more = files.length - names.length
  if (more) return `${names.join(', ')} and ${more} more`
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '')
}

/** The paths that are new or different after the run. */
export function changedPaths(before: Snapshot, after: Snapshot): string[] {
  return [...after.files].filter(([path, hash]) => before.files.get(path) !== hash).map(([path]) => path)
}

/**
 * Files from before the run that the run didn't touch (same content before and after), that aren't deleted and
 * don't look like secrets: the ones namedScript checks. (Whether they're committed yet is for the script to see.)
 */
export function leftoverPaths(before: Snapshot, after: Snapshot): string[] {
  return [...after.files]
    .filter(([path, hash]) => /^[0-9a-f]{7,64}$/.test(hash) && before.files.get(path) === hash && !isSecret(path))
    .map(([path]) => path)
    .slice(0, 500)
}

/**
 * The shell lines that print "@@named <path>" for each leftover path (stdin: "C\t<path>" records) that isn't in HEAD
 * and is named, as written, in the text of a file the run changed ("H\t<content hash>" records, stored by the snapshot).
 */
export function namedScript(dir: string): string {
  return [
    `cd ${sh(dir)} || exit 3`,
    't=$(mktemp -d) || exit 1; trap \'rm -rf "$t"\' EXIT; : >"$t/text"',
    `while IFS= read -r -d '' rec; do case "$rec" in H$'\\t'*) git cat-file blob "\${rec:2}" 2>/dev/null | grep -I . >>"$t/text";; C$'\\t'*) printf '%s\\0' "\${rec:2}" >>"$t/cand";; esac; done`,
    '[ -s "$t/text" ] && [ -s "$t/cand" ] || exit 0',
    `while IFS= read -r -d '' f; do git cat-file -e "HEAD:$f" 2>/dev/null && continue; grep -qF -- "$f" "$t/text" && printf '@@named %s\\n' "$f"; done <"$t/cand"`,
    'true',
  ].join('\n')
}

/**
 * What commitScript reads on stdin, NUL-separated: "W\t<path>" for a file that goes in whole, "P\t<hash>\t<path>"
 * for one that was already changed before the run (<hash>: its content then), so only the run's changes go in.
 * Partial is for main mode only: in branch mode the copy goes back to the branch it was on, which needs the
 * committed files to match the folder.
 */
export function commitInput(files: string[], before: Snapshot, partial: boolean): string {
  return files
    .map((f) => {
      const h = before.files.get(f)
      return partial && h && /^[0-9a-f]{7,64}$/.test(h) ? `P\t${h}\t${f}\0` : `W\t${f}\0`
    })
    .join('')
}

/** Files that must never be committed by itself: environment files, keys, credentials, local settings. */
export function isSecret(path: string): boolean {
  const base = path.split('/').pop() ?? path
  if (/^\.env(\..+)?$/i.test(base) && !/\.(example|sample|template|dist)$/i.test(base)) return true
  if (/\.(pem|key|p12|pfx|keystore|jks|ppk|kdbx)$/i.test(base)) return true
  if (/^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i.test(base)) return true
  if (/^(\.netrc|\.npmrc|\.pypirc|\.git-credentials|settings\.local\.json)$/i.test(base)) return true
  if (/credentials|secrets?\.(json|ya?ml|toml|env|txt)$/i.test(base)) return true
  return false
}

/** The mode a project has, or the one it gets when none was chosen. */
export function modeFor(chosen: CommitMode | null | undefined, snap: Pick<Snapshot, 'ci'>): CommitMode {
  return chosen && COMMIT_MODES.includes(chosen) ? chosen : snap.ci ? 'main' : 'off'
}

/** Text as one plain line: links and dates as plain words, no Markdown marks. */
function plainLine(text: string): string {
  return text
    .replace(/\[\[([^\]|]+)(\|([^\]]*))?\]\]/g, (_, a: string, _b, c?: string) => c || a.replace(/^[^:\]]{8,}:\w+$/, 'to-do'))
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(^|\s)!\d{4}-\d{2}-\d{2}\b/g, '$1')
    .replace(/[`*_]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A line cut to 72 characters at most, at a word, without a trailing full stop. */
function fit(line: string): string {
  const s = line.replace(/[.\s]+$/, '')
  if (s.length <= 72) return s
  const cut = s.slice(0, 72).replace(/\s+\S*$/, '').replace(/[,;:\s–-]+$/, '')
  return cut.length >= 30 ? cut : s.slice(0, 72).trimEnd()
}

/** A subject made from text (a summary, a to-do): its first sentence, plain, 72 characters at most. */
export function subjectOf(text: string): string {
  const s = plainLine(text)
  const first = /^(.+?[.!?])(\s|$)/.exec(s)?.[1] ?? s
  return fit(first.charAt(0).toUpperCase() + first.slice(1)) || 'Update from an AI to-do'
}

/** The summary the AI wrote in its ✅ line, without the mark, its name and the result note's link. */
export function summaryOf(lines: string[]): string {
  const line = [...lines].reverse().find((l) => l.trim().startsWith('✅'))
  if (!line) return ''
  return line
    .trim()
    .replace(/^✅\s*/, '')
    .replace(/^[^:\n]{1,80}:\s+/, '')
    .replace(/\s*→\s*\[?\[?Result:.*$/s, '')
    .replace(/\s*·\s*committed \w+ .*$/s, '')
    .trim()
}

/** A message the AI wrote (complete_task's commit_message): subject cut to 72, a blank line before the body, no trailing blanks. */
export function cleanMessage(written: string): string {
  const lines = written.replace(/\r/g, '').trim().split('\n')
  const subject = fit(plainLine(lines[0] ?? ''))
  const body = lines.slice(1).join('\n').replace(/^\s*\n/, '').trimEnd()
  return subject ? [subject, body].filter(Boolean).join('\n\n') : ''
}

/**
 * The commit message, never with the to-do's words in it (they're the user's prompt): the message the AI wrote, else
 * a subject from its summary with the summary as body; then the to-do's id as a trailer.
 */
export function commitMessage(o: { written?: string; summary: string; ref: string }): string {
  const written = cleanMessage(o.written ?? '')
  const summary = plainLine(o.summary)
  const main = written || [subjectOf(summary), summary && subjectOf(summary) !== fit(summary) ? summary : ''].filter(Boolean).join('\n\n')
  return `${main}\n\nNodaro-Todo: ${o.ref}`
}

/** One commit for several to-dos finished in one run: a subject naming how many, then each one's subject and body. */
export function manyMessage(todos: { written?: string; summary: string; ref: string }[]): string {
  const parts = todos.map((t) => commitMessage(t).replace(/\n\nNodaro-Todo: .*$/, ''))
  const list = parts.map((p) => `- ${p.replace(/\n\n/, '\n\n  ').replace(/\n(?!\s)/g, '\n  ')}`).join('\n\n')
  return `Changes from ${todos.length} AI to-dos\n\n${list}\n\nNodaro-Todo: ${todos.map((t) => t.ref).join(', ')}`
}

/** A branch for one to-do: ai/<its commit subject's words>-<its id's start>. */
export function branchFor(subject: string, aiId: string): string {
  const words = subjectOf(subject)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return `ai/${words || 'todo'}-${aiId.replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase()}`
}

const PUSH_ENV = 'GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes}"'

/**
 * The shell script that commits the files (commitInput, on stdin) and pushes. Prints
 * "@@commit <hash>", "@@whole <path>" (went in whole despite earlier changes), "@@pushed yes|no", "@@pr <url>"
 * and git's words after "@@said".
 * Exits 3 (no folder), 4 (no git identity), 5 (nothing to commit), else 0 (pushing may still have failed).
 *
 * The commit is built in an index of its own (starting from HEAD), so anything you had staged stays staged and
 * isn't committed; afterwards the real index is set to the new commit for these paths.
 */
export function commitScript(o: { dir: string; message: string; mode: Exclude<CommitMode, 'off'>; branch?: string; push: boolean }): string {
  const cut = o.message.lastIndexOf('\n\nNodaro-Todo: ')
  const body = cut >= 0 ? o.message.slice(0, cut) : o.message
  const trailer = cut >= 0 ? o.message.slice(cut + 2) : ''
  const I = 'GIT_INDEX_FILE="$idx"'
  const back = o.mode === 'branch' ? 'git switch -q "$orig" 2>/dev/null; ' : ''
  return [
    `cd ${sh(o.dir)} || exit 3`,
    'git config user.email >/dev/null || exit 4',
    `t=$(mktemp -d) || exit 1; said="$t/said"; : >"$said"; : >"$t/ps"; : >"$t/part"; : >"$t/all"; : >"$t/whole"`,
    `idx="$(git rev-parse --absolute-git-dir)/nodaro-index-$$"; trap 'rm -rf "$t"; rm -f "$idx" "$idx.lock"' EXIT`,
    `while IFS= read -r -d '' rec; do case "$rec" in W$'\\t'*) printf '%s\\0' "\${rec:2}" >>"$t/ps";; P$'\\t'*) printf '%s\\0' "\${rec:2}" >>"$t/part";; esac; done`,
    'orig=$(git symbolic-ref -q --short HEAD)',
    o.mode === 'branch' ? `git switch -q -c ${sh(o.branch!)} >>"$said" 2>&1 || { echo '@@said'; cat "$said"; exit 1; }` : '',
    `${I} git read-tree HEAD >>"$said" 2>&1 || { ${back}echo '@@said'; cat "$said"; exit 1; }`,
    `if [ -s "$t/ps" ]; then ${I} git add -A --pathspec-from-file="$t/ps" --pathspec-file-nul >>"$said" 2>&1; cat "$t/ps" >>"$t/all"; fi`,
    // a file changed before the run: the run's change (its content then → now) merged onto the committed version
    `while IFS= read -r -d '' rec; do`,
    `  h=\${rec%%$'\\t'*}; f=\${rec#*$'\\t'}; printf '%s\\0' "$f" >>"$t/all"`,
    `  line=$(git ls-tree HEAD -- "$f" 2>/dev/null); m=\${line%% *}; rest=\${line#* }; typ=\${rest%% *}; hb=\${rest#* }; hb=\${hb%%$'\\t'*}`,
    `  if [ "$typ" = blob ] && [ "$m" != 120000 ] && [ -f "$f" ] && [ ! -L "$f" ] && git cat-file -e "$h^{blob}" 2>/dev/null \\`,
    `    && th=$(git hash-object -w -- "$f") && git cat-file blob "$hb" >"$t/ours" && git cat-file blob "$h" >"$t/base" && git cat-file blob "$th" >"$t/theirs" \\`,
    `    && git merge-file -q -p "$t/ours" "$t/base" "$t/theirs" >"$t/merged" 2>>"$said" \\`,
    `    && nb=$(git hash-object -w --no-filters -- "$t/merged") && ${I} git update-index --cacheinfo "$m,$nb,$f" >>"$said" 2>&1; then :`,
    `  else printf '%s\\0' "$f" | ${I} git add -A --pathspec-from-file=- --pathspec-file-nul >>"$said" 2>&1; printf '%s\\n' "$f" >>"$t/whole"; fi`,
    `done <"$t/part"`,
    `if ${I} git diff --cached --quiet HEAD; then ${back}exit 5; fi`,
    `set -- -m ${sh(body)}`,
    `if [ -s "$t/whole" ]; then set -- "$@" -m "Also carries changes made before this run (an earlier to-do or your own work, not committed) in: $(paste -sd, "$t/whole" | sed 's/,/, /g')"; sed 's/^/@@whole /' "$t/whole"; fi`,
    trailer ? `set -- "$@" -m ${sh(trailer)}` : '',
    `${I} git commit -q "$@" >>"$said" 2>&1 || { ${o.mode === 'branch' ? 'git switch -q "$orig" 2>/dev/null; git branch -q -D ' + sh(o.branch!) + ' 2>/dev/null; ' : ''}echo '@@said'; cat "$said"; exit 1; }`,
    // the real index: these paths as just committed (what was left out of a file shows as not staged)
    `git reset -q HEAD --pathspec-from-file="$t/all" --pathspec-file-nul >>"$said" 2>&1`,
    `printf '@@commit %s\\n' "$(git rev-parse HEAD)"`,
    o.push ? checkAlone() : '',
    o.push
      ? [
          `push() { [ -z "$failed" ] && ${PUSH_ENV} timeout 90 git push -u origin HEAD >>"$said" 2>&1; }`,
          o.mode === 'main'
            ? // the remote moved on meanwhile: put this commit on top of it (never a merge), then push again
              `if push; then echo '@@pushed yes'; elif grep -qiE 'rejected|non-fast-forward|fetch first' "$said" && ${PUSH_ENV} timeout 90 git pull -q --rebase --autostash >>"$said" 2>&1 && push; then echo '@@pushed yes'; printf '@@commit %s\\n' "$(git rev-parse HEAD)"; else git rebase --abort >/dev/null 2>&1; echo '@@pushed no'; fi`
            : `if push; then echo '@@pushed yes'; if command -v gh >/dev/null 2>&1; then pr=$(timeout 60 gh pr create --head ${sh(o.branch!)} --fill 2>>"$said" | tail -n 1); [ -n "$pr" ] && printf '@@pr %s\\n' "$pr"; fi; else echo '@@pushed no'; fi`,
        ].join('\n')
      : `echo '@@pushed no'`,
    o.mode === 'branch' ? 'git switch -q "$orig" >>"$said" 2>&1' : '',
    `echo '@@said'; tail -n 20 "$said"`,
    'exit 0',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Does the commit work on its own? Other changes not committed (your own work, or an earlier to-do's that was never
 * committed) can be what it needs: a file it carries that was already changed before the run may use a new file that
 * stays behind. That's how a pushed commit breaks CI (and so the server's update). So when anything is left out, it's
 * put aside (git stash, untracked files too), the project's typecheck runs on exactly what was committed, and it all
 * comes back. Failing: "@@check failed" and its last lines ("@@chk …"), and it isn't pushed.
 * Only for a project with a typecheck script (package.json) and its packages installed; else nothing is checked here.
 */
export function checkAlone(): string {
  return [
    'failed=',
    `if [ -n "$(git status --porcelain --untracked-files=normal 2>/dev/null)" ] && [ -f package.json ] && grep -q '"typecheck"[[:space:]]*:' package.json && [ -d node_modules ] && command -v npm >/dev/null 2>&1; then`,
    '  chk=$(mktemp)',
    '  if git stash push -q --include-untracked -m "nodaro: checking the AI commit on its own" >>"$said" 2>&1; then',
    '    timeout 600 npm run -s typecheck >"$chk" 2>&1 || failed=1',
    // back as it was, staged changes staged again; if that fails the changes are still in the stash: say so
    `    git stash pop -q --index >>"$said" 2>&1 || git stash pop -q >>"$said" 2>&1 || echo '@@stash kept'`,
    `    if [ -n "$failed" ]; then echo '@@check failed'; grep -v '^\s*$' "$chk" | grep -iE 'error|cannot|not found|failed' | head -n 6 | sed 's/^/@@chk /'; fi`,
    '  fi',
    '  rm -f "$chk"',
    'fi',
  ].join('\n')
}

/** The first errors of a failed check, for the problem line: " (src/x.ts(3,9): error TS2307: …)". */
export function checkErrors(stdout: string): string {
  const lines = [...stdout.matchAll(/^@@chk (.+)$/gm)].map((m) => m[1].replace(/^##\[error\]/, '').trim()).filter(Boolean)
  if (!lines.length) return ''
  const first = lines.slice(0, 2).join('; ')
  return ` (${first.length > 240 ? `${first.slice(0, 239)}…` : first})`
}

/** Why a push failed, in a few words. */
export function pushProblem(said: string, hasOrigin: boolean): string {
  if (!hasOrigin) return 'the project has no remote (origin) to push to'
  if (/GH007|email privacy/i.test(said)) return 'GitHub refused it: the commit carries your private email (Git tab › push to fix it)'
  if (/Authentication failed|could not read Username|terminal prompts disabled|Permission denied \(publickey\)|403/i.test(said)) return 'the project’s computer isn’t signed in to the remote (Git tab › Connect GitHub)'
  if (behindRemote(said) || /CONFLICT|could not apply/i.test(said)) return 'the remote has changes that clash with it: pull and push in the Git tab'
  return said.trim().split('\n').slice(-2).join(' ').slice(0, 200) || 'git failed'
}

interface Ctx {
  store: Store
  sync: SyncEngine
}

/** Before a run: what's dirty now. After it: commit what the run changed. */
/** commit messages the AI wrote, by to-do, until their commit is made */
const WRITTEN = 'commitMessages'
const MAX_WRITTEN = 50

export class AutoCommit {
  constructor(private ctx: Ctx) {}

  async snapshot(ssh: UserSsh, dir: string): Promise<Snapshot | null> {
    try {
      const r = await ssh.exec(snapshotScript(dir), { timeoutMs: 60_000 })
      if (r.code !== 0) return null
      const s = parseSnapshot(r.stdout)
      return s?.head ? s : null
    } catch {
      return null
    }
  }

  /**
   * The run is over and `done` (refs "noteId:aiId") were finished by it: commit what it changed and push.
   * keep: the messages the AI wrote are kept for the project's other repositories (then call forget).
   * null: nothing to do (off, no changes). { error }: it should have been committed and wasn't (said on the to-do).
   */
  async afterRun(o: { ssh: UserSsh; dir: string; mode: CommitMode | null | undefined; before: Snapshot; done: string[]; keep?: boolean }): Promise<CommitResult | { error: string } | null> {
    if (!o.done.length) return null
    const mode = modeFor(o.mode, o.before)
    if (mode === 'off') return null
    const after = await this.snapshot(o.ssh, o.dir)
    if (!after) return { error: `Not committed: couldn’t read the project’s git in ${o.dir} after the run.` }
    const changed = changedPaths(o.before, after)
    const skipped = changed.filter(isSecret)
    const files = changed.filter((f) => !isSecret(f))
    // Claude committed itself: its commits are pushed along (main only), even with nothing left to commit
    // (not commits that only came in with the pull a run starts with)
    const aside = (o.before.aside ?? []).filter((f) => after.files.has(f) && !isSecret(f))
    // nothing to commit, but an earlier try's work may still be in the folder: not silently
    const unsure = aside.length ? { error: `Not committed: ${nameFiles(aside)} changed between two tries at this to-do, so Nodaro can’t tell whose changes those are.` } : await this.unpushed(o.ssh, o.dir, o.before.earlier)
    const moved = after.head !== o.before.head && !(mode === 'main' && !files.length && (await this.onlyPulled(o.ssh, o.dir, o.before.head)))
    if (!files.length && !(moved && mode === 'main')) return skipped.length && !unsure ? { error: `Not committed: the only files it changed look like secrets (${skipped.join(', ')}).` } : unsure
    const named = files.length ? await this.named(o.ssh, o.dir, o.before, after, files) : []
    const [first] = o.done
    const todo = this.todo(first)
    const message =
      o.done.length === 1
        ? commitMessage({ written: this.written.get(first), summary: todo.summary, ref: first })
        : manyMessage(o.done.map((r) => ({ written: this.written.get(r), summary: this.todo(r).summary, ref: r })))
    const branch = mode === 'branch' ? branchFor(message.split('\n')[0], first.split(':')[1] ?? first) : after.branch
    const hasOrigin = Boolean(after.origin)
    if (!files.length) {
      // nothing of ours to commit: only push what Claude committed
      const r = await o.ssh.exec(`cd ${sh(o.dir)} || exit 3; ${PUSH_ENV} timeout 90 git push -u origin HEAD 2>&1`, { timeoutMs: 120_000 }).catch((e: Error) => ({ code: 1, stdout: e.message, stderr: '' }))
      if (!o.keep) this.forget(o.done)
      const pushed = hasOrigin && r.code === 0
      const head = after.head
      return { hash: head, branch, pushed, url: this.commitUrl(after.origin, head), pr: null, files: [], skipped, carried: [], named: [], left: this.leftIn(o.before, after, []), problem: pushed ? null : pushProblem(r.stdout + r.stderr, hasOrigin) }
    }
    const input = commitInput(files, o.before, mode === 'main') + named.map((f) => `W\t${f}\0`).join('')
    const r = await o.ssh.exec(commitScript({ dir: o.dir, message, mode, branch, push: hasOrigin }), { input, timeoutMs: 240_000 })
    // (not before: closed meanwhile, the next start makes this commit with the same message)
    if (!o.keep) this.forget(o.done)
    if (r.code === 3) return { error: `${o.dir} isn’t there any more.` }
    if (r.code === 4) return { error: 'Not committed: git doesn’t know who you are yet (Workspace › Git: fill in your name and email).' }
    if (r.code === 5) return unsure
    const said = r.stdout.split('@@said\n')[1] ?? r.stderr
    const hash = [...r.stdout.matchAll(/^@@commit (\w+)$/gm)].pop()?.[1]
    if (r.code !== 0 || !hash) return { error: `Couldn’t commit: ${said.trim().split('\n').slice(-2).join(' ').slice(0, 300) || 'git failed'}` }
    const pushed = /^@@pushed yes$/m.test(r.stdout)
    const pr = /^@@pr (https?:\/\/\S+)$/m.exec(r.stdout)?.[1] ?? null
    const kept = /^@@stash kept$/m.test(r.stdout) ? ' Your other uncommitted changes are in `git stash` (run `git stash pop`).' : ''
    const problem = /^@@check failed$/m.test(r.stdout)
      ? `it doesn’t pass typecheck without other changes that weren’t committed – commit those too, then push${checkErrors(r.stdout)}.${kept}`
      : pushed
        ? null
        : pushProblem(said, hasOrigin) + kept
    const carried = [...r.stdout.matchAll(/^@@whole (.+)$/gm)].map((m) => m[1])
    const now = o.before.files.size ? await this.snapshot(o.ssh, o.dir) : null
    const left = now ? this.leftIn(o.before, now, files) : []
    return { hash, branch, pushed, url: pr ?? this.commitUrl(after.origin, hash), pr, files: [...files, ...named], skipped, carried, named, left, problem }
  }

  /** Is a commit the AI made in an earlier try still only here, under others made since? Then that's said. */
  private async unpushed(ssh: UserSsh, dir: string, commit: string | undefined): Promise<{ error: string } | null> {
    if (!commit || !/^[0-9a-f]{7,64}$/.test(commit)) return null
    // 1: it's in this branch, but not in the remote's
    const r = await ssh.exec(`cd ${sh(dir)} && git merge-base --is-ancestor ${commit} HEAD && git rev-parse -q --verify '@{u}' >/dev/null && { git merge-base --is-ancestor ${commit} '@{u}' || echo '@@here'; }`, { timeoutMs: 20_000 }).catch(() => null)
    return r?.stdout.includes('@@here') ? { error: `Not committed: an earlier try’s own commit ${commit.slice(0, 7)} isn’t pushed, as other commits came after it: push them together.` } : null
  }

  /** The files that had changes before the run and still have some now: those of this to-do first. Never secrets. */
  private leftIn(before: Snapshot, now: Snapshot, changed: string[]): string[] {
    const its = new Set([...changed, ...(before.aside ?? [])])
    const left = [...now.files.keys()].filter((f) => before.files.has(f) && !isSecret(f))
    return [...left.filter((f) => its.has(f)), ...left.filter((f) => !its.has(f))]
  }

  /** Did HEAD get from `from` to where it is by fast-forward pulls alone (git's reflog)? Can't tell: false. */
  async onlyPulled(ssh: UserSsh, dir: string, from: string): Promise<boolean> {
    try {
      const r = await ssh.exec(`cd ${sh(dir)} && git log -g -n 200 --format='%H %gs' HEAD`, { timeoutMs: 20_000 })
      const moves = r.stdout.split('\n').filter(Boolean)
      const at = moves.findIndex((l) => l.startsWith(from))
      return r.code === 0 && at > 0 && moves.slice(0, at).every((l) => /^\w+ pull\b.*: Fast-forward$/i.test(l))
    } catch {
      return false
    }
  }

  /** Files left from before the run, not committed yet, that the run's changes name (see namedScript). */
  private async named(ssh: UserSsh, dir: string, before: Snapshot, after: Snapshot, changed: string[]): Promise<string[]> {
    const cands = leftoverPaths(before, after)
    if (!cands.length) return []
    const hashes = changed.map((f) => after.files.get(f) ?? '').filter((h) => /^[0-9a-f]{7,64}$/.test(h))
    if (!hashes.length) return []
    const input = hashes.map((h) => `H\t${h}\0`).join('') + cands.map((f) => `C\t${f}\0`).join('')
    try {
      const r = await ssh.exec(namedScript(dir), { input, timeoutMs: 60_000 })
      return [...r.stdout.matchAll(/^@@named (.+)$/gm)].map((m) => m[1])
    } catch {
      return []
    }
  }

  /**
   * A to-do the run finished wasn't committed, though there may be changes to commit: a "👉 For you: not committed – …"
   * line under it (so it isn't silent), unless the project has nothing uncommitted at all.
   */
  async notCommitted(ref: string, why: string, check?: { ssh: UserSsh; dir: string } | null, repo?: string): Promise<void> {
    if (check) {
      const now = await this.snapshot(check.ssh, check.dir)
      if (now && !now.files.size) return
    }
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    const reason = why.replace(/^\s*⚠?\s*(Not committed|Couldn’t commit):\s*/i, '').replace(/[.\s]+$/, '')
    const hint = /secrets/.test(reason) ? '' : ' Commit its changes from Workspace › Git, or run `git commit` and `git push` in the project.'
    await addNeedsYou(this.ctx, noteId, aiId, `not committed${repo ? ` in ${repo}` : ''} – ${reason}.${hint}`)
  }

  private commitUrl(origin: string, hash: string): string | null {
    const web = webOf(origin || null)
    return web ? `${web}/commit/${hash}` : null
  }

  /** Commit messages the AI wrote when it finished a to-do (complete_task's commit_message), by ref, until its run's commit. */
  private messages: Map<string, string> | null = null
  private get written(): Map<string, string> {
    return (this.messages ??= new Map(Object.entries(this.ctx.store.getSetting<Record<string, string>>(WRITTEN) ?? {})))
  }

  /** Kept in the settings too: Nodaro may restart between the AI finishing its to-do and its run's commit. */
  private keepWritten() {
    this.ctx.store.setSetting(WRITTEN, Object.fromEntries([...this.written].slice(-MAX_WRITTEN)))
  }

  /** The AI finished `ref` and wrote this commit message for its changes. */
  wrote(ref: string, message: string): void {
    const m = message.trim()
    this.written.delete(ref)
    if (m) this.written.set(ref, m.slice(0, 4000))
    this.keepWritten()
  }

  /** Their run's commits are made: the messages written for them aren't needed any more. */
  forget(refs: string[]): void {
    if (refs.filter((r) => this.written.delete(r)).length) this.keepWritten()
  }

  /** A to-do's line and the summary in its ✅ line. */
  private todo(ref: string): { text: string; summary: string } {
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    const t = doc ? findAiTasks(doc).find((x) => x.id === aiId) : undefined
    return { text: t?.text ?? 'AI to-do', summary: t ? summaryOf(t.details) : '' }
  }

  /**
   * At the end of the to-do's ✅ line: where its commit is ("· committed abc1234 pushed to main"; in another of the
   * project's repositories "· committed abc1234 in api pushed to main"), linked. Read back by replyOf (aiQueue.ts).
   */
  async link(ref: string, c: CommitResult): Promise<void> {
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    const short = c.hash.slice(0, 7)
    const where = c.pr ? `on ${c.branch} (pull request)` : `${c.pushed ? 'pushed to' : 'on'} ${c.branch || 'this branch'}`
    await changeTask(this.ctx, noteId, aiId, (t) => {
      const line = t.el
        .toArray()
        .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement && c.nodeName === 'paragraph')
        .reverse()
        .find((p) => plainOf(p).trim().startsWith('✅'))
      if (!line) return
      let text = line.toArray().filter((x): x is Y.XmlText => x instanceof Y.XmlText).pop()
      if (!text || line.toArray().pop() !== text) {
        text = new Y.XmlText()
        line.push([text])
      }
      text.insert(text.length, ' · committed ', {})
      text.insert(text.length, short, c.url ? { link: { href: c.url, target: '_blank', rel: 'noopener noreferrer nofollow', class: null } } : {})
      text.insert(text.length, `${c.repo ? ` in ${c.repo}` : ''} ${where}${c.pushed ? '' : ' (not pushed)'}`, {})
    }).catch(() => {})
    // what's left for you: a pull request to merge, or a commit that's only here (a project with no remote: nothing to push to)
    const left = c.pr
      ? `Review and merge the pull request: ${c.pr}`
      : c.pushed && c.branch.startsWith('ai/')
        ? `Its work${c.repo ? ` in ${c.repo}` : ''} is on the branch ${c.branch}: open a pull request for it and merge it.`
        : c.pushed || c.problem?.startsWith('the project has no remote') ? '' : `Its commit ${short}${c.repo ? ` in ${c.repo}` : ''} isn’t pushed${c.problem ? ` (${c.problem.replace(/[.\s]+$/, '')})` : ''}: push it from Workspace › Git, or run \`git push\` in the project.`
    if (left) await addNeedsYou(this.ctx, noteId, aiId, left)
    // (a line of its own: the ✅ line has to end with the commit)
    if (c.left.length) await addNeedsYou(this.ctx, noteId, aiId, `Not in the commit${c.repo ? ` in ${c.repo}` : ''}: ${nameFiles(c.left)} still ${c.left.length > 1 ? 'have' : 'has'} changes from before this run. If they should ship too, commit them from Workspace › Git.`)
  }
}
