import {
  Archive, Baby, Banknote, BookOpen, Briefcase, Brain, Calendar, Camera, Car, ChefHat, CloudSun, Code, Dumbbell, Film, FlaskConical, Folder, FolderCode,
  Gamepad2, Gift, GraduationCap, Hammer, Heart, House, Leaf, Lightbulb, ListChecks, Music, NotebookTabs, Palette, PawPrint, Plane, Rocket, Shield,
  ShoppingCart, Star, Stethoscope, Users, Wrench, type LucideIcon, type LucideProps,
} from 'lucide-react'
import { useId, type CSSProperties, type ReactNode } from 'react'
import type { FolderData } from '@nodaro/core'
import { findEmoji } from './emoji'
import { useWorkspace } from './workspace'

/** Colours for folders and note titles: the theme's own, so each reads well in light and dark. */
export const LOOK_COLORS = ['red', 'orange', 'gold', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'].map((key) => ({
  label: key[0].toUpperCase() + key.slice(1),
  color: `var(--tc-${key})`,
}))

/** Two colours as one value, kept in the same field as a plain colour. Versions that don't know it show the default colour. */
export const gradient = (from: string, to: string) => `gradient(${from}, ${to})`

const GRADIENT = /^gradient\((var\(--(?:tc-[a-z]+|working|working-glow)\)|#[0-9a-f]{6}), (var\(--(?:tc-[a-z]+|working|working-glow)\)|#[0-9a-f]{6})\)$/i

/** the two colours of a gradient as saved, or null for a plain colour */
export function gradientEnds(color: string | null | undefined): [string, string] | null {
  const m = color ? GRADIENT.exec(color) : null
  return m && [m[1], m[2]]
}

/** Gradients ready to pick, from the theme's own colours. */
export const LOOK_GRADIENTS = [
  ['Sunset', 'red', 'gold'],
  ['Peach', 'orange', 'pink'],
  ['Berry', 'pink', 'purple'],
  ['Twilight', 'purple', 'blue'],
  ['Ocean', 'blue', 'teal'],
  ['Forest', 'teal', 'green'],
  ['Meadow', 'green', 'gold'],
].map(([label, a, b]) => ({ label, color: gradient(`var(--tc-${a})`, `var(--tc-${b})`) }))

/** the Workspace's colours until you pick others for its folder: those of a to-do an AI is working on (theme.css) */
export const WORKSPACE_COLOR = gradient('var(--working)', 'var(--working-glow)')

/** Icons a folder can have, by the name kept in the folder. Don't rename a key: folders use them. */
export const FOLDER_ICONS: Record<string, LucideIcon> = {
  folder: Folder, code: FolderCode, briefcase: Briefcase, house: House, star: Star, heart: Heart, book: BookOpen, school: GraduationCap, idea: Lightbulb,
  list: ListChecks, calendar: Calendar, people: Users, baby: Baby, pet: PawPrint, money: Banknote, shopping: ShoppingCart, cooking: ChefHat, gift: Gift,
  travel: Plane, car: Car, weather: CloudSun, garden: Leaf, health: Stethoscope, fitness: Dumbbell, music: Music, film: Film, camera: Camera, art: Palette,
  games: Gamepad2, science: FlaskConical, brain: Brain, tools: Wrench, build: Hammer, terminal: Code, rocket: Rocket, shield: Shield, archive: Archive,
}

/** a colour with its lightness kept readable on the theme, as .tc-fixed does (theme.css) */
const readable = (color: string) => `oklch(from ${color} clamp(var(--fixed-text-l-min), l, var(--fixed-text-l-max)) c h)`

/** a gradient's colours as shown: the theme's text colours already read well, others are kept readable */
export function shownEnds(color: string | null | undefined): [string, string] | null {
  const ends = gradientEnds(color)
  if (!ends) return null
  const old = typeof CSS !== 'undefined' && !CSS.supports?.('color', 'oklch(from red l c h)')
  return ends.map((c) => (c.startsWith('var(--tc-') || old ? c : readable(c))) as [string, string]
}

/** A picked colour as attributes, for an element as wide as its text (a gradient runs across the element). One of your own has its lightness kept readable on the theme (.tc-fixed, theme.css). */
export function colorProps(color: string | null | undefined): { className: string; style?: CSSProperties } {
  if (!color) return { className: '' }
  const ends = shownEnds(color)
  if (ends) return { className: ' grad-text', style: { '--grad-a': ends[0], '--grad-b': ends[1] } as CSSProperties }
  if (/^var\(--tc-[a-z]+\)$/.test(color)) return { className: '', style: { color } }
  if (!/^#[0-9a-f]{6}$/i.test(color)) return { className: '' }
  return { className: ' tc-fixed', style: { color, '--fixed-color': color } as CSSProperties }
}

/** a plain colour as one CSS value, for a style sheet to use (a note's title in the editor); null for a gradient (shownEnds) */
export function colorValue(color: string | null | undefined): string | null {
  const c = colorProps(color)
  if (!c.style || gradientEnds(color)) return null
  return c.className ? readable(color!) : color!
}

type Look = Pick<FolderData, 'id' | 'color' | 'icon' | 'kind'>

/** the folder's colour: its own, or the Workspace folder's */
export const folderColor = (f: Pick<FolderData, 'id' | 'color'>, workspaceFolder: string | null) => f.color ?? (f.id === workspaceFolder ? WORKSPACE_COLOR : null)

/** the text with its emoji set apart: see-through letters would show them as blobs of the gradient */
function keepEmoji(text: string): ReactNode {
  const found = findEmoji(text)
  if (!found.length) return text
  return [
    ...found.flatMap(({ from, to }, i) => [
      text.slice(found[i - 1]?.to ?? 0, from),
      <span key={from} className="emoji">
        {text.slice(from, to)}
      </span>,
    ]),
    text.slice(found.at(-1)!.to),
  ]
}

/** Text in a picked colour. */
export function TintText({ color, children }: { color: string | null | undefined; children: string }) {
  const c = colorProps(color)
  return (
    <span className={c.className.trim() || undefined} style={c.style}>
      {gradientEnds(color) ? keepEmoji(children) : children}
    </span>
  )
}

/** An icon in a picked colour. Icons are drawn as lines, so a gradient is an SVG one, with an id of its own. */
export function TintIcon({ icon: Icon, color, className = '', ...rest }: { icon: LucideIcon; color: string | null | undefined } & Omit<LucideProps, 'color' | 'style' | 'ref'>) {
  const id = `grad-${useId().replace(/\W/g, '')}`
  const ends = shownEnds(color)
  if (!ends) {
    const c = colorProps(color)
    return <Icon {...rest} className={className + c.className} style={c.style} />
  }
  return (
    <Icon {...rest} className={className} style={{ stroke: `url(#${id})` }}>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="2" y1="4" x2="22" y2="20">
          <stop offset="0" style={{ stopColor: ends[0] }} />
          <stop offset="1" style={{ stopColor: ends[1] }} />
        </linearGradient>
      </defs>
    </Icon>
  )
}

/** A folder's icon, in its colour. */
export function FolderGlyph({ folder, size = 16, className = '' }: { folder: Look; size?: number; className?: string }) {
  const { workspaceFolder } = useWorkspace()
  const Icon = (folder.icon && Object.hasOwn(FOLDER_ICONS, folder.icon) && FOLDER_ICONS[folder.icon]) || (folder.kind === 'binder' ? NotebookTabs : Folder)
  return <TintIcon icon={Icon} color={folderColor(folder, workspaceFolder)} size={size} className={className} aria-label={folder.kind === 'binder' ? 'Binder' : undefined} />
}
