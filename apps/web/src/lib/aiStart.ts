import { api } from './api'
import { showToast } from './toast'

/**
 * Start the automations waiting for Ready for AI to-dos now, instead of at their next look (once a minute).
 * Says what happened in a toast; returns the names started (empty if none or it failed).
 */
export async function startNow(): Promise<string[]> {
  try {
    const r = await api<{ started: string[]; running: string[] }>('POST', '/api/automations/check', { again: true })
    if (r.started.length) showToast(`Started: ${r.started.join(', ')}`)
    else if (r.running.length) showToast(`Already running: ${r.running.join(', ')} – it picks this up when it gets to it, or on its next run`)
    else showToast('No automation is waiting for it: make one in the Workspace (Auto), or let a connected AI app pick it up')
    return r.started
  } catch (e) {
    showToast(`Couldn’t start it: ${(e as Error).message}`)
    return []
  }
}
