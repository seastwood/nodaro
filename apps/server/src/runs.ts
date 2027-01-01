import { ProjectError, authFailed, PULL, type Projects, type RunConfig } from './projects'
import { OTHER_MACHINE, sh, type UserSsh } from './userSsh'
import type { PreviewTarget } from './previewServer'

/**
 * Running a project
 * =================
 *
 * A project keeps one run command ("npm run dev"), the port it answers on and
 * where it runs: its own computer, the server, or another computer with a copy
 * of the code. Run starts it in a tmux session of its own (without tmux: in the
 * background, writing to a log), so it goes on when the app closes and when
 * Nodaro restarts for an update, and never holds one up. Its terminal is an
 * ordinary terminal tab. Stop ends everything the command started.
 *
 * What it shows is seen through the preview address (previewServer.ts). Plain
 * HTML files need no command: they're read from the folder as they are.
 *
 * On the computer, in ~/.cache/nodaro/runs/nodaro-run-<project>:
 *   .sh the script, .log what it showed, .code how it ended, .pid without tmux
 */

/** The terminal tab a run is shown in (the session behind it is sessionOf). */
export const RUN_TAB = 'run'
const sessionOf = (id: string) => `nodaro-run-${id}`

export interface RunSuggestion {
  kind: RunConfig['kind']
  command: string
  port: number | null
  dir: string
  /** where it comes from: "package.json: dev" */
  from: string
}

export interface RunStatus {
  state: 'running' | 'ended' | 'stopped' | 'none' | 'unknown'
  /** how it ended by itself */
  code: number | null
  /** the last lines it showed */
  log: string
  /** where it's looked for: the port saved, else the first its output names */
  port: number | null
  /** ports its output says it's on */
  ports: number[]
  /** something answers on its port now (files: the folder is there) */
  answering: boolean
  /** why its computer couldn't be asked */
  error: string | null
}

// ---- suggestions ------------------------------------------------------------

/** the usual port of the tool a script starts */
const TOOLS: [RegExp, number][] = [
  [/\bnext\b/, 3000],
  [/\bnuxi?t?\b/, 3000],
  [/\bastro\b/, 4321],
  [/\breact-scripts\b/, 3000],
  [/\bng serve\b/, 4200],
  [/\bstorybook\b/, 6006],
  [/\bgatsby\b/, 8000],
  [/\bparcel\b/, 1234],
  [/\bwebpack(-dev-server| serve)\b/, 8080],
  [/\bvue-cli-service\b/, 8080],
  [/\b(http-server|live-server|eleventy)\b/, 8080],
  [/\bvite preview\b/, 4173],
  [/\bvite\b/, 5173],
]

/** The port a script says (--port 3000, -p 3000, PORT=3000), or its tool's usual one. */
export function portOf(script: string): number | null {
  const said = /(?:--port[= ]|\s-p[= ]?|\bPORT=)(\d{2,5})\b/.exec(script)
  if (said) return Number(said[1])
  return TOOLS.find(([re]) => re.test(script))?.[1] ?? null
}

/** What a folder can be run with, best first. `html`: folders in it with an index.html ('' itself). */
export function suggestRuns(o: { files: string[]; pkg: string; makefile: string; html: string[] }): RunSuggestion[] {
  const out: RunSuggestion[] = []
  const has = (f: string) => o.files.includes(f)
  const add = (command: string, port: number | null, from: string) => out.push({ kind: 'command', command, port, dir: '', from })
  let scripts: Record<string, unknown> = {}
  try {
    scripts = (JSON.parse(o.pkg) as { scripts?: Record<string, unknown> }).scripts ?? {}
  } catch {
    /* none, or not JSON */
  }
  const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm'
  // the packages it needs aren't there yet: got first
  const install = has('node_modules') ? '' : `${pm} install && `
  const names = Object.keys(scripts).filter((n) => /^[\w:.-]+$/.test(n) && typeof scripts[n] === 'string')
  const order = [...['dev', 'start', 'serve', 'preview'].filter((n) => names.includes(n)), ...names.filter((n) => /^(dev|start|serve)[:.-]/.test(n))]
  for (const n of order) add(`${install}${pm} run ${n}`, portOf(String(scripts[n])), `package.json: ${n}`)
  for (const m of o.makefile.matchAll(/^(dev|serve|run|start|preview)\s*:(?!=)/gm)) add(`make ${m[1]}`, null, `Makefile: ${m[1]}`)
  if (has('manage.py')) add('python3 manage.py runserver', 8000, 'Django')
  if (has('mkdocs.yml')) add('mkdocs serve', 8000, 'MkDocs')
  if (has('hugo.toml') || has('hugo.yaml')) add('hugo server', 1313, 'Hugo')
  if (has('_config.yml') && has('Gemfile')) add('bundle exec jekyll serve', 4000, 'Jekyll')
  if (has('go.mod') && has('main.go')) add('go run .', null, 'Go')
  if (has('Cargo.toml')) add('cargo run', null, 'Cargo')
  for (const dir of o.html) out.push({ kind: 'files', command: '', port: null, dir, from: `${dir ? `${dir}/` : ''}index.html` })
  return out.filter((s, i) => out.findIndex((x) => x.kind === s.kind && x.command === s.command && x.dir === s.dir) === i).slice(0, 8)
}

// ---- its output ---------------------------------------------------------------

/** What a terminal showed, as plain lines: without colours, and with only the last of what was written over itself. */
export function plainLog(s: string): string {
  return s
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[()][0-9A-B]|\x1b[=>78]/g, '')
    .split('\n')
    .map((l) => l.replace(/\r+$/, '').split('\r').pop()!)
    .join('\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The ports of this computer's own addresses that it names, first named first. */
export function portsIn(text: string): number[] {
  const all = [...text.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/g)].map((m) => Number(m[1]))
  return [...new Set(all)].filter((p) => p > 0 && p < 65536).slice(0, 6)
}

// ---- on the computer ------------------------------------------------------------

/** Names and helpers each script starts with. `going`: the first process of each of its terminals, while it runs. */
const head = (session: string) => `N=${session}; b="$HOME/.cache/nodaro/runs"; f="$b/$N"
T() { command -v tmux >/dev/null 2>&1; }
going() {
  if T && tmux has-session -t "=$N" 2>/dev/null; then tmux list-panes -s -t "=$N" -F '#{pane_pid}' 2>/dev/null; return; fi
  p=$(cat "$f.pid" 2>/dev/null); [ -n "$p" ] && kill -0 "$p" 2>/dev/null || return 0
  case "$(ps -o command= -p "$p" 2>/dev/null)" in ''|*"$N"*) echo "$p";; esac
}
stop() {
  g=$(going); [ -n "$g" ] || return 0
  # everything it started, also what made a process group of its own
  all=$(ps -A -o pid=,ppid= 2>/dev/null | awk -v roots="$(echo $g)" '{k[$2]=k[$2]" "$1} function w(p,a,n,i){print p; n=split(k[p],a," "); for(i=1;i<=n;i++) w(a[i])} END{m=split(roots,r," "); for(j=1;j<=m;j++) w(r[j])}')
  # a Windows PC: Git Bash's ps and kill don't see what node or python start there
  if command -v taskkill >/dev/null 2>&1; then for p in $g; do w=$(ps -p "$p" 2>/dev/null | awk 'NR>1{print $4}'); taskkill //T //F //PID "\${w:-$p}" >/dev/null 2>&1; done; fi
  for p in $g; do kill -TERM -- "-$p" 2>/dev/null; done
  for p in $all $g; do kill -TERM "$p" 2>/dev/null; done
  i=0; while [ $i -lt 20 ]; do left=; for p in $all $g; do kill -0 "$p" 2>/dev/null && left=1; done; [ -n "$left" ] || break; sleep 0.25; i=$((i+1)); done
  for p in $g; do kill -KILL -- "-$p" 2>/dev/null; done
  for p in $all; do kill -KILL "$p" 2>/dev/null; done
  T && tmux kill-session -t "=$N" 2>/dev/null
  rm -f "$f.pid"; return 0
}
`

/** What runs in its terminal. */
export function runInner(o: { dir: string; command: string; pull: boolean; machine: boolean }): string {
  return [
    o.machine ? OTHER_MACHINE : '',
    // Claude's sign-in is nothing to the project
    'unset CLAUDE_CODE_OAUTH_TOKEN',
    // what's usually added only for a shell you type in
    'export PATH="$PATH:$HOME/.local/bin:$HOME/.volta/bin:$HOME/.bun/bin:$HOME/.deno/bin:$HOME/.cargo/bin:/usr/local/go/bin"',
    'command -v node >/dev/null 2>&1 || { [ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"; }',
    // no browser is opened on that computer
    'export BROWSER=none',
    // its log is being kept from here on
    'f="$1"; n=0; while [ ! -e "$f.go" ] && [ "$n" -lt 50 ]; do sleep 0.1; n=$((n+1)); done',
    `cd ${sh(o.dir)} || { echo 3 > "$f.code"; exit 3; }`,
    o.pull ? `echo '▶ git pull'; ( ${PULL} ); [ $? = 0 ] || echo '⚠ Couldn’t get the latest from git: running what’s here.'` : '',
    `printf '%s\\n' ${sh(`▶ ${o.command}`)}`,
    `bash -c ${sh(o.command)}`,
    'c=$?; echo; echo "— Ended (exit $c)."; echo "$c" > "$f.code"; sleep 0.5; exit "$c"',
  ]
    .filter(Boolean)
    .join('\n')
}

export function startScript(session: string, o: { dir: string; command: string; pull: boolean; machine: boolean }): string {
  return `${head(session)}cd ${sh(o.dir)} 2>/dev/null || exit 3
stop
# readable only by the user; in a shell of its own, as tmux and the project would take this umask over
( umask 077; mkdir -p "$b" && rm -f "$f.code" "$f.go" "$f.pid" "$f.log" "$f.sh" && : > "$f.log" && printf '%s\\n' ${sh(runInner(o))} > "$f.sh" ) || exit 4
if T; then
  env -u CODEX_HOME tmux new-session -d -s "$N" -c ${sh(o.dir)} -x 200 -y 50 "bash -l '$f.sh' '$f'" || exit 4
  tmux set-option -q -t "=$N" mouse on 2>/dev/null
  tmux pipe-pane -t "=$N:" -o "cat >> '$f.log'" 2>/dev/null
  : > "$f.go"
else
  : > "$f.go"; set -m
  nohup bash -l "$f.sh" "$f" >> "$f.log" 2>&1 </dev/null & echo $! > "$f.pid"
fi
exit 0`
}

export const stopScript = (session: string) => `${head(session)}stop; exit 0`

const LOG_MAX = 8 * 1024 * 1024
export const statusScript = (session: string) => `${head(session)}if [ -n "$(going)" ]; then echo running; elif [ -f "$f.code" ]; then echo "ended $(cat "$f.code")"; elif [ -f "$f.log" ]; then echo stopped; else echo none; fi
[ -f "$f.log" ] || exit 0
# a log that got long keeps its end (what writes to it only ever adds)
if [ "$(wc -c < "$f.log")" -gt ${LOG_MAX} ]; then ( umask 077; tail -c 500000 "$f.log" > "$f.cut" ) && cat "$f.cut" > "$f.log"; rm -f "$f.cut"; fi
echo '@@start'; head -c 60000 "$f.log"; echo; echo '@@end'; tail -c 8000 "$f.log"; exit 0`

/** Its terminal tab: its tmux session, or its log as it's written; when it isn't running, what it showed. */
export function tabCommand(session: string, machine: boolean): string {
  return `bash -lc ${sh(`${machine ? OTHER_MACHINE : ''}${head(session)}if T && tmux has-session -t "=$N" 2>/dev/null; then exec tmux attach-session -t "=$N" \\; set-option -q mouse on; fi
[ -f "$f.log" ] && if [ -n "$(going)" ]; then tail -n +1 -f "$f.log" & t=$!; trap 'kill $t 2>/dev/null' INT; while [ -n "$(going)" ] && kill -0 $t 2>/dev/null; do sleep 1; done; sleep 1; kill $t 2>/dev/null; else cat "$f.log"; fi
[ -n "$(going)" ] || { echo; echo '— Not running. Start it in the Preview tab.'; }; exit 0`)}`
}

// ---- the runs of projects ---------------------------------------------------------

export interface RunsCtx {
  projects: Pick<Projects, 'get' | 'list' | 'place' | 'setRun'>
  /** why a port may not be previewed (Nodaro's own…), or null */
  refusePort: (port: number, machineId: string | null) => string | null
}

export class Runs {
  /** starting and stopping one project's run, one after another */
  private turns = new Map<string, Promise<unknown>>()
  /** projects with no port saved: the one this run's output named */
  private named = new Map<string, number>()

  constructor(private ctx: RunsCtx) {}

  private inTurn<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.turns.get(id) ?? Promise.resolve()).catch(() => {}).then(fn)
    this.turns.set(id, next)
    void next.catch(() => {}).finally(() => this.turns.get(id) === next && this.turns.delete(id))
    return next
  }

  private config(id: string): RunConfig {
    const run = this.ctx.projects.get(id).run
    if (!run) throw new ProjectError(409, 'Say how to run this project first.')
    return run
  }

  async suggest(id: string, where: string | null, dir: string): Promise<{ dir: string; suggestions: RunSuggestion[] }> {
    const at = await this.ctx.projects.place(id, where, dir)
    const r = await at.ssh.exec(
      `cd ${sh(at.dir)} 2>/dev/null || exit 3; echo '@@files'; ls -1A | head -n 500; echo '@@pkg'; head -c 200000 package.json 2>/dev/null; echo; echo '@@make'; head -c 100000 Makefile 2>/dev/null; echo; echo '@@html'; for d in . public dist build docs www; do [ -f "$d/index.html" ] && echo "$d"; done; exit 0`,
      { timeoutMs: 20_000 },
    )
    if (r.code === 3) throw new ProjectError(404, `There’s no folder ${at.dir} on ${at.name}.`)
    const m = /@@files\n([\s\S]*?)\n?@@pkg\n([\s\S]*)\n@@make\n([\s\S]*)\n@@html\n([\s\S]*)$/.exec(r.stdout)
    if (!m) throw new ProjectError(502, `Couldn’t look at ${at.dir} on ${at.name}.`)
    const base = dir.trim().replace(/\/+$/, '')
    const html = m[4].split('\n').filter(Boolean).map((d) => (d === '.' ? '' : d))
    const suggestions = suggestRuns({ files: m[1].split('\n'), pkg: m[2].trim(), makefile: m[3], html })
    // (a folder inside the one asked about)
    return { dir: at.dir, suggestions: suggestions.map((s) => ({ ...s, dir: s.dir ? (base ? `${base}/${s.dir}` : where === null ? s.dir : `${at.dir}/${s.dir}`) : dir.trim() })) }
  }

  /** Save how it's run. What runs now is stopped when that changed (the answer says when it couldn't be). */
  async save(id: string, o: Partial<Record<keyof RunConfig, unknown>>): Promise<string[]> {
    const kind = o.kind === 'files' ? 'files' : 'command'
    const command = String(o.command ?? '').trim()
    if (kind === 'command' && !command) throw new ProjectError(400, 'Give the command that runs it, like npm run dev.')
    if (command.length > 2000) throw new ProjectError(400, 'That command is too long: put it in a script and run that.')
    const given = o.port === null || o.port === undefined || o.port === '' ? null : Number(o.port)
    if (given !== null && !(Number.isInteger(given) && given > 0 && given < 65536)) throw new ProjectError(400, 'The port is a number from 1 to 65535. Leave it empty to use the one its output names.')
    const next: RunConfig = { kind, command: kind === 'command' ? command : '', port: kind === 'command' ? given : null, where: o.where ? String(o.where) : null, dir: String(o.dir ?? '').trim().slice(0, 1000), pull: kind === 'command' && o.pull === true }
    const at = await this.ctx.projects.place(id, next.where, next.dir)
    const no = next.port === null ? null : this.ctx.refusePort(next.port, at.machineId)
    if (no) throw new ProjectError(400, no)
    const there = await at.ssh.stat(at.dir)
    if (!there?.dir) throw new ProjectError(404, `There’s no folder ${at.dir} on ${at.name}. Put a copy of the project there first, or choose its folder.`)
    return this.inTurn(id, async () => {
      const old = this.ctx.projects.get(id).run
      const said: string[] = []
      if (old?.kind === 'command' && (['kind', 'command', 'where', 'dir'] as const).some((k) => old[k] !== next[k])) {
        try {
          await this.halt(id, old)
        } catch (e) {
          said.push(`Couldn’t stop what ran before: ${(e as Error).message} It may still be running there.`)
        }
      }
      this.named.delete(id)
      this.ctx.projects.setRun(id, next)
      return said
    })
  }

  start(id: string): Promise<void> {
    return this.inTurn(id, async () => {
      const run = this.config(id)
      if (run.kind === 'files') return
      this.named.delete(id)
      const at = await this.ctx.projects.place(id, run.where, run.dir)
      const r = await at.ssh.exec(startScript(sessionOf(id), { dir: at.dir, command: run.command, pull: run.pull, machine: Boolean(at.machineId) }), { timeoutMs: 45_000 })
      if (r.code === 3) throw new ProjectError(404, `${at.dir} doesn’t exist on ${at.name} any more.`)
      if (r.code !== 0) throw new ProjectError(502, `Couldn’t start it on ${at.name}: ${r.stderr.trim().split('\n').pop()?.slice(0, 300) || `exit ${r.code}`}`)
    })
  }

  stop(id: string): Promise<void> {
    return this.inTurn(id, () => this.halt(id, this.config(id)))
  }

  private async halt(id: string, run: RunConfig) {
    if (run.kind === 'files') return
    const at = await this.ctx.projects.place(id, run.where, run.dir)
    const r = await at.ssh.exec(stopScript(sessionOf(id)), { timeoutMs: 45_000 })
    if (r.code !== 0) throw new ProjectError(502, `Couldn’t stop it on ${at.name}.`)
  }

  /** Get the latest from git in the folder it runs from. */
  async pull(id: string): Promise<string> {
    const run = this.config(id)
    const at = await this.ctx.projects.place(id, run.where, run.dir)
    const r = await at.ssh.exec(`cd ${sh(at.dir)} || exit 3; ${PULL}`, { timeoutMs: 90_000 })
    const said = (r.stdout + r.stderr).trim()
    if (r.code !== 0) throw new ProjectError(409, authFailed(said) ? `Git on ${at.name} isn’t signed in to the repository.` : `Couldn’t get the latest on ${at.name}: ${said.split('\n').slice(-3).join(' ').slice(0, 400) || 'git failed'}`)
    return said.split('\n').pop() || 'Up to date.'
  }

  async status(id: string): Promise<RunStatus> {
    const none: RunStatus = { state: 'none', code: null, log: '', port: null, ports: [], answering: false, error: null }
    const run = this.ctx.projects.get(id).run
    if (!run) return none
    try {
      const at = await this.ctx.projects.place(id, run.where, run.dir)
      if (run.kind === 'files') return { ...none, answering: Boolean((await at.ssh.stat(at.dir))?.dir) }
      const r = await at.ssh.exec(statusScript(sessionOf(id)), { timeoutMs: 20_000 })
      const [state, code] = r.stdout.split('\n')[0].trim().split(' ')
      const m = /@@start\n([\s\S]*)\n@@end\n([\s\S]*)$/.exec(r.stdout)
      const ports = portsIn(plainLog(m?.[1] ?? '')).filter((p) => !this.ctx.refusePort(p, at.machineId))
      // no port given: the one it says it's on, for this run (another run may name another)
      if (run.port === null && state === 'running' && ports.length) this.named.set(id, ports[0])
      const port = run.port ?? this.named.get(id) ?? null
      const known = (['running', 'ended', 'stopped', 'none'] as const).find((s) => s === state) ?? 'unknown'
      return { state: known, code: known === 'ended' ? Number(code) || 0 : null, log: plainLog(m?.[2] ?? '').slice(-6000), port, ports, answering: known === 'running' && port !== null && (await answers(at.ssh, port)), error: null }
    } catch (e) {
      return { ...none, state: 'unknown', error: (e as Error).message }
    }
  }

  /** Its terminal tab, on the computer it runs on. */
  async terminal(id: string): Promise<{ command: string; name: string; machineId: string | null }> {
    const run = this.config(id)
    const at = await this.ctx.projects.place(id, run.where, run.dir)
    return { command: tabCommand(sessionOf(id), Boolean(at.machineId)), name: sessionOf(id), machineId: at.machineId }
  }

  /** What the preview address shows for a project (previewServer.ts). */
  async target(id: string): Promise<PreviewTarget | null> {
    const p = this.ctx.projects.list().find((x) => x.id === id)
    if (!p?.run) return null
    const at = await this.ctx.projects.place(id, p.run.where, p.run.dir)
    if (p.run.kind === 'files') return { kind: 'files', ssh: at.ssh, root: at.dir, windows: at.windows, where: at.name }
    // (after a restart of Nodaro: its output is asked again)
    const port = p.run.port ?? this.named.get(id) ?? (await this.status(id)).port
    if (port === null || this.ctx.refusePort(port, at.machineId)) return null
    return { kind: 'port', ssh: at.ssh, port, where: at.name }
  }

  /**
   * Before a project moves to another computer: what it runs on its own one would be left behind there, out of
   * reach. The answer stops it, once the move is done, and says so when it couldn't.
   */
  async leaving(id: string): Promise<() => Promise<string | null>> {
    const p = this.ctx.projects.get(id)
    const run = p.run
    if (run?.kind !== 'command' || run.where !== null) return async () => null
    const from = p.machineId ?? null
    const at = await this.ctx.projects.place(id, null, '').catch(() => null)
    return async () => {
      if ((this.ctx.projects.get(id).machineId ?? null) === from) return null
      this.named.delete(id)
      const r = await at?.ssh.exec(stopScript(sessionOf(id)), { timeoutMs: 45_000 }).catch(() => null)
      return r?.code === 0 ? null : '⚠ Couldn’t stop what the project runs on its old computer: if it was running, it still is.'
    }
  }

  /** A project being forgotten: what it runs ends (as far as its computer can be reached). */
  async forget(id: string): Promise<void> {
    if (this.ctx.projects.get(id).run) await this.stop(id).catch(() => {})
  }
}

async function answers(ssh: UserSsh, port: number): Promise<boolean> {
  try {
    const s = await ssh.forward(port)
    s.on('error', () => {})
    s.destroy()
    return true
  } catch {
    return false
  }
}
