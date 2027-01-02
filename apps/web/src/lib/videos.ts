import { getFolders, updateFolder, type FolderVideo, type SceneVersion, type VideoShape, type VideoSize } from '@nodaro/core'
import { api } from './api'
import { apiUrl, authHeaders } from './settings'
import { Store } from './store'
import { showToast } from './toast'
import { workspaceDoc } from './workspace'

/**
 * A video from notes read in order (core/scene.ts; server: videos.ts): each note a scene. This part
 * loads when the app starts; the screen is components/VideoScenes.tsx.
 */

/** The folder whose video is open, if any. */
export const filming = new Store<{ folderId: string | null }>({ folderId: null })
export const openVideo = (folderId: string) => filming.set({ folderId })
export const closeVideo = () => filming.set({ folderId: null })

const change = (folderId: string, patch: Partial<FolderVideo>) => {
  const now = (getFolders(workspaceDoc).get(folderId)?.get('video') as FolderVideo | null | undefined) ?? {}
  updateFolder(workspaceDoc, folderId, { video: { ...now, ...patch } })
}
export const setVideoLook = (folderId: string, look: { shape?: VideoShape; size?: VideoSize }) => change(folderId, look)
export function switchVideo(folderId: string, on: boolean) {
  change(folderId, { off: !on })
  if (on) openVideo(folderId)
  else showToast('No video from these notes any more. The scenes made so far stay in their notes.', () => change(folderId, { off: false }))
}

export type JobState = { id: string; status: 'queued' | 'paused' | 'running' | 'failed'; progress: string | null; error: string | null }
export interface Scene {
  noteId: string
  problem: string | null
  closed: boolean
  skip: boolean
  seconds: number
  versions: SceneVersion[]
  chosen: string | null
  changed: boolean
  uses: { id: string; title: string }[]
  /** linked notes that don't go along (missing from an older server) */
  more?: number
  pictures: number
  left: number
  /** the length its text speaks of, when that isn't the one set */
  said?: number
  job: JobState | null
}
export interface Scenes {
  agent: { name: string; model: string; to: string; prices: Record<VideoSize, number>; left: number | null } | null
  scenes: Scene[]
  video: { at: number; seconds: number; size: number; changed: boolean } | null
  joining: JobState | null
}

export const videosApi = {
  scenes: (folderId: string) => api<Scenes>('GET', `/api/videos/${folderId}`),
  /** what making a scene would send (nothing is sent by asking) */
  prompt: (noteId: string) => api<{ prompt: string; pictures: number }>('GET', `/api/videos/prompt/${noteId}`),
  /** `usd`: the price shown; the server refuses if it's more by now */
  make: (noteId: string, o: { seconds: number; shape: VideoShape; size: VideoSize; usd: number }) => api<{ jobId: string }>('POST', '/api/videos/make', { noteId, ...o }),
  scene: (noteId: string, patch: { seconds?: number; skip?: boolean; choose?: string }) => api('POST', '/api/videos/scene', { noteId, ...patch }),
  join: (folderId: string) => api<{ jobId: string }>('POST', '/api/videos/join', { folderId }),
  file: async (folderId: string): Promise<Blob> => {
    const res = await fetch(apiUrl(`/api/videos/${folderId}/file`), { headers: authHeaders() })
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Server error ${res.status}`)
    return res.blob()
  },
}

export const working = (j: JobState | null) => Boolean(j && j.status !== 'failed')
/** the same sum as the server's (videoApi.ts) */
export const priceOf = (prices: Record<VideoSize, number>, size: VideoSize, seconds: number) => Math.round(prices[size] * seconds * 1000) / 1000
export const money = (usd: number) => (usd < 0.995 ? `${Math.max(1, Math.round(usd * 100))}¢` : `$${usd.toFixed(2)}`)
export const length = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`

/** The scenes a video still needs made: none yet, or changed since. */
export const toMake = (scenes: Scene[]) => scenes.filter((s) => !s.closed && !s.skip && !s.problem && !working(s.job) && (!s.chosen || s.changed))
