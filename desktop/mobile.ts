import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Workspace } from '../core/store'
import { ReaderSession, readerLifetime } from './readerSession'

declare const FOLIO_READER_HTML: string

let active: { url: string; expires: number; count: number; stop: () => void } | undefined
export function stopMobile() {
  active?.stop()
  active = undefined
}
export function mobileState() {
  if (active && Date.now() >= active.expires) stopMobile()
  return active ? { url: active.url, expires: active.expires, count: active.count } : null
}
let starting = false
export async function mobile(db: Workspace, ids: string[]) {
  if (starting || mobileState()) throw Error('Stop the current session first.')
  if (!Array.isArray(ids) || !ids.length || ids.length > 50) throw Error('Select 1 to 50 pages.')
  const allowed = new Set(ids.map((id) => db.get(id).id))
  starting = true
  try {
    const host = await promisify(execFile)(
      '/Applications/Tailscale.app/Contents/MacOS/tailscale',
      ['ip', '-4'],
      { timeout: 4000 },
    )
      .then((r) => r.stdout.trim())
      .catch(() => '')
    if (!/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(host))
      throw Error('Start Tailscale on this Mac and your phone first.')
    const session = new ReaderSession(FOLIO_READER_HTML)
    const expires = Date.now() + readerLifetime
    session.set({ ids: [...allowed], expires })
    const info = session.info()
    if (!info) throw Error('Choose documents only.')
    const server = createServer((req, res) => {
      if (req.headers.host !== host + ':' + port || Date.now() >= expires) {
        res.writeHead(404, { 'Cache-Control': 'no-store' })
        res.end()
        return
      }
      session.serve(db, req, res, req.url || '')
    })
    let port = 0
    await new Promise<void>((ok, fail) => {
      server.once('error', fail)
      server.listen(0, host, () => ok())
    })
    const address = server.address()
    if (!address || typeof address === 'string') {
      server.close()
      throw Error('Could not open the private reader.')
    }
    port = address.port
    const timer = setTimeout(stopMobile, Math.max(1, expires - Date.now()))
    active = {
      url: 'http://' + host + ':' + port + '/#' + info.token,
      expires,
      count: allowed.size,
      stop: () => {
        clearTimeout(timer)
        server.close()
        server.closeAllConnections()
      },
    }
    return mobileState()
  } finally {
    starting = false
  }
}
