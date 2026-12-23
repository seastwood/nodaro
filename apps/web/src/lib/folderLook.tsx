import {
  Archive, Baby, Banknote, BookOpen, Briefcase, Brain, Calendar, Camera, Car, ChefHat, CloudSun, Code, Dumbbell, Film, FlaskConical, Folder, FolderCode,
  Gamepad2, Gift, GraduationCap, Hammer, Heart, House, Leaf, Lightbulb, ListChecks, Music, NotebookTabs, Palette, PawPrint, Plane, Rocket, Shield,
  ShoppingCart, Star, Stethoscope, Users, Wrench, type LucideIcon,
} from 'lucide-react'
import type { CSSProperties } from 'react'
import type { FolderData } from '@nodaro/core'
import { useWorkspace } from './workspace'

/** Colours for folders and note titles: the theme's own, so each reads well in light and dark. */
export const LOOK_COLORS = ['red', 'orange', 'gold', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'].map((key) => ({
  label: key[0].toUpperCase() + key.slice(1),
  color: `var(--tc-${key})`,
}))

/** the Workspace folder's colour until you pick another */
export const WORKSPACE_COLOR = 'var(--tc-teal)'

/** Icons a folder can have, by the name kept in the folder. Don't rename a key: folders use them. */
export const FOLDER_ICONS: Record<string, LucideIcon> = {
  folder: Folder, code: FolderCode, briefcase: Briefcase, house: House, star: Star, heart: Heart, book: BookOpen, school: GraduationCap, idea: Lightbulb,
  list: ListChecks, calendar: Calendar, people: Users, baby: Baby, pet: PawPrint, money: Banknote, shopping: ShoppingCart, cooking: ChefHat, gift: Gift,
  travel: Plane, car: Car, weather: CloudSun, garden: Leaf, health: Stethoscope, fitness: Dumbbell, music: Music, film: Film, camera: Camera, art: Palette,
  games: Gamepad2, science: FlaskConical, brain: Brain, tools: Wrench, build: Hammer, terminal: Code, rocket: Rocket, shield: Shield, archive: Archive,
}

/** A picked colour as attributes. One of your own has its lightness kept readable on the theme (.tc-fixed, theme.css). */
export function colorProps(color: string | null | undefined): { className: string; style?: CSSProperties } {
  if (!color) return { className: '' }
  if (/^var\(--tc-[a-z]+\)$/.test(color)) return { className: '', style: { color } }
  if (!/^#[0-9a-f]{6}$/i.test(color)) return { className: '' }
  return { className: ' tc-fixed', style: { color, '--fixed-color': color } as CSSProperties }
}

/** the same colour as one CSS value, for a style sheet to use (a note's title in the editor) */
export function colorValue(color: string | null | undefined): string | null {
  const c = colorProps(color)
  if (!c.style) return null
  return c.className ? `oklch(from ${color} clamp(var(--fixed-text-l-min), l, var(--fixed-text-l-max)) c h)` : color!
}

type Look = Pick<FolderData, 'id' | 'color' | 'icon' | 'kind'>

/** the folder's colour: its own, or the Workspace folder's */
export const folderColor = (f: Pick<FolderData, 'id' | 'color'>, workspaceFolder: string | null) => f.color ?? (f.id === workspaceFolder ? WORKSPACE_COLOR : null)

/** A folder's icon, in its colour. */
export function FolderGlyph({ folder, size = 16, className = '' }: { folder: Look; size?: number; className?: string }) {
  const { workspaceFolder } = useWorkspace()
  const Icon = (folder.icon && Object.hasOwn(FOLDER_ICONS, folder.icon) && FOLDER_ICONS[folder.icon]) || (folder.kind === 'binder' ? NotebookTabs : Folder)
  const c = colorProps(folderColor(folder, workspaceFolder))
  return <Icon size={size} className={className + c.className} style={c.style} aria-label={folder.kind === 'binder' ? 'Binder' : undefined} />
}
