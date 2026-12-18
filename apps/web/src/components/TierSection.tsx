import { useEffect, useState } from 'react'
import { Check, Cloud, CloudDownload, CloudUpload, Copy, HardDrive, Home, Server } from 'lucide-react'
import { settings, useSettings } from '../lib/settings'
import { TIERS, currentTier, icloudPossible, type Tier } from '../lib/tier'
import { useStore } from '../lib/store'
import { KEEP, backupNow, checkIcloud, icloud, listBackups, restoreFromIcloud, type ICloudBackup } from '../lib/icloudBackup'

const ICONS: Record<Tier, typeof HardDrive> = { device: HardDrive, icloud: Cloud, server: Server }

/**
 * Settings › Sync & devices, at the top: which of the three tiers this device is on (this device only, iCloud,
 * your own server), what each one gives, and a guide to set up your own server at home or on a cloud VPS.
 */
export function TierSection() {
  const s = useSettings((x) => x)
  const tier = currentTier(s)
  return (
    <section className="tier-section">
      <h3>Where your notes are kept</h3>
      <ol className="tier-steps">
        {TIERS.map((t) => {
          const Icon = ICONS[t.id]
          const here = t.id === tier
          const soon = false
          return (
            <li key={t.id} className={`tier-card${here ? ' here' : ''}${soon ? ' soon' : ''}`} aria-current={here ? 'true' : undefined}>
              <div className="tier-card-head">
                <Icon size={18} />
                <strong>{t.name}</strong>
                {here ? <span className="tier-tag here">You’re here</span> : soon ? <span className="tier-tag">Coming soon</span> : null}
              </div>
              <ul>
                {t.gives.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
              <div className="hint">{t.id === 'icloud' && !icloudPossible() ? 'In the iPhone/iPad app' : t.needs}</div>
            </li>
          )
        })}
      </ol>
      {icloudPossible() && tier !== 'server' && <IcloudBackupPanel />}
      {tier === 'device' && (
        <p className="hint">
          Your notes are only on this device. Back them up now and then with <strong>Sharing &amp; backups › Export everything</strong>, or set up your own server below
          to sync and back up by itself.
        </p>
      )}
      <ServerGuide open={tier !== 'server'} />
    </section>
  )
}

const when = (t: number) => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000)
  const time = new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return days === 0 ? `today at ${time}` : days === 1 ? `yesterday at ${time}` : new Date(t).toLocaleDateString()
}
const size = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)

/** Tier 1 in the iOS app: the daily backup to iCloud Drive, Back up now, and Restore from iCloud. */
function IcloudBackupPanel() {
  const on = useSettings((x) => Boolean(x.icloudBackup))
  const st = useStore(icloud, (x) => x)
  const [backups, setBackups] = useState<ICloudBackup[] | null>(null)
  const [restoreOpen, setRestoreOpen] = useState(false)
  useEffect(() => void checkIcloud(), [])
  const loadBackups = () => void listBackups().then(setBackups, () => setBackups([]))
  const unavailable =
    st.available === false &&
    (st.reason === 'signed-out'
      ? 'Sign in to iCloud with iCloud Drive on (Settings › your name › iCloud) to back up there.'
      : st.reason === 'not-built'
        ? 'This build of the app doesn’t have iCloud backups yet: update the app.'
        : 'iCloud Drive isn’t available to Reconnotes. Check Settings › your name › iCloud › iCloud Drive, and that Reconnotes is allowed.')
  return (
    <div className="icloud-backup">
      <label className="row">
        <input type="checkbox" checked={on} disabled={st.available === false} onChange={(e) => (settings.set({ icloudBackup: e.target.checked }), e.target.checked && void backupNow())} />
        <span>
          <strong>Back up to iCloud Drive every day</strong>
          <span className="hint"> Files › iCloud Drive › Reconnotes › Backups. The last {KEEP} days are kept.</span>
        </span>
      </label>
      {unavailable ? (
        <p className="hint">{unavailable}</p>
      ) : (
        <>
          <p className="hint">{st.last ? `Last backed up ${when(st.last)}.` : 'Not backed up to iCloud from this device yet.'}</p>
          <div className="row">
            <button type="button" disabled={Boolean(st.busy) || !st.available} onClick={() => void backupNow()}>
              <CloudUpload size={16} /> Back up now
            </button>
            <button type="button" disabled={Boolean(st.busy) || !st.available} onClick={() => (setRestoreOpen(!restoreOpen), !restoreOpen && loadBackups())}>
              <CloudDownload size={16} /> Restore from iCloud…
            </button>
          </div>
          {restoreOpen && (
            <div className="icloud-restore">
              <p className="hint">Restoring merges the backup into what’s here: nothing is duplicated, and notes made since stay.</p>
              {backups === null ? (
                <p className="hint">Looking in iCloud Drive…</p>
              ) : !backups.length ? (
                <p className="hint">No backups in iCloud Drive yet.</p>
              ) : (
                <ul>
                  {backups.map((b) => (
                    <li key={b.name}>
                      <span>
                        {b.name.replace(/^Reconnotes |\.zip$/g, '')} <span className="hint">· {size(b.size)}{b.downloaded ? '' : ' · in iCloud'}</span>
                      </span>
                      <button type="button" disabled={Boolean(st.busy)} onClick={() => void restoreFromIcloud(b.name).catch(() => {})}>
                        Restore
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
      {st.message && <p className="hint">{st.message}</p>}
    </div>
  )
}

/** A command to copy, with a button that copies it. */
function Cmd({ children }: { children: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="guide-cmd">
      <pre>{children}</pre>
      <button
        type="button"
        className="icon"
        aria-label="Copy"
        title="Copy"
        onClick={() => {
          void navigator.clipboard?.writeText(children).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
        }}
      >
        {done ? <Check size={15} /> : <Copy size={15} />}
      </button>
    </div>
  )
}

const REPO = 'https://github.com/seastwood/reconnotes'

const INSTALL = `git clone ${REPO}.git
cd reconnotes
cp apps/server/.env.example .env
sed -i "s/^RECON_TOKEN=.*/RECON_TOKEN=$(openssl rand -hex 24)/" .env
grep RECON_TOKEN .env        # your access token: keep it for step 4
docker compose up -d`

type Where = 'home' | 'vps'

/** Setting up your own server, step by step: on a computer at home, or on a small cloud server (VPS). */
export function ServerGuide({ open }: { open: boolean }) {
  const [where, setWhere] = useState<Where>('home')
  return (
    <details className="server-guide" open={open}>
      <summary>Set up your own server</summary>
      <p className="hint">
        A Reconnotes server is one program, in Docker or on Linux. It keeps the master copy of your notes. Your devices still work offline and sync when they reach it. About
        20 minutes.
      </p>
      <div className="guide-where" role="tablist" aria-label="Where it runs">
        <button role="tab" aria-selected={where === 'home'} className={where === 'home' ? 'on' : ''} onClick={() => setWhere('home')}>
          <Home size={16} /> At home
        </button>
        <button role="tab" aria-selected={where === 'vps'} className={where === 'vps' ? 'on' : ''} onClick={() => setWhere('vps')}>
          <Cloud size={16} /> Cloud server (VPS)
        </button>
      </div>
      {where === 'home' ? <HomeSteps /> : <VpsSteps />}
      <p className="hint">
        More detail (systemd instead of Docker, HTTPS with your own domain, AI agents, the Workspace): the <a href={`${REPO}/tree/main/docs/setup`} target="_blank" rel="noreferrer">setup guides</a>. A
        server also adds them as notes in a <strong>Reconnotes Setup</strong> folder.
      </p>
    </details>
  )
}

function HomeSteps() {
  return (
    <ol className="guide-steps">
      <li>
        <strong>A computer that stays on.</strong> An old PC or laptop, a mini PC, a NAS that runs Docker, or a Raspberry Pi 4/5 with 4 GB or more. Linux is easiest. Free,
        and your notes never leave home. For the AI features on your own hardware, a computer with a graphics card can also run Ollama.
      </li>
      <li>
        <strong>Install Docker and Reconnotes.</strong> In a terminal on that computer:
        <Cmd>{'curl -fsSL https://get.docker.com | sudo sh'}</Cmd>
        <Cmd>{INSTALL}</Cmd>
        Then open <code>http://&lt;its address&gt;:8787</code> from another device on your Wi-Fi to check it’s up. (<code>hostname -I</code> shows the address.)
      </li>
      <li>
        <strong>Reach it away from home.</strong> Easiest: <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">Tailscale</a>, free for personal use. Install it on the server and
        on your phone and iPad, sign in to the same account on each, then on the server:
        <Cmd>{'sudo tailscale serve --bg 8787'}</Cmd>
        Your server’s address is then <code>https://&lt;machine&gt;.&lt;tailnet&gt;.ts.net</code> (it’s shown when you run the command). Nothing is opened to the internet.
      </li>
      <li>
        <strong>Connect this device.</strong> Under <strong>Sync server</strong> below, enter the address and the access token, then <strong>Test connection</strong> and{' '}
        <strong>Save &amp; connect</strong>. Do the same on each device. Notes you have on a device without a server: export them there first (Export everything), then import the zip
        once you’re connected.
      </li>
    </ol>
  )
}

function VpsSteps() {
  return (
    <ol className="guide-steps">
      <li>
        <strong>Rent a small Linux server.</strong> 1–2 GB of memory is plenty, about $5 a month (Hetzner, DigitalOcean, Linode, Vultr…). Choose Ubuntu 24.04 and add your SSH key.
        No home computer needed, and it’s always on. For the AI features, put an Anthropic API key in .env (ANTHROPIC_API_KEY), as these servers have no graphics card.
      </li>
      <li>
        <strong>Install Docker and Reconnotes.</strong> Log in with <code>ssh root@&lt;its address&gt;</code>, then:
        <Cmd>{'curl -fsSL https://get.docker.com | sh'}</Cmd>
        <Cmd>{INSTALL}</Cmd>
      </li>
      <li>
        <strong>Keep it private, with HTTPS.</strong> Your notes are on the internet now, so don’t leave port 8787 open. Two ways:
        <ul>
          <li>
            <strong>Tailscale</strong> (simplest, nothing public): install it there and on your devices, then <code>tailscale serve --bg 8787</code>, and close the ports: in{' '}
            <code>docker-compose.yml</code> put <code>127.0.0.1:</code> in front of each one under <code>ports</code> (<code>"8787:8787"</code> becomes <code>"127.0.0.1:8787:8787"</code>, and the same for 8790 and 8443),
            then run <code>docker compose up -d</code> again.
          </li>
          <li>
            <strong>Your own domain</strong>: point a name (say <code>notes.example.com</code>) at the server, make the same <code>127.0.0.1</code> change, and put{' '}
            <a href="https://caddyserver.com/docs/install" target="_blank" rel="noreferrer">Caddy</a> in front. It gets the certificate by itself. In <code>/etc/caddy/Caddyfile</code>:
            <Cmd>{'notes.example.com {\n  reverse_proxy localhost:8787\n}'}</Cmd>
            Then <code>sudo systemctl reload caddy</code>. Docker’s ports skip the <code>ufw</code> firewall, which is why the <code>127.0.0.1</code> change matters.
          </li>
        </ul>
      </li>
      <li>
        <strong>Connect this device.</strong> Under <strong>Sync server</strong> below, enter <code>https://…</code> and the access token, then <strong>Test connection</strong> and{' '}
        <strong>Save &amp; connect</strong>. Do the same on each device.
      </li>
      <li>
        <strong>Backups.</strong> The server backs up its own disk every 24 hours. Turn on an offsite copy (encrypted) in <strong>Sharing &amp; backups</strong>, in case the VPS is ever lost.
      </li>
    </ol>
  )
}
