import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Workspace } from '../core/store'
let child: ChildProcess | undefined
let state: { expires: number; count: number; url: string } | undefined
export function mobileState() {
  return state ?? null
}
export function stopMobile() {
  const proc = child
  if (!proc) return
  child = undefined
  state = undefined
  proc.stdin?.end()
  proc.kill('SIGTERM')
}
export async function mobile(db: Workspace, ids: string[]) {
  if (child) throw Error('Stop the previous session first.')
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50) throw Error('Select 1–50 documents.')
  const selection = ids.map((id) => {
    const p = db.get(id)
    if (p.template || p.db || p.folder) throw Error('Choose documents only.')
    return p.id
  })
  return new Promise((resolve, reject) => {
    const proc = startHelper(db)
    child = proc
    const timeout = setTimeout(() => {
      if (child === proc) stopMobile()
      failed()
    }, 9000)
    function failed() {
      clearTimeout(timeout)
      if (child === proc) {
        child = undefined
        state = undefined
      }
      reject(Error('Start Tailscale on the Mac, check Node 26 and try again.'))
    }
    proc.once('error', failed)
    proc.once('exit', failed)
    proc.stdin.on('error', () => {})
    let line = ''
    proc.stdout.on('data', (data) => {
      line += data
      if (child !== proc || !line.includes('\n')) return
      try {
        const session = JSON.parse(line)
        if (!session.url || session.count !== new Set(ids).size) throw Error()
        clearTimeout(timeout)
        state = session
        resolve(state)
      } catch {
        stopMobile()
        failed()
      }
    })
    proc.stdin.write(JSON.stringify(selection) + '\n')
  })
}

export function startHelper(db: Workspace) {
  const node = ['/opt/homebrew/bin/node', '/usr/local/bin/node'].find((f) => existsSync(f))
  if (!node) throw Error('Install Node 26 for the mobile reader.')
  const file = join(__dirname.includes('/app.asar/') ? process.resourcesPath : __dirname, 'folio-mobile.cjs')
  return spawn(node, [file], {
    env: {
      FOLIO_HOME: db.root,
      HOME: process.env.HOME,
      TERM: 'xterm-256color',
      TAILSCALE_BE_CLI: '1',
      PATH: '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin',
    },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
}
