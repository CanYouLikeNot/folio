import { Workspace } from '../core/store'
import { mobile, stopMobile } from './mobile'
import { phoneServer, type Assets } from './phone/server'
import { authorised, network, port, type Grant } from './phone/network'
import { phoneCertificate } from './phone/secure'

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
  const credentials = g.secure ? await phoneCertificate(g.dns!) : undefined
  if (credentials && !authorised(await network(), g, g.device.ip)) return stop()
  db = new Workspace(undefined, 'Folio Mobile')
  const listener = phoneServer(db, g, FOLIO_PHONE_ASSETS, network, credentials)
  server = listener
  if ('renew' in listener && g.dns) {
    const dns = g.dns
    const timer = setInterval(
      async () => {
        try {
          if (!authorised(await network(), g, g.device.ip)) return stop()
          listener.renew(await phoneCertificate(dns))
        } catch {
          // The current certificate stays in service. Never fall back to HTTP.
        }
      },
      12 * 60 * 60 * 1000,
    )
    timer.unref()
    listener.once('close', () => clearInterval(timer))
  }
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
