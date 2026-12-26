import { Workspace } from '../core/store'
import { mobile, stopMobile } from './mobile'
let db: Workspace | undefined
function stop() {
  stopMobile()
  db?.close()
  process.exit(0)
}
process.stdin.once('end', stop)
process.on('SIGTERM', stop)
setTimeout(stop, 15 * 60000).unref()
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (data) => {
  input += data
  if (!input.includes('\n') || db) return
  try {
    db = new Workspace()
    db.exec('PRAGMA query_only=ON')
    void mobile(db, JSON.parse(input))
      .then((session) => process.stdout.write(JSON.stringify(session) + '\n'))
      .catch(stop)
  } catch {
    stop()
  }
})
