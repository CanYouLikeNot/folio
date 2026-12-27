import { Workspace } from '../core/store'
import { mobile, stopMobile } from './mobile'
import { phoneServer, type Assets } from './phone/server'
import { authorised, network, port, type Grant } from './phone/network'

declare const FOLIO_PHONE_ASSETS: Assets
let db: Workspace | undefined
let server: ReturnType<typeof phoneServer> | undefined
function stop() {
  stopMobile()
  server?.close()
  server?.closeAllConnections()
  db?.close()
  process.exit(0)
}
async function serve(g: Grant) {
  if (!authorised(await network(), g, g.device.ip)) return stop()
  db = new Workspace(undefined, 'Folio Mobile')
  server = phoneServer(db, g, FOLIO_PHONE_ASSETS)
  server.on('error', stop)
  server.listen(port, g.host, () => process.stdout.write('ready\n'))
}
process.stdin.once('end', stop)
process.on('SIGTERM', stop)
const timeout = setTimeout(stop, 15 * 60000).unref()
let input = ''
let started = false
process.stdin.setEncoding('utf8')
process.stdin.on('data', (data) => {
  if (started) return
  input += data
  if (!input.includes('\n')) return
  started = true
  try {
    const request = JSON.parse(input)
    if (request.workspace) {
      clearTimeout(timeout)
      void serve(request.workspace).catch(stop)
      return
    }
    db = new Workspace()
    db.exec('PRAGMA query_only=ON')
    void mobile(db, request)
      .then((session) => process.stdout.write(JSON.stringify(session) + '\n'))
      .catch(stop)
  } catch {
    stop()
  }
})
