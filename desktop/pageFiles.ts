import { dialog, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { constants, copyFileSync, linkSync, unlinkSync, writeFileSync } from 'node:fs'
import {
  exportPages,
  importPages,
  previewImport,
  readPackageFile,
  type PackageOptions,
} from '../core/pagePackage'
import type { Workspace } from '../core/store'

// The renderer receives a one-use reference to the selected file, never a path
// that it can change to read arbitrary local data.
const pending = new WeakMap<BrowserWindow, { path: string; ticket: string; fingerprint: string }>()
export function reviewPageFile(win: BrowserWindow, path: string, bytes = readPackageFile(path)) {
  const preview = previewImport(bytes)
  const ticket = randomUUID()
  pending.set(win, { path, ticket, fingerprint: preview.fingerprint })
  return { preview, ticket, name: basename(path) }
}
export function discardPageFile(win: BrowserWindow, ticket: string) {
  if (pending.get(win)?.ticket === ticket) pending.delete(win)
}
export function acceptPageFile(win: BrowserWindow, db: Workspace, ticket: string, parent: string | null) {
  const request = pending.get(win)
  if (!request || request.ticket !== ticket) throw Error('Choose the Folio file again.')
  const data = readPackageFile(request.path)
  const result = importPages(db, data, request.fingerprint, parent)
  pending.delete(win)
  return result
}
export async function savePageFile(
  win: BrowserWindow,
  db: Workspace,
  args: { selection: PackageOptions; fingerprint: string; legacy: boolean },
) {
  const title = args.selection.ids.length === 1 ? db.get(args.selection.ids[0]).title : 'Folio pages'
  const extension = args.legacy ? 'folio.zip' : 'folio'
  const name =
    Array.from(
      title
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
        .trim()
        .replace(/^\.+/, ''),
    )
      .slice(0, 55)
      .join('') || 'Untitled'
  const result = await dialog.showSaveDialog(win, {
    title: 'Export editable Folio pages',
    defaultPath: name + '.' + extension,
    filters: [
      {
        name: args.legacy ? 'Folio pages for older versions' : 'Folio pages',
        extensions: [args.legacy ? 'zip' : 'folio'],
      },
    ],
  })
  if (result.canceled || !result.filePath) return null
  let target = result.filePath
  if (!target.toLowerCase().endsWith(args.legacy ? '.zip' : '.folio')) target += '.' + extension
  const data = exportPages(db, args.selection, args.fingerprint)
  const temp = join(dirname(target), '.folio-' + randomUUID() + '.partial')
  try {
    writeFileSync(temp, data, { mode: 0o600, flag: 'wx' })
    try {
      linkSync(temp, target)
    } catch (e) {
      if (!['ENOTSUP', 'EPERM', 'EXDEV', 'EOPNOTSUPP'].includes((e as NodeJS.ErrnoException).code || ''))
        throw e
      // Some removable drives and cloud file providers cannot create hard links.
      copyFileSync(temp, target, constants.COPYFILE_EXCL)
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST')
      throw Error('That file already exists. Choose another name.')
    throw e
  } finally {
    try {
      unlinkSync(temp)
    } catch {}
  }
  return { name: basename(target), bytes: data.length }
}
