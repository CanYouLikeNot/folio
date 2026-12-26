import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { Workspace } from './store'
import type { Page } from './types'

const run = promisify(execFile)
const temporary = () => mkdtempSync(join(tmpdir(), 'folio-preview-'))
function png(path: string) {
  const data = readFileSync(path)
  if (
    data.length > 32 * 1024 ** 2 ||
    data.length < 24 ||
    data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
  )
    throw Error('Choose a smaller PNG image.')
  return data
}
export async function pickRegion() {
  const root = temporary()
  try {
    const path = join(root, 'selection.png')
    await run('/usr/sbin/screencapture', ['-i', '-x', '-t', 'png', path], { timeout: 90000 })
    return png(path)
  } catch {
    throw Error('No selection saved. Check Screen Recording permission or select a smaller area.')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
function renderer() {
  if (process.env.FOLIO_RENDER_APP) return process.env.FOLIO_RENDER_APP
  for (const base of [join(homedir(), 'Applications'), '/Applications']) {
    const contents = join(base, 'Folio.app', 'Contents')
    if (!existsSync(join(contents, 'MacOS', 'Folio'))) continue
    const [major, minor] = execFileSync(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleShortVersionString', 'raw', join(contents, 'Info.plist')],
      { encoding: 'utf8' },
    )
      .trim()
      .split('.')
      .map(Number)
    if (major > 1 || (major === 1 && minor >= 18)) return join(contents, 'MacOS', 'Folio')
  }
  throw Error('Install Folio 1.18 or later in Applications to render a document.')
}
// The desktop worker receives a single page in a disposable, independent profile.
// Linked databases and other pages are intentionally outside the snapshot.
export async function preview(db: Workspace, p: Page, offset: number) {
  if (p.db || p.folder) throw Error('Choose a document rather than a database or folder.')
  const exe = renderer()
  const root = temporary()
  try {
    const scratch = new Workspace(root)
    try {
      const { title, icon, cover, coverFocus, blocks, wide, font, small, id } = p
      scratch.create({ id, title, icon, cover, coverFocus, blocks, wide, font, small })
      let total = 0
      for (const f of db.attachments(p.id)) {
        if (!f.type.startsWith('image/')) continue
        total += f.size
        if (total > 128 * 1024 ** 2) throw Error('Preview supports up to 128 MiB of images per page.')
        const file = db.file(f.id)
        if (existsSync(file.path)) scratch.addFile(f.name, f.type, readFileSync(file.path), f.id)
      }
    } finally {
      scratch.close()
    }
    try {
      await run(exe, process.env.FOLIO_RENDER_DEV === '1' ? ['.'] : [], {
        env: { ...process.env, FOLIO_HOME: root, FOLIO_DOCUMENT_PREVIEW: p.id, FOLIO_OFFSET: String(offset) },
        timeout: 25000,
        killSignal: 'SIGKILL',
      })
    } catch {
      throw Error('Folio could not render this document. Check that the app and bridge are up to date.')
    }
    return {
      data: png(join(root, 'page.png')),
      metrics: JSON.parse(readFileSync(join(root, 'page.json'), 'utf8')),
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
