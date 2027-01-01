import { useState } from 'react'
import { Check, Circle, Copy, EyeOff, RotateCw, X } from 'lucide-react'
import { useWorkspace } from '../../lib/workspace'
import { hideWorkspace } from '../../lib/terminal'
import { settings } from '../../lib/settings'
import { canUpgradeHere, upgradeToHttps } from '../../lib/secureConnect'

/**
 * What the workspace needs, ticked off: the server's answer to
 * GET /api/workspace/check (workspaceCheck.ts), with the command for
 * each missing piece and the guide that explains it.
 */

export interface WorkspaceCheck {
  docker: boolean
  enabled: boolean
  ready: boolean
  user: string | null
  secure: boolean
  sshError: string | null
  tools: { tmux: boolean; git: boolean; claude: boolean; codex?: boolean; gh: boolean; ghSignedIn: boolean } | null
}

/** Can the workspace open at all (the rest is nice to have)? */
export const usable = (c: WorkspaceCheck) => !c.docker && c.enabled && c.ready && c.secure && !c.sshError

interface Item {
  done: boolean
  title: string
  why?: string
  /** run this (on the server, or in a terminal tab) */
  command?: string
  /** a guide in the Nodaro Setup notes */
  guide?: string
  optional?: boolean
  /** the app can do it right here: a button */
  fix?: { label: string; run: () => Promise<boolean> }
}

export function items(c: WorkspaceCheck): Item[] {
  const user = c.user ?? '<your user>'
  if (c.docker)
    return [
      {
        done: false,
        title: 'Nodaro runs in Docker: the workspace needs the plain Linux install',
        why: 'The terminal and the workspace log in to the machine itself over SSH, which a container can’t do. Your notes can move over: see “Install the server”, option A.',
        guide: 'Install the server',
      },
    ]
  const t = c.tools
  return [
    {
      done: c.enabled && c.ready,
      title: 'The terminal is set up on the server',
      why: 'The workspace works through it: it logs in as a user of yours, with its own password. This command does the rest too: it makes the user, installs the SSH server and the tools below, and restarts Nodaro, asking first.',
      command: `sudo nodaro-server terminal-setup ${c.user ?? 'yourname'}`,
      guide: 'Terminal in the app',
    },
    {
      done: c.secure,
      title: 'This device connects over HTTPS',
      ...(canUpgradeHere() && /^http:\/\//i.test(settings.get().serverUrl)
        ? {
            why: 'The terminal opens only over HTTPS. This app can switch itself over and trust your server’s own certificate: no profile to install. If the server has no certificate yet, run this on it first:',
            fix: { label: 'Switch this device to HTTPS', run: () => upgradeToHttps() },
          }
        : { why: 'The terminal opens only over HTTPS. Make a certificate on the server, then change the address in Settings › Sync to https://…:8443.' }),
      command: 'sudo nodaro-server https-setup',
      guide: 'HTTPS with a private certificate',
    },
    ...(c.ready
      ? [
          {
            done: !c.sshError && !!t,
            title: `The server can log in as ${user}`,
            why: c.sshError ? `It couldn’t: ${c.sshError}. Is the SSH server running?` : undefined,
            command: 'sudo systemctl enable --now ssh',
            guide: 'Terminal in the app',
          },
          {
            done: !!t?.tmux,
            title: 'tmux, so terminal tabs keep running',
            why: 'Without it, a terminal tab ends when the app closes.',
            command: 'sudo apt install -y tmux',
            optional: true,
          },
          { done: !!t?.git, title: 'git', command: 'sudo apt install -y git', optional: true },
          {
            done: !!t?.claude || !!t?.codex,
            title: `Claude Code or Codex, for ${user}`,
            why: 'The AI that works on your projects. This installs Claude Code: run it in a terminal tab, start claude once to sign in, then choose “Connect AI to its notes again” in a project’s menu. To use Codex (ChatGPT) instead, skip this: choose Codex as you make the project, and Nodaro offers to install it and sign it in.',
            command: 'curl -fsSL https://claude.ai/install.sh | bash',
            optional: true,
          },
          {
            done: !!t?.gh && t.ghSignedIn,
            title: 'GitHub’s gh, signed in',
            why: 'To clone private repositories by name and see pull requests.',
            command: t?.gh ? 'gh auth login' : 'sudo apt install -y gh && gh auth login',
            optional: true,
          },
        ]
      : []),
  ]
}

export function Setup({ check, onRecheck, onOpenGuide, onClose, compact }: { check: WorkspaceCheck; onRecheck: () => void; onOpenGuide: (title: string) => void; onClose?: () => void; compact?: boolean }) {
  const ws = useWorkspace()
  const [copied, setCopied] = useState<string | null>(null)
  const [fixing, setFixing] = useState(false)
  const list = items(check).filter((i) => !compact || !i.done)
  const guideExists = (title: string) => ws.notes.some((n) => !n.trashedAt && n.title === title)
  if (compact && !list.length) return null
  return (
    <div className={`ws-setup${compact ? ' compact' : ''}`}>
      {!compact && (
        <>
          <h3>Set up the workspace</h3>
          <p className="hint">
            Your projects’ code, terminals that keep running, git and notes in one place, with your AI connected to your notes. It needs a few things on your server first. Do the steps
            in order, then check again.
          </p>
        </>
      )}
      {compact && <p className="hint">Nice to have, on the server:</p>}
      <ol>
        {list.map((i) => (
          <li key={i.title} className={i.done ? 'done' : undefined}>
            <span className="ws-setup-mark">{i.done ? <Check size={16} /> : <Circle size={16} />}</span>
            <div>
              <strong>{i.title}</strong>
              {i.optional && !i.done && <small> (optional)</small>}
              {!i.done && i.why && <p>{i.why}</p>}
              {!i.done && i.fix && (
                <button className="primary ws-setup-fix" disabled={fixing} onClick={() => (setFixing(true), void i.fix!.run().then((ok) => (setFixing(false), ok && onRecheck())))}>
                  {fixing ? 'Switching…' : i.fix.label}
                </button>
              )}
              {!i.done && i.command && (
                <div className="ws-setup-cmd">
                  <code>{i.command}</code>
                  <button
                    className="icon"
                    onClick={() => void navigator.clipboard.writeText(i.command!).then(() => (setCopied(i.command!), setTimeout(() => setCopied(null), 1500)))}
                    aria-label="Copy the command"
                    title="Copy"
                  >
                    {copied === i.command ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </div>
              )}
              {!i.done && i.guide && guideExists(i.guide) && (
                <button className="text ws-setup-guide" onClick={() => onOpenGuide(i.guide!)}>
                  Open the guide “{i.guide}”
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
      <div className="row">
        <button onClick={onRecheck}>
          <RotateCw size={14} /> Check again
        </button>
        {!compact && guideExists('Workspace') && (
          <button className="text" onClick={() => onOpenGuide('Workspace')}>
            The workspace guide
          </button>
        )}
        {!compact && !usable(check) && (
          <button className="text" onClick={() => (hideWorkspace(true), onClose?.())} title="It leaves the sidebar, menus and ⌘K – Settings › General › Features turns it on again">
            <EyeOff size={14} /> Turn the workspace off
          </button>
        )}
        {compact && onClose && (
          <button className="text" onClick={onClose}>
            <X size={14} /> Not now
          </button>
        )}
      </div>
    </div>
  )
}
