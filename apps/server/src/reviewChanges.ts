import * as Y from 'yjs'
import { FOLLOW_UP_PREFIX, MESSAGE_PREFIX, REPLY_AT, findAiTasks, noteDocName, plainOf, setAiAttrs, type AiTask } from '@nodaro/core'
import type { AgentKeys } from './agentKeys'
import { PUSH_ENV, REST_SUBJECT, REVIEW_ASK, pushProblem, writeCommit } from './autoCommit'
import { addNeedsYou, changeTask, notContext } from './aiTaskWrite'
import { allCommitsOf, type QueueItem, type TaskCommit } from './aiQueue'
import { currentRef } from './itemLinks'
import { viewFor } from './mcp'
import { ProjectError, webOf, type Project, type Projects } from './projects'
import type { SyncEngine } from './sync'
import { sh, type UserSsh } from './userSsh'

/**
 * Reviewing what an AI to-do changed
 * ==================================
 *
 * Each finished to-do's ✅ lines name its commits (autoCommit.ts). "Review changes" shows their diffs, read from the
 * project's own git, at any time: also long after they were pushed.
 *
 *  - look:    the commits with their diffs, which of them aren't pushed yet, and what pushing them takes along.
 *  - comment: what you wrote on lines of the code goes under the to-do as one 💬 Follow-up, and it's Ready for AI again
 *             (one being worked on gets it as a 💬 Message).
 *  - approve: pushes the commits not pushed yet (with Project.reviewFirst nothing is pushed before), and a branch of
 *             its own gets its pull request. git pushes a branch up to a commit, so the ones before it go along: they're
 *             shown first, and approving is refused when that list has changed since.
 */

const MAX_DIFF = 400 * 1024
const MAX_COMMENTS = 200
/** diffs shown of the commits that go along (all of them are listed) */
const MAX_ALONG = 30
const MAX_COMMENT = 2000
const HASH = /^[0-9a-f]{7,64}$/

interface Ref {
  hash: string
  subject: string
}
export interface ReviewCommit extends TaskCommit {
  subject: string
  body: string
  at: number | null
  diff: string
  /** the diff was too long to show whole */
  cut: boolean
  /** git doesn't have it (any more) on the project's computer */
  missing?: boolean
  /** not this to-do's: it goes along when its commits are pushed */
  other?: boolean
  /** never pushed: a follow-up made a newer branch of the to-do's work */
  replaced?: boolean
}
/** Commits of the to-do that one push sends: those of one branch in one repository. */
export interface ReviewPush {
  repo: string | null
  branch: string
  hashes: string[]
  /** other commits on the branch, not pushed either, that go with them */
  along: Ref[]
}
export interface Review {
  text: string
  status: string | null
  project: { id: string; name: string }
  commits: ReviewCommit[]
  pushes: ReviewPush[]
  /** what went wrong checking the commits that wait (a typecheck that fails) */
  warning: string | null
}
export interface ReviewComment {
  hash: string
  path: string
  /** its number in the new file, or (old) in the file as it was */
  line: number | null
  old?: boolean
  code?: string
  text: string
}

interface Ctx {
  sync: SyncEngine
  keys: Pick<AgentKeys, 'get'>
  projects: Pick<Projects, 'list' | 'sshOf'>
  /** the project a to-do's last run was in */
  ranIn: (ref: string) => string | null
  /** is an AI working in the project now? */
  busy: (projectId: string) => boolean
}
interface Place {
  project: Project
  dir: string
  ssh: UserSsh
}
/** one of the commits, where it was found */
interface Found extends Place {
  c: TaskCommit
  full: string
  onBranch: boolean
  pushed: boolean
  origin: string
  /** the branch's commits that no branch of the remote has, oldest first */
  waiting: Ref[]
  message: string
  at: number | null
  diff: string
}

/** What a branch has and its remote doesn't. */
const unpushed = (branch: string) => `${sh(`refs/heads/${branch}`)} --not --remotes=origin`
/** …as records, after a line with the mark (readLog). */
const logOf = (mark: string, branch: string) => `printf '@@${mark}\\n'; git log --topo-order --reverse --format='%H%x1f%B%x1e' ${unpushed(branch)} 2>/dev/null; echo`

/** The records after a mark, and the output without them (a commit's message may say anything, also a mark). */
function readLog(out: string, mark: string): { list: { hash: string; message: string }[]; rest: string } {
  const m = new RegExp(`@@${mark}\\n((?:\\s*[0-9a-f]{40,64}\\x1f[^\\x1e]*\\x1e)*)`).exec(out)
  if (!m) return { list: [], rest: out }
  const list = m[1].split('\x1e').flatMap((r) => {
    const [hash, message] = r.trim().split('\x1f')
    return HASH.test(hash) ? [{ hash, message: (message ?? '').trim() }] : []
  })
  return { list, rest: out.slice(0, m.index) + out.slice(m.index + m[0].length) }
}

// Resolve a rebase or change of author using the task trailer and the complete commit message.
const followRewrite = (c: TaskCommit) =>
  `if ! git merge-base --is-ancestor "$h" ${sh(`refs/heads/${c.branch}`)} 2>/dev/null && ! git merge-base --is-ancestor "$h" ${sh(`refs/remotes/origin/${c.branch}`)} 2>/dev/null; then m=$(git show -s --format=%B "$h"); k=$(printf '%s\\n' "$m" | grep '^Nodaro-Todo: ' | tail -n 1); if [ -n "$k" ]; then for b in ${sh(`refs/heads/${c.branch}`)} ${sh(`refs/remotes/origin/${c.branch}`)}; do for x in $(git log -n 50 -F --grep="$k" --format=%H "$b" -- 2>/dev/null); do [ "$(git show -s --format=%B "$x")" = "$m" ] && h=$x && break 2; done; done; fi; fi`

function lookScript(dir: string, c: TaskCommit): string {
  return [
    `cd ${sh(dir)} 2>/dev/null || exit 3`,
    `h=$(git rev-parse -q --verify ${sh(`${c.hash}^{commit}`)} 2>/dev/null) || exit 4`,
    // rewritten since (amended, put on top of newer commits, signed again): the newest with the same message on its branch
    c.pushed || c.pr
      ? ''
      : followRewrite(c),
    `printf '@@hash %s\\n' "$h"`,
    `printf '@@origin %s\\n' "$(git remote get-url origin 2>/dev/null)"`,
    `git merge-base --is-ancestor "$h" ${sh(`refs/remotes/origin/${c.branch}`)} 2>/dev/null && echo '@@pushed'`,
    `git merge-base --is-ancestor "$h" ${sh(`refs/heads/${c.branch}`)} 2>/dev/null && echo '@@on'`,
    `printf '@@at %s\\n' "$(git show -s --format=%ct "$h")"`,
    logOf('waiting', c.branch),
    `printf '\\n@@message\\n'; git show -s --format=%B "$h"`,
    `printf '\\n@@diff\\n'; git show -m --first-parent --format= --patch --no-color --no-ext-diff --no-textconv -M "$h" | head -c ${MAX_DIFF + 1}`,
    'true',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Pushes `target` to its branch. Prints "@@old" (what wasn't pushed before), "@@pushed yes|no", and after putting the
 * commits on top of newer ones of the remote "@@new" (the same list, with their new hashes).
 */
function pushScript(o: { dir: string; branch: string; target: string; rebase: boolean; pr: boolean }): string {
  const count = `$(git rev-list --count ${unpushed(o.branch)})`
  return [
    `cd ${sh(o.dir)} 2>/dev/null || exit 3`,
    `b=${sh(o.branch)}; t=${o.target}; said=$(mktemp) || exit 1; trap 'rm -f "$said"' EXIT`,
    `git merge-base --is-ancestor "$t" "refs/heads/$b" 2>/dev/null || exit 5`,
    logOf('old', o.branch),
    `push() { ${PUSH_ENV} timeout 90 git push origin "$t:refs/heads/$b" >>"$said" 2>&1; }`,
    'ok=',
    'if push; then ok=1',
    `elif grep -qiE 'rejected|non-fast-forward|fetch first' "$said" && ! grep -q 'remote rejected' "$said"; then`,
    `  if [ "$(git symbolic-ref -q --short HEAD)" != "$b" ]; then echo '@@elsewhere'`,
    o.rebase
      ? [
          '  else',
          `    n=$(git rev-list --count "$t..HEAD"); m=${count}`,
          '    : >"$said"',
          `    if ${PUSH_ENV} timeout 90 git pull -q --rebase --autostash origin "$b" >>"$said" 2>&1; then`,
          `      ${logOf('new', o.branch)}`,
          // (a commit the remote had already is gone from the list: which one to push up to can't be counted any more)
          `      if [ "${count}" = "$m" ]; then t=$(git rev-parse "HEAD~$n"); push && ok=1; else echo '@@moved'; fi`,
          `      grep -qi 'autostash resulted in conflicts' "$said" && echo '@@stash kept'`,
          '    else git rebase --abort >/dev/null 2>&1; fi',
          '  fi',
        ].join('\n')
      : `  else echo '@@busy'; fi`,
    'fi',
    `if [ -n "$ok" ]; then echo '@@pushed yes'; git rev-parse -q --verify "$b@{u}" >/dev/null 2>&1 || git branch -q -u "origin/$b" "$b" >/dev/null 2>&1`,
    o.pr ? `if command -v gh >/dev/null 2>&1; then pr=$(${PUSH_ENV} timeout 60 gh pr create --head "$b" --fill 2>>"$said" | tail -n 1); [ -n "$pr" ] && printf '@@pr %s\\n' "$pr"; fi` : '',
    `else echo '@@pushed no'; fi`,
    `echo '@@said'; tail -n 20 "$said"`,
    'exit 0',
  ]
    .filter(Boolean)
    .join('\n')
}

/** The text before and after the first `at`. */
const split = (s: string, at: string): [string, string?] => {
  const i = s.indexOf(at)
  return i < 0 ? [s] : [s.slice(0, i), s.slice(i + at.length)]
}
const same = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)
const subjectOf = (message: string) => message.split('\n')[0]

/** Branches of a to-do's own that a later one took the place of (by index): a follow-up starts from the earlier work. */
function replaced(commits: (TaskCommit | null)[]): Set<number> {
  const own = (c: TaskCommit | null) => c?.branch.startsWith('ai/')
  return new Set(commits.flatMap((c, i) => (c && own(c) && !c.pushed && !c.pr && commits.slice(i + 1).some((x) => own(x) && x!.repo === c.repo && x!.branch !== c.branch) ? [i] : [])))
}

function shownCommit(c: TaskCommit, f: Found | null): ReviewCommit {
  if (!f) return { ...c, subject: '', body: '', at: null, diff: '', cut: false, missing: true }
  const [subject, ...body] = f.message.replace(/\n*Nodaro-Todo: .*$/, '').split('\n')
  const cut = Buffer.byteLength(f.diff) > MAX_DIFF
  // (cut at a whole line)
  const diff = cut ? f.diff.slice(0, f.diff.lastIndexOf('\n') + 1) : f.diff
  return { ...c, hash: f.full, pushed: c.pushed || f.pushed, subject, body: body.join('\n').trim(), at: f.at, diff, cut }
}

export class ReviewChanges {
  constructor(private ctx: Ctx) {}
  /** one push at a time in a folder */
  private pushing = new Set<string>()
  /** no run may start now: putting commits on top of newer ones sets your other changes aside for a moment */
  busy(): boolean {
    return this.pushing.size > 0
  }

  private task(ref: string): { noteId: string; aiId: string; t: AiTask } {
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    const t = doc ? findAiTasks(doc).find((x) => x.id === aiId) : undefined
    if (!t) throw new ProjectError(404, 'That to-do is gone.')
    return { noteId, aiId, t }
  }

  /** The projects its commits may be in: the one its run was in first, then those whose AI can read its note. */
  private projectsFor(ref: string, noteId: string): Project[] {
    const ran = this.ctx.ranIn(ref)
    const meta = this.ctx.sync.noteMeta().get(noteId)
    const sees = (p: Project) => {
      const key = p.keyId ? this.ctx.keys.get(p.keyId) : null
      try {
        return Boolean(key && meta && viewFor(this.ctx.sync, key).canRead(meta))
      } catch {
        return false
      }
    }
    return this.ctx.projects
      .list()
      .filter((p) => p.id === ran || sees(p))
      .sort((a, b) => Number(b.id === ran) - Number(a.id === ran))
  }

  private nextCheck = 0
  /** The queue polls frequently. Check remote-tracking refs in batches, without fetching or reading diffs. */
  async refreshPushes(items: Pick<QueueItem, 'noteId' | 'aiId' | 'commits'>[]): Promise<void> {
    if (Date.now() < this.nextCheck) return
    this.nextCheck = Infinity
    try {
      const groups = new Map<string, { project: Project; dir: string; checks: { ref: string; c: TaskCommit }[] }>()
      for (const { noteId, aiId, commits } of items) {
        const ref = noteId + ':' + aiId
        for (const c of commits) {
          if (c.pushed || c.pr || c.branch.length > 255 || c.branch.includes('\0')) continue
          const places = this.projectsFor(ref, noteId)
          const ran = this.ctx.ranIn(ref)
          // Without a run or a commit URL we can't distinguish two forks.
          if (!ran && !c.url && places.length > 1) continue
          for (const project of places) {
            if (ran && project.id !== ran) continue
            // the repository it names; else all of them, as the main one may have changed since (the commit is
            // only taken as sent where it's there)
            const named = c.repo ? project.repos?.find((r) => r.name === c.repo)?.dir : undefined
            for (const dir of named ? [named] : [project.dir, ...(project.repos ?? []).map((r) => r.dir)]) {
              const key = JSON.stringify([project.id, dir])
              const group = groups.get(key) ?? { project, dir, checks: [] as { ref: string; c: TaskCommit }[] }
              group.checks.push({ ref, c })
              groups.set(key, group)
            }
          }
        }
      }
      for (const { project, dir, checks } of groups.values()) {
        for (let start = 0; start < checks.length; start += 40) {
          const batch = checks.slice(start, start + 40)
          const lines = batch.map(({ c }, i) => {
            const remote = sh('refs/remotes/origin/' + c.branch)
            return [
              `if git check-ref-format ${remote} && git show-ref --verify --quiet ${remote} && h=$(git rev-parse -q --verify ${sh(c.hash + '^{commit}')}); then`,
              followRewrite(c),
              `git merge-base --is-ancestor "$h" ${remote} && echo @@sent${i} "$h"`,
              'fi',
            ].join('\n')
          })
          let out: string
          try {
            const script = [`cd ${sh(dir)} || exit 1`, 'git remote get-url origin || exit 1', ...lines, 'true'].join('\n')
            out = (await this.ctx.projects.sshOf(project).exec(script, { timeoutMs: 15_000 })).stdout
          } catch {
            break // Offline or removed computer. Other projects may still be reachable.
          }
          const web = webOf(out.split(/\r?\n/)[0])
          for (const match of out.matchAll(/^@@sent(\d+) ([0-9a-f]{40,64})$/gm)) {
            const check = batch[Number(match[1])]
            if (!check) continue
            const { ref, c } = check
            if (c.url && (!web || !c.url.startsWith(web + '/commit/'))) continue
            const hash = match[2]
            const url = web ? web + '/commit/' + hash : null
            await this.relink(ref, c.hash, { hash, branch: c.branch, url, pushed: true, pr: null }, c)
            await this.settle(ref, [c.hash])
          }
        }
      }
    } finally {
      this.nextCheck = Date.now() + 30_000
    }
  }

  /** One commit, read in one folder (null: it isn't there). */
  private async read(project: Project, dir: string, c: TaskCommit): Promise<Found | null> {
    const ssh = this.ctx.projects.sshOf(project)
    const out = await ssh.exec(lookScript(dir, c), { timeoutMs: 60_000 })
    const full = /^@@hash ([0-9a-f]+)$/m.exec(out.stdout)?.[1]
    if (out.code !== 0 || !full) return null
    const { list, rest } = readLog(out.stdout, 'waiting')
    // (only what comes before the message is Nodaro's own)
    const [head, tail = ''] = split(rest, '\n@@message\n')
    const [message, diff = ''] = split(tail, '\n@@diff\n')
    return {
      project,
      dir,
      ssh,
      c,
      full,
      origin: /^@@origin (.*)$/m.exec(head)?.[1].trim() ?? '',
      pushed: /^@@pushed$/m.test(head),
      onBranch: /^@@on$/m.test(head),
      at: Number(/^@@at (\d+)$/m.exec(head)?.[1] ?? 0) * 1000 || null,
      waiting: list.map((x) => ({ hash: x.hash, subject: subjectOf(x.message) })),
      message: message.trim(),
      diff,
    }
  }

  private async find(places: Project[], c: TaskCommit, offline: Error[]): Promise<Found | null> {
    for (const project of places) {
      const repos = [{ name: null as string | null, dir: project.dir }, ...(project.repos ?? [])]
      // the one it names first; then the others (it may have been renamed since)
      for (const r of repos.sort((a, b) => Number(b.name === c.repo) - Number(a.name === c.repo))) {
        try {
          const f = await this.read(project, r.dir, c)
          if (f) return f
        } catch (e) {
          offline.push(e as Error)
        }
      }
    }
    return null
  }

  private async gather(ref: string) {
    const { noteId, aiId, t } = this.task(ref)
    const commits = allCommitsOf(t.el)
    if (!commits.length) throw new ProjectError(404, 'This to-do has no commits to review.')
    const places = this.projectsFor(ref, noteId)
    if (!places.length) throw new ProjectError(404, 'The project this was done in isn’t in the Workspace any more.')
    const found: (Found | null)[] = []
    const offline: Error[] = []
    for (const c of commits) found.push(await this.find(places, c, offline))
    if (offline.length && !found.some(Boolean)) throw new ProjectError(502, `Couldn’t reach the project’s computer: ${offline[0].message}`)
    await this.repair(ref, found)
    return { noteId, aiId, t, commits, found, project: found.find((f) => f)?.project ?? places[0] }
  }

  /** Pushed or rewritten outside Nodaro's window (the Git tab, a terminal, a later run): its lines say so from now on. */
  private async repair(ref: string, found: (Found | null)[]): Promise<void> {
    let did = false
    const was: string[] = []
    for (const f of found) {
      if (!f || f.c.pushed || f.c.pr || (!f.pushed && same(f.full, f.c.hash))) continue
      const web = webOf(f.origin || null)
      await this.relink(ref, f.c.hash, { hash: f.full, branch: f.c.branch, pushed: f.pushed, pr: null, url: web ? `${web}/commit/${f.full}` : null })
      did = true
      if (f.pushed) was.push(f.c.hash)
    }
    if (did) await this.settle(ref, was)
  }

  /** What's to push, one for each branch in each repository. */
  private pushes(found: (Found | null)[]): (ReviewPush & { at: Found; target: string })[] {
    const groups = new Map<string, Found[]>()
    const old = replaced(found.map((f) => f?.c ?? null))
    for (const [i, f] of found.entries()) {
      if (!f || old.has(i) || f.pushed || f.c.pushed || !f.onBranch || !f.origin || !f.waiting.some((w) => w.hash === f.full)) continue
      const key = `${f.project.id}\n${f.dir}\n${f.c.branch}`
      groups.set(key, [...(groups.get(key) ?? []), f])
    }
    return [...groups.values()].map((fs) => {
      const [at] = fs
      const own = new Set(fs.map((f) => f.full))
      let last = Math.max(...fs.map((f) => at.waiting.findIndex((w) => w.hash === f.full)))
      // "Commit other changes too": that commit comes right after the to-do's and goes with it
      while (at.waiting[last + 1]?.subject === REST_SUBJECT) last++
      const going = at.waiting.slice(0, last + 1)
      return { repo: at.c.repo, branch: at.c.branch, hashes: going.filter((w) => own.has(w.hash)).map((w) => w.hash), along: going.filter((w) => !own.has(w.hash)), at, target: going[last].hash }
    })
  }

  async look(ref: string): Promise<Review> {
    const { t, commits, found, project } = await this.gather(ref)
    const pushes = this.pushes(found)
    const old = replaced(commits)
    // what goes along is read before it's pushed, too
    const others: ReviewCommit[] = []
    for (const p of pushes)
      for (const a of p.along.slice(0, MAX_ALONG - others.length)) {
        const c: TaskCommit = { repo: p.repo, hash: a.hash, branch: p.branch, pushed: false, pr: false, url: null }
        others.push({ ...shownCommit(c, await this.read(p.at.project, p.at.dir, c)), other: true })
      }
    return {
      text: t.text,
      status: t.stale ? 'ready' : t.status,
      project: { id: project.id, name: project.name },
      commits: [...commits.map((c, i) => ({ ...shownCommit(c, found[i]), ...(old.has(i) ? { replaced: true } : {}) })), ...others],
      pushes: pushes.map(({ at: _a, target: _t, ...p }) => p),
      warning: pushes.length ? (/this to-do\. \((it doesn’t pass typecheck.*?)\)?$/.exec(t.needs?.split(' · ').find((x) => x.startsWith(REVIEW_ASK) && x.includes('typecheck')) ?? '')?.[1] ?? null) : null,
    }
  }

  /** Push what you've reviewed: `shown` is every commit the window said would be pushed. */
  async approve(ref: string, shown: string[]): Promise<{ said: string }> {
    const { found } = await this.gather(ref)
    const pushes = this.pushes(found)
    if (!pushes.length) {
      return { said: 'Nothing left to push.' }
    }
    const going = pushes.flatMap((p) => [...p.hashes, ...p.along.map((a) => a.hash)])
    if (going.length !== shown.length || going.some((h) => !shown.includes(h))) throw new ProjectError(409, 'There are other commits to push than the ones shown: look at them again first.')
    const said: string[] = []
    for (const p of pushes) said.push(await this.push(ref, p))
    await this.settle(ref)
    return { said: said.join(' ') }
  }

  private async push(ref: string, p: ReviewPush & { at: Found; target: string }): Promise<string> {
    const { at } = p
    const folder = `${at.project.machineId ?? ''}:${at.dir}`
    if (this.pushing.has(folder)) throw new ProjectError(409, 'It’s being pushed already.')
    this.pushing.add(folder)
    try {
      const inRepo = p.repo ? ` in ${p.repo}` : ''
      const own = p.branch.startsWith('ai/')
      // (putting commits on top of newer ones changes the files: not while an AI works in them)
      const r = await at.ssh.exec(pushScript({ dir: at.dir, branch: p.branch, target: p.target, rebase: !this.ctx.busy(at.project.id), pr: own }), { timeoutMs: 6 * 60_000 })
      if (r.code === 3) throw new ProjectError(404, `${at.dir} isn’t there any more.`)
      if (r.code === 5) throw new ProjectError(409, `The commit isn’t on ${p.branch} any more: look at it again first.`)
      const before = readLog(r.stdout, 'old')
      const after = readLog(before.rest, 'new')
      const [head, gitSaid] = split(after.rest, '\n@@said\n')
      const pushed = /^@@pushed yes$/m.test(head)
      const pr = /^@@pr (https?:\/\/\S+)$/m.exec(head)?.[1] ?? null
      const old = before.list
      // (null: they weren't put on top of anything)
      const now = after.rest !== before.rest ? after.list : null
      const target = old.findIndex((o) => o.hash === p.target)
      const web = webOf(at.origin || null)
      const left = [...(now ?? [])]
      for (const [i, o] of old.entries()) {
        // put on top of newer commits it has another hash: the one with the same message
        const k = left.findIndex((n) => n.message === o.message)
        const hash = now ? (k >= 0 ? left.splice(k, 1)[0].hash : null) : o.hash
        const went = pushed && i <= target
        if (!hash || (!went && hash === o.hash)) continue
        const mine = p.hashes.includes(o.hash)
        const c = { hash, branch: p.branch, pushed: went, pr: mine ? pr : null, url: (mine && pr) || (web ? `${web}/commit/${hash}` : null), repo: p.repo ?? undefined }
        const refs = (/^Nodaro-Todo: (.+)$/m.exec(o.message)?.[1] ?? '').split(', ').filter((x) => /^[a-z0-9]{1,64}:[a-z0-9]{1,64}$/i.test(x))
        for (const to of new Set(mine ? [ref, ...refs] : refs)) {
          await this.relink(to, o.hash, c)
          if (went) await this.settle(to, [o.hash])
        }
      }
      const stash = /^@@stash kept$/m.test(head) ? ' Changes that weren’t committed are in git stash: run git stash pop in the project.' : ''
      if (!pushed) {
        const why = head.includes('@@busy')
          ? 'the remote has newer commits, and an AI is working in the project now. Try again when it’s finished'
          : head.includes('@@elsewhere')
            ? `the remote has newer commits on ${p.branch}, and the project is on another branch now. Switch to it in the Git tab, then try again`
            : head.includes('@@moved')
              ? 'the remote had some of these commits already. Look at them again first'
              : pushProblem(gitSaid ?? r.stderr, true)
        throw new ProjectError(409, `Not pushed${inRepo}: ${why}.${stash}`)
      }
      if (pr) await this.say(ref, `Merge the pull request${inRepo}: ${pr}`)
      else if (own) await this.say(ref, `Its work${inRepo} is on the branch ${p.branch}: open a pull request for it and merge it.`)
      return `Pushed to ${p.branch}${inRepo}${pr ? ', with a pull request' : ''}.${stash}`
    } finally {
      this.pushing.delete(folder)
    }
  }

  private async say(ref: string, what: string) {
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    await addNeedsYou(this.ctx, noteId, aiId, what)
  }

  /** The commit `old` in the to-do's ✅ lines, written again as it is now. */
  private async relink(ref: string, old: string, c: Parameters<typeof writeCommit>[2], pending?: TaskCommit): Promise<void> {
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    await changeTask(this.ctx as never, noteId, aiId, (t) => {
      for (const line of t.el.toArray()) {
        if (!(line instanceof Y.XmlElement) || line.nodeName !== 'paragraph' || !plainOf(line).trim().startsWith('✅')) continue
        for (const text of line.toArray()) {
          if (!(text instanceof Y.XmlText)) continue
          const m = [...plainOf(text).matchAll(/ · committed ([0-9a-f]{7,40})((?: in [^·]+?)?) (?:pushed to|on) \S+(?: \(pull request\))?(?: \(not pushed\))?/g)].find((x) =>
            same(old, x[1]) && (!pending || (x[1] === pending.hash && x[2] === (pending.repo ? ' in ' + pending.repo : '') && x[0].endsWith(' on ' + pending.branch + ' (not pushed)'))))
          if (!m) continue
          text.delete(m.index, m[0].length)
          // (the repository's name stays as the line has it)
          writeCommit(text, m.index, { ...c, repo: m[2].slice(4) || undefined })
          return
        }
      }
    }).catch(() => {})
  }

  /** Everything of it is pushed: it no longer waits for your review. */
  private async settle(ref: string, was: string[] = []): Promise<void> {
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    await changeTask(this.ctx as never, noteId, aiId, (t) => {
      const all = allCommitsOf(t.el)
      const old = replaced(all)
      if (!t.needs) return
      const waiting = all.some((c, i) => !c.pushed && !c.pr && !old.has(i))
      const needs = t.needs.split(' · ').filter((x) => {
        if (x.startsWith(REVIEW_ASK)) return waiting
        // (was: what its pushed commits were called before they were put on top of newer ones)
        const named = [...all.filter((c) => c.pushed).map((c) => c.hash), ...was].map((h) => h.slice(0, 7))
        return !named.some((h) => new RegExp(`^(Its|Reply below to have AI fix it, and don’t push it yourself:) commit ${h} .*(isn’t pushed|is held back)`).test(x))
      }).join(' · ')
      if (needs === t.needs) return
      setAiAttrs(t.el, needs ? { needs } : { needs: null, later: null, laterWhy: null })
    }).catch(() => {})
  }

  /** What you wrote in the review, under the to-do: back to AI. `sent`: how it reached the AI. */
  async comment(ref: string, comments: ReviewComment[], general: string): Promise<{ sent: 'ready' | 'message' | 'question' }> {
    const { noteId, aiId, t: seen } = this.task(ref)
    const repos = new Map(allCommitsOf(seen.el).map((c) => [c.hash.slice(0, 7), c.repo]))
    const lines = reviewLines(comments, general, repos)
    if (comments.length > MAX_COMMENTS) throw new ProjectError(400, `That’s more than ${MAX_COMMENTS} comments: remove some, or send them in parts.`)
    // work on a branch of its own isn't in the folder the next run starts in
    const last = allCommitsOf(seen.el).pop()
    if (lines.length && last?.branch.startsWith('ai/')) lines.push(`(That work is on the branch ${last.branch}. If it isn’t merged yet, bring it in first with: git merge --squash ${last.branch}. Then change it.)`)
    if (!lines.length) throw new ProjectError(400, 'Write a comment first.')
    return changeTask(this.ctx as never, noteId, aiId, (t) => {
      // being worked on: read at its next step. Waiting for your answer: that's still yours to give, and this is read with it
      const working = t.status === 'working' && !t.stale
      const sent = working ? 'message' : t.status === 'question' ? 'question' : 'ready'
      const p = new Y.XmlElement('paragraph')
      p.setAttribute(REPLY_AT, Date.now() as unknown as string)
      const parts: (Y.XmlElement | Y.XmlText)[] = []
      ;[`${sent === 'ready' ? FOLLOW_UP_PREFIX : MESSAGE_PREFIX} ${lines[0]}`, ...lines.slice(1)].forEach((l, i) => {
        if (i) parts.push(new Y.XmlElement('hardBreak'))
        // the code it's about is marked as code: a "#word" in it isn't a tag then
        const text = new Y.XmlText()
        // (its length isn't known until it's in the note)
        let at = 0
        l.split(CODE).forEach((x, k) => {
          const words = k % 2 ? x : notContext(x)
          if (words) text.insert(at, words, k % 2 ? { code: {} } : {})
          at += words.length
        })
        parts.push(text)
      })
      p.insert(0, parts)
      t.el.push([p])
      if (sent === 'ready') {
        setAiAttrs(t.el, { status: 'ready', at: Date.now(), lease: null, key: null, note: null, ask: null, needs: null, later: null, laterWhy: null })
        t.el.setAttribute('checked', false as unknown as string)
      }
      return { sent }
    })
  }
}

/** around the code in a line of reviewLines */
const CODE = '\u0001'
const flat = (s: unknown, max: number) => {
  const t = String(s ?? '').replaceAll(CODE, '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Your comments as the lines of a follow-up: where each is, the code it's about, and what you wrote. */
export function reviewLines(comments: ReviewComment[], general: string, repos = new Map<string, string | null>()): string[] {
  const all = comments
    .filter((c) => HASH.test(String(c?.hash)) && flat(c.text, MAX_COMMENT))
    .map((c) => {
      const code = flat(c.code, 120)
      const where = typeof c.line === 'number' && c.line > 0 ? ` line ${Math.floor(c.line)}${c.old ? ' (removed)' : ''}` : ''
      return { commit: c.hash.slice(0, 7), line: `${flat(c.path, 300)}${where}${code ? ` “${CODE}${code}${CODE}”` : ''}: ${flat(c.text, MAX_COMMENT)}` }
    })
  const whole = flat(general, MAX_COMMENT)
  if (!all.length) return whole ? [whole] : []
  const ids = [...new Set(all.map((c) => c.commit))]
  const named = (id: string) => `${id}${repos.get(id) ? ` in ${repos.get(id)}` : ''}`
  return [
    `From my review of ${ids.map(named).join(', ')}, change this:`,
    ...all.map((c) => `• ${ids.length > 1 ? `${c.commit} ` : ''}${c.line}`),
    ...(whole ? [whole] : []),
  ]
}
