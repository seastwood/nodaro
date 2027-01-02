import { useEffect, useState, type FormEvent } from 'react'
import { Archive, Check, Loader2, Plus, Search } from 'lucide-react'
import { api } from '../lib/api'
import { navigateToNote } from '../lib/jobs'
import { archiveNotes } from '../lib/noteActions'
import { decideIdea, ideaText, replacesWords, type SkillIdea } from '../lib/skillIdeas'

interface Mine {
  skills: { id: string; title: string; summary: string; used?: { times: number; last: number; by: string } | null; madeBy?: string | null; /** not used for a long time */ unused?: boolean }[]
  /** suggested by AI, waiting for your yes or no */
  ideas?: SkillIdea[]
  /** how many of them AI apps hear about as they connect */
  announced: number
  /** AI saves skills by itself (a server that's older than the app doesn't say) */
  auto?: boolean
}
interface Found {
  key: string
  repo: string
  left: number
  skills: { path: string; name: string; description: string; files: number }[]
}

const IDEAS = ['anthropics/skills', 'obra/superpowers', 'affaan-m/ECC']
const SHOWN = 50

/** "Used 3 times, last on Jan 2 by Claude Opus – Nodaro" */
function usedLine(s: Mine['skills'][number]): string {
  if (s.used === undefined) return ''
  const day = s.used && new Date(s.used.last).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return [s.madeBy && `Written by ${s.madeBy}`, s.used ? `Used ${s.used.times === 1 ? 'once' : `${s.used.times} times`}, last on ${day} by ${s.used.by}` : 'Not used yet'].filter(Boolean).join(' · ')
}

/** Settings › AI agents › Skills: the ways of working your AI knows, and adding more from GitHub (the server's skillImport.ts). */
export function SkillsSection({ onLeave }: { onLeave: () => void }) {
  const [mine, setMine] = useState<Mine | null>(null)
  const [address, setAddress] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState<{ path: string; text: string } | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    // (a server that's older than the app doesn't have it)
    void api<Mine>('GET', '/api/skills').then(setMine, () => {})
  }, [])
  if (!mine) return null

  const run = async (what: string, work: () => Promise<void>) => {
    if (busy) return
    setBusy(what)
    setError('')
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  const look = (url: string) =>
    void run('look', async () => {
      const f = await api<Found>('POST', '/api/skills/look', { url })
      setFound(f)
      setFilter('')
      setOpen(null)
    })
  const read = (path: string) => {
    if (open?.path === path) return setOpen(null)
    void run(path, async () => {
      const { text } = await api<{ text: string }>('POST', '/api/skills/read', { key: found!.key, path })
      setOpen({ path, text })
    })
  }
  const add = (path: string) =>
    void run('add', async () => {
      await api('POST', '/api/skills/add', { key: found!.key, path })
      setOpen(null)
      setMine(await api<Mine>('GET', '/api/skills'))
    })
  const decide = (id: string, yes: boolean) =>
    void run(`idea:${id}`, async () => {
      try {
        await decideIdea(id, yes)
      } finally {
        // (also when it was decided on another device meanwhile)
        setMine(await api<Mine>('GET', '/api/skills'))
      }
    })
  const unused = mine.skills.filter((s) => s.unused)
  const have = new Set(mine.skills.map((s) => s.title.trim().toLowerCase()))
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (found?.skills ?? []).filter((s) => words.every((w) => `${s.name} ${s.description}`.toLowerCase().includes(w)))

  return (
    <div className="skills">
      <p className="hint">
        A skill is a note that tells AI how to do one kind of work. AI sees only its name and first line, and reads the rest when the work calls for it. The to-do then says which skill was used.
        Write your own in a folder called “Skills”, or add one from GitHub. To stop using one, delete its note or move it out of that folder.
      </p>
      {mine.auto !== undefined && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={mine.auto}
              disabled={Boolean(busy)}
              onChange={(e) => {
                const on = e.target.checked
                void run('auto', async () => {
                  const { auto } = await api<{ auto: boolean }>('PUT', '/api/skills/auto', { on })
                  setMine((m) => m && { ...m, auto })
                })
              }}
            />{' '}
            Let AI save skills by itself
          </label>
          <p className="hint">When AI works out a way of doing something that will come up again, it keeps the steps as a skill in that project’s “Skills” folder. For a skill you wrote or edited, it only suggests a better version. With this off, it suggests new ones too: you add them or not, under the to-do or here.</p>
        </>
      )}
      {!!mine.ideas?.length && (
        <>
          <h4>Suggested by AI</h4>
          <ul className="skills-list" aria-label="Skills AI suggests">
            {mine.ideas.map((i) => (
              <li key={i.id}>
                <details>
                  <summary>
                    <b>{i.name}</b>
                    <small>{i.memory ? `What AI should always know in this project${i.why ? `: ${i.why}` : ''}` : i.replaces ? `A better version of your skill${i.why ? `: ${i.why}` : ''}` : i.when}</small>
                  </summary>
                  <div className="skills-open">
                    <pre tabIndex={0} aria-label={`What ${i.name} says`}>
                      {ideaText(i)}
                    </pre>
                    {i.replaces && <p className="hint">{replacesWords(i)}</p>}
                  </div>
                </details>
                <div className="row skills-decide">
                  <button type="button" className="primary" disabled={Boolean(busy)} aria-label={`Add ${i.name}`} onClick={() => decide(i.id, true)}>
                    {busy === `idea:${i.id}` ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} Add
                  </button>
                  <button type="button" disabled={Boolean(busy)} aria-label={`No thanks to ${i.name}`} onClick={() => decide(i.id, false)}>
                    No thanks
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {mine.skills.length > 0 && (
        <ul className="skills-list" aria-label="Your skills">
          {mine.skills.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="skills-row"
                onClick={() => {
                  onLeave()
                  navigateToNote(s.id)
                }}
              >
                <b>{s.title || 'Untitled'}</b>
                <small>{s.summary}</small>
                {usedLine(s) && <small className="skills-used">{usedLine(s)}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {unused.length > 0 && (
        <>
          <h4>Not used for two months</h4>
          <p className="hint">Fewer skills make it easier for AI to pick the right one. An archived skill is no longer used, and you can take it out of the archive again. Nothing is archived unless you tap it.</p>
          <ul className="skills-list" aria-label="Skills not used for two months">
            {unused.map((s) => (
              <li key={s.id} className="row skills-unused">
                <span>{s.title || 'Untitled'}</span>
                <button
                  type="button"
                  aria-label={`Archive ${s.title || 'Untitled'}`}
                  onClick={() => {
                    archiveNotes([s.id])
                    setMine((m) => m && { ...m, skills: m.skills.filter((x) => x.id !== s.id) })
                  }}
                >
                  <Archive size={15} /> Archive
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {mine.announced < mine.skills.length && (
        <p className="hint">
          AI apps are told about the first {mine.announced} as they connect, and have to look for the others. Fewer skills work better: keep the ones you use.
        </p>
      )}
      <form
        className="row"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          if (address.trim()) look(address)
        }}
      >
        <input value={address} inputMode="url" placeholder="A GitHub address, like anthropics/skills" aria-label="GitHub address with skills" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setAddress(e.target.value)} />
        <button type="submit" disabled={Boolean(busy) || !address.trim()}>
          {busy === 'look' ? <Loader2 size={15} className="spin" /> : <Search size={15} />} Look
        </button>
      </form>
      {!found && (
        <div className="row skills-ideas">
          {IDEAS.map((r) => (
            <button
              key={r}
              type="button"
              disabled={Boolean(busy)}
              onClick={() => {
                setAddress(r)
                look(r)
              }}
            >
              {r}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {found && (
        <>
          <p className="hint">
            {found.skills.length} {found.skills.length === 1 ? 'skill' : 'skills'} in {found.repo}
            {found.left > 0 && ` (${found.left} more can’t be shown)`}. Tap one to read it. Your AI will follow what it says, so add only what you’d tell it yourself.
          </p>
          {found.skills.length > 8 && <input type="search" value={filter} placeholder="Find a skill" aria-label="Find a skill" onChange={(e) => setFilter(e.target.value)} />}
          <ul className="skills-list" aria-label={`Skills in ${found.repo}`}>
            {matches.slice(0, SHOWN).map((s) => {
              const added = have.has(s.name.trim().toLowerCase())
              const isOpen = open?.path === s.path
              return (
                <li key={s.path}>
                  <button type="button" className="skills-row" aria-expanded={isOpen} onClick={() => read(s.path)}>
                    <b>
                      {s.name} {busy === s.path && <Loader2 size={13} className="spin" />}
                      {added && (
                        <span className="skills-have">
                          <Check size={13} /> You have it
                        </span>
                      )}
                    </b>
                    <small>{s.description}</small>
                  </button>
                  {isOpen && (
                    <div className="skills-open">
                      {s.files > 0 && (
                        <p className="hint">
                          It came with {s.files} other {s.files === 1 ? 'file' : 'files'}, which stay on GitHub. If its steps need them (scripts, for example), it may not work fully as a note.
                        </p>
                      )}
                      <pre tabIndex={0} aria-label={`What ${s.name} says`}>
                        {open.text}
                      </pre>
                      {!added && (
                        <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => add(s.path)}>
                          {busy === 'add' ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} Add this skill
                        </button>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          {matches.length > SHOWN && <p className="hint">{matches.length - SHOWN} more: search to find them.</p>}
          {!matches.length && <p className="hint">None match.</p>}
        </>
      )}
    </div>
  )
}
