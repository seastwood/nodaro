import { WebSocketServer, type WebSocket } from 'ws'

/** One explicitly offered presentation per deck. No history or offline queue. */
export function presentationRelay(valid: (token: string) => boolean) {
  const server = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 })
  const hosts = new Map<string, WebSocket>()
  const peers = new Map<WebSocket, WebSocket>()
  server.on('connection', (ws) => {
    let deck = ''
    let token = ''
    const timeout = setTimeout(() => ws.terminate(), 5000)
    ws.on('error', () => ws.terminate())
    ws.on('close', (code) => {
      clearTimeout(timeout)
      if (hosts.get(deck) === ws) hosts.delete(deck)
      const peer = peers.get(ws)
      if (!peer) return
      peers.delete(ws)
      peers.delete(peer)
      if (hosts.get(deck) === peer) peer.send('waiting')
      else peer.close(code === 4002 ? 4002 : 1000)
    })
    ws.on('message', (data: Buffer, binary) => {
      if (binary) return ws.close()
      if (!deck) {
        try {
          const hello = JSON.parse(data.toString())
          if (typeof hello.token !== 'string' || !valid(hello.token) || typeof hello.deck !== 'string' || !/^(note|folder):[\w-]{1,128}$/.test(hello.deck)) return ws.close()
          deck = hello.deck
          token = hello.token
          clearTimeout(timeout)
          const host = hosts.get(deck)
          if (hello.role === 'host' && !host) {
            hosts.set(deck, ws)
            ws.send('waiting')
          } else if (hello.role === 'phone' && host && !peers.has(host)) {
            peers.set(ws, host)
            peers.set(host, ws)
            host.send('joined')
          } else ws.close(4001)
        } catch {
          ws.close()
        }
        return
      }
      const peer = peers.get(ws)
      if (!peer || peer.readyState !== 1) return
      if (peer.bufferedAmount > 4 * 1024 * 1024) return peer.terminate()
      peer.send(data, { binary: false })
    })
    let alive = true
    ws.on('pong', () => { alive = true })
    const heartbeat = setInterval(() => {
      if (!alive || !valid(token)) return ws.terminate()
      alive = false
      ws.ping()
    }, 15000)
    ws.on('close', () => clearInterval(heartbeat))
  })
  return server
}
