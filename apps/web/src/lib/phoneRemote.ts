import { useCallback, useEffect, useRef, useState } from 'react'
import { apiUrl, settings } from './settings'
import type { Point, PresentCommand, PresentState } from './speaker'
import type { SlideHtml } from './printNote'

type Role = 'host' | 'phone'
type Frame = Omit<PresentState, 'name' | 'slide' | 'next'>
const point = (p: Point) => Number.isFinite(p?.x) && Number.isFinite(p?.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
const tool = (t: unknown) => t === null || t === 'pen' || t === 'dot'
function command(c: PresentCommand) {
  switch (c.do) {
    case 'go': return Number.isSafeInteger(c.to)
    case 'dark': return typeof c.on === 'boolean'
    case 'tool': return tool(c.tool)
    case 'draw': return point(c.at)
    case 'dot': return c.at === null || point(c.at)
    case 'wipe':
    case 'stop': return true
    default: return false
  }
}

function valid(f: Frame) {
  return Number.isSafeInteger(f.at) && f.at >= 0 && f.at < f.count && Number.isSafeInteger(f.count)
    && Number.isFinite(f.started) && tool(f.tool) && (!f.dot || point(f.dot))
    && [f.screen.w, f.screen.h].every(n => Number.isInteger(n) && n > 0 && n <= 32768)
    && Array.isArray(f.ink) && f.ink.every(line => Array.isArray(line) && line.length > 0 && line.every(point))
}

// Bound the phone preview even after a long drawing session. The projector keeps every point.
function preview(lines: Point[][]) {
  const recent = lines.slice(-1000)
  const step = Math.max(1, Math.ceil(recent.reduce((sum, line) => sum + line.length, 0) / 5000))
  return recent.map(line => line.filter((_, i) => i % step === 0 || i === line.length - 1))
}

export function useRemote(deck: string, state: PresentState, slides: SlideHtml[] | null, send: (c: PresentCommand) => void) {
  const [role, setRole] = useState<Role | null>(null)
  const [status, setStatus] = useState('')
  const [frame, setFrame] = useState<Frame | null>(null)
  const [joined, setJoined] = useState<object | null>(null)
  const sent = useRef<Point[][] | null>(null)
  const socket = useRef<WebSocket | null>(null)
  const receive = useRef(send)
  receive.current = send
  useEffect(() => {
    if (!role) return
    setStatus('Connecting…')
    const failed = () => {
      setRole(null)
      setStatus('Disconnected. Check both devices are online and try again.')
    }
    const { token } = settings.get()
    let ws: WebSocket
    try {
      ws = new WebSocket(apiUrl('/sync?present=1').replace(/^http/, 'ws'))
    } catch {
      failed()
      return
    }
    socket.current = ws
    ws.onopen = () => ws.send(JSON.stringify({ deck, role, token }))
    ws.onclose = (e) => {
      if (role === 'phone' && e.code === 4002) return receive.current({ do: 'stop' })
      failed()
      if (e.code === 4001) setStatus(role === 'phone' ? 'No free screen. Choose “Allow phone” on the other device first.' : 'This talk already has a screen.')
    }
    let drawing: Point[][] = []
    ws.onmessage = ({ data }) => {
      if (role === 'host' && (data === 'joined' || data === 'waiting')) {
        sent.current = null
        setJoined(data === 'joined' ? {} : null)
        setStatus(data === 'joined' ? '' : 'On your phone, present the same note or folder and choose Phone remote → Join.')
        return
      }
      try {
        const message = JSON.parse(data)
        if (role === 'host') {
          if (command(message)) receive.current(message)
        } else {
          if (message.ink === undefined) {
            const last = drawing.at(-1)
            if (message.append && last) {
              if (!Array.isArray(message.append) || last.length + message.append.length > 10000) return ws.close()
              drawing = [...drawing.slice(0, -1), [...last, ...message.append]]
            }
            message.ink = drawing
          }
          if (!valid(message)) return ws.close()
          drawing = message.ink
          setFrame(message)
          setStatus('')
        }
      } catch {
        ws.close()
      }
    }
    return () => {
      ws.onclose = ws.onmessage = ws.onopen = null
      ws.close(4002)
      socket.current = null
      setJoined(null)
      setFrame(null)
    }
  }, [role, deck])

  const post = useCallback((value: PresentCommand | (Omit<Frame, 'ink'> & { ink?: Point[][]; append?: Point[] })) => {
    const ws = socket.current
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value))
  }, [])
  // Only coordinates and controls cross the wire. Each device renders its own unlocked copy.
  const { at, count, screen, tool, dark, dot, ink, started, full } = state
  useEffect(() => {
    if (!joined || !count) return
    const frame = { at, count, screen, tool, dark, dot, started, full }
    const previous = sent.current
    const line = ink.at(-1)
    const last = previous?.at(-1)
    // WebSockets deliver in order. Send only new points while a stroke grows.
    if (ink === previous) post(frame)
    else if (line && last && line[0] === last[0] && Math.floor(line.length / 5000) === Math.floor(last.length / 5000)) {
      post({ ...frame, append: line.slice(last.length) })
    } else post({ ...frame, ink: preview(ink) })
    sent.current = ink
  }, [post, joined, at, count, screen, tool, dark, dot, ink, started, full])

  const view = role === 'phone' && frame && frame.count === count && slides
    ? { ...frame, name: state.name, slide: slides[frame.at], next: slides[frame.at + 1] ?? null }
    : null
  return { role, view, post, setRole, status: frame && !view ? 'Slide counts differ. Sync and restart the talk on both devices.' : status,
    disconnect: () => { setRole(null); setStatus('') } }
}
