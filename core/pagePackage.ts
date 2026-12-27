import { createHash } from 'node:crypto'
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync, unzipSync } from 'fflate'
import { z } from 'zod'
import { copyPages } from './pageCopy'
import type { Attachment, Workspace } from './store'
import type { Page } from './types'

const MB = 1024 * 1024
export const desktopLimit = 256 * MB
export const phoneLimit = 32 * MB
const manifestLimit = 24 * MB
const maxPages = 5000
const marker = 'Folio.pages'
const format = 'FolioPages/1'
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
const key = z.string().regex(/^[\w-]{1,120}$/)
export const packageOptions = z.object({
  ids: z.array(key).min(1).max(200),
  children: z.boolean(),
  files: z.boolean(),
})
export type PackageOptions = z.infer<typeof packageOptions>
export type PackagePreview = {
  fingerprint: string
  items: { title: string; kind: string; depth: number }[]
  files: { name: string; size: number }[]
  bytes: number
  detached: number
  inactive: number
}
const fileInfo = z.object({
  id: key,
  name: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[^\\/:\x00-\x1f\x7f]+$/)
    .refine((s) => s !== '.' && s !== '..'),
  size: z.number().int().min(0).max(desktopLimit),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  type: z
    .string()
    .max(256)
    .regex(/^[^\x00-\x1f\x7f]*$/),
})
function tooLarge(limit: number) {
  return Error(
    limit === phoneLimit
      ? 'Use the Mac for Folio files over 32 MB.'
      : 'Choose fewer pages or exclude files. The limit is 256 MB, including up to 24 MB of page data.',
  )
}
export function readPackageFile(path: string, limit = desktopLimit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw Error('Choose a regular Folio file.')
    if (stat.size > limit) throw tooLarge(limit)
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}
function describe(copy: ReturnType<typeof copyPages>, fingerprint: string, bytes: number): PackagePreview {
  const depth = new Map<string, number>()
  const items = copy.pages.map((p) => {
    const level = p.parent ? (depth.get(p.parent) ?? -2) + 1 : 0
    if (level < 0 || level > 100) throw Error('Invalid page order or nesting in Folio file.')
    depth.set(p.id, level)
    return {
      title: p.title || 'Untitled',
      kind: p.template ? 'template' : p.folder ? 'folder' : p.kind,
      depth: level,
    }
  })
  return {
    fingerprint,
    items,
    files: Array.from(copy.assets.values(), ({ name, size }) => ({ name, size })),
    bytes,
    detached: copy.detached,
    inactive: copy.inactive,
  }
}
function build(db: Workspace, options: PackageOptions, limit: number, expected?: string) {
  const selection = packageOptions.parse(options)
  const mobile = limit === phoneLimit
  const selected = new Map<string, Page>()
  let sourceBytes = 0
  const visit = (id: string, depth: number) => {
    if (selected.has(id)) return
    if (depth > 100 || selected.size >= maxPages) throw Error('Share up to 5,000 pages in one file.')
    const p = db.get(id)
    if (p.id !== id || (mobile && p.template)) throw Error('Choose a page available on this device.')
    sourceBytes += Buffer.byteLength(JSON.stringify(p))
    if (sourceBytes > manifestLimit * 2) throw tooLarge(limit)
    selected.set(id, p)
    if (selection.children)
      for (const child of db.children(id)) {
        if (mobile && child.template) continue
        visit(child.id, depth + 1)
      }
  }
  for (const id of selection.ids) visit(id, 0)
  // Preserve sibling order even where a child was picked before its parent.
  const groups = new Map<string | null, Page[]>()
  for (const p of selected.values()) {
    const parent = p.parent && selected.has(p.parent) ? p.parent : null
    const list = groups.get(parent) ?? []
    list.push(p)
    groups.set(parent, list)
  }
  const pages: Page[] = []
  function append(parent: string | null, depth = 0) {
    if (depth > 100) throw Error('Choose a less deeply nested section.')
    const group = groups.get(parent) || []
    if (parent) group.sort((a, b) => a.order - b.order)
    for (const p of group) {
      pages.push(p)
      append(p.id, depth + 1)
    }
  }
  append(null)
  if (pages.length !== selected.size) throw Error('Check the page hierarchy before exporting.')
  const hash = createHash('sha256').update(JSON.stringify(selection))
  for (const p of pages) hash.update(JSON.stringify([p.id, p.rev, p.parent, p.order]))
  const paths = new Map<string, string>()
  const copy = copyPages(
    pages,
    (id) => {
      if (!selection.files) return
      let f
      try {
        f = db.file(id)
      } catch {
        throw Error('A linked file is missing. Repair it or deselect Include files.')
      }
      const file = fileInfo.safeParse(f.file)
      if (!file.success) throw Error('Check the attachment name or size, or deselect Include files.')
      hash.update(JSON.stringify(file.data))
      paths.set(file.data.hash, f.path)
      return file.data
    },
    (id) => {
      const p = db.summary(id)
      hash.update(JSON.stringify([id, p?.rev]))
      return p?.db
    },
  )
  if (copy.assets.size > 5000) throw Error('Share up to 5,000 attachments in one file.')
  const files = [...copy.assets.values()]
  if (files.reduce((n, f) => n + f.size, 0) > limit * 4) throw tooLarge(limit)
  const fingerprint = hash.digest('hex')
  if (expected !== undefined && fingerprint !== expected)
    throw Error('The selection has changed. Check the preview again before exporting.')
  // Folio/1 lets earlier Mac versions read the same bytes using their ZIP importer.
  // The marker prevents new versions from treating this as a workspace restore.
  const manifest = Buffer.from(
    JSON.stringify({
      format: 'Folio/1',
      package: format,
      pages: copy.pages,
      files,
      comments: [],
      history: [],
      prefs: {},
    }),
  )
  const check = Buffer.from(digest(manifest))
  // Stored entries with no extra fields. ZIP headers are included in the size preview.
  const total =
    manifest.length +
    check.length +
    22 +
    76 * 2 +
    2 * ('Folio.json'.length + marker.length) +
    [...new Map(files.map((f) => [f.hash, f.size])).values()].reduce((n, size) => n + size + 76 + 2 * 70, 0)
  if (manifest.length > manifestLimit || total > limit) throw tooLarge(limit)
  const preview = describe(copy, fingerprint, total)
  const write = () => {
    const entries: Record<string, Uint8Array> = { 'Folio.json': manifest, [marker]: check }
    for (const file of files) {
      const name = 'Files/' + file.hash
      if (entries[name]) continue
      const bytes = readPackageFile(paths.get(file.hash)!, limit)
      if (bytes.length !== file.size || digest(bytes) !== file.hash)
        throw Error('An attachment has changed or is incomplete.')
      entries[name] = bytes
    }
    const data = zipSync(entries, { level: 0 })
    if (data.length > limit) throw tooLarge(limit)
    return data
  }
  return { preview, write }
}
export function previewExport(db: Workspace, options: PackageOptions, limit = desktopLimit) {
  return db.readSnapshot(() => build(db, options, limit).preview)
}
export function exportPages(db: Workspace, options: PackageOptions, expected: string, limit = desktopLimit) {
  if (!expected) throw Error('Preview these pages before exporting.')
  return db.readSnapshot(() => build(db, options, limit, expected).write())
}
export function markedPackage(files: Record<string, Uint8Array>) {
  return Object.hasOwn(files, marker)
}
// Only inspect ZIP directory names for the legacy Import picker. Do not inflate any entries here.
export function isPageArchive(bytes: Uint8Array) {
  let found = false
  unzipSync(bytes, {
    filter: (f) => {
      if (f.name === marker) found = true
      return false
    },
  })
  return found
}
function decode(bytes: Uint8Array, limit: number) {
  const seen = new Set<string>()
  let total = 0
  const entries = unzipSync(bytes, {
    filter: (f) => {
      total += f.size
      if (
        total > limit ||
        seen.size >= 5002 ||
        seen.has(f.name) ||
        f.compression !== 0 ||
        f.size !== f.originalSize ||
        !(f.name === marker || f.name === 'Folio.json' || /^Files\/[0-9a-f]{64}$/.test(f.name))
      )
        throw Error('Unexpected entry in Folio file.')
      seen.add(f.name)
      return true
    },
  })
  const raw = entries['Folio.json']
  if (
    !raw ||
    raw.length > manifestLimit ||
    !entries[marker] ||
    Buffer.from(entries[marker]).toString() !== digest(raw)
  )
    throw Error('Invalid Folio file or damaged page data.')
  const m = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
  if (
    m.format !== 'Folio/1' ||
    m.package !== format ||
    !Array.isArray(m.pages) ||
    !m.pages.length ||
    m.pages.length > maxPages ||
    !Array.isArray(m.files) ||
    m.files.length > 5000
  )
    throw Error('Unsupported Folio file.')
  const pending = [[m, 0] as [any, number]]
  // Bound recursion and reject unsafe keys before passing untrusted structures to the editor.
  while (pending.length) {
    const [node, depth] = pending.pop()!
    if (depth > 150) throw Error('Folio file is too deeply nested.')
    for (const [key, value] of Object.entries(node)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw Error('Invalid property name.')
      if (value && typeof value === 'object') pending.push([value, depth + 1])
    }
  }
  const files = new Map<string, Attachment>()
  const verified = new Set<string>()
  let fileBytes = 0
  for (const record of m.files) {
    const f = fileInfo.parse(record)
    fileBytes += f.size
    if (fileBytes > limit * 4) throw Error('Too many repeated attachments.')
    const data = entries['Files/' + f.hash]
    if (
      files.has(f.id) ||
      !data ||
      data.length !== f.size ||
      (!verified.has(f.hash) && digest(data) !== f.hash)
    )
      throw Error('Missing or damaged attachment in Folio file.')
    verified.add(f.hash)
    files.set(f.id, f)
  }
  if (verified.size + 2 !== seen.size) throw Error('Unexpected attachment in Folio file.')
  const parents = new Map<string, Page>()
  for (const p of m.pages as Page[]) {
    if (
      (p.parent !== null && !parents.has(p.parent)) ||
      p.trashed ||
      (p.kind === 'row') !== !!(p.parent && parents.get(p.parent)?.db)
    )
      throw Error('Invalid page hierarchy.')
    parents.set(p.id, p)
  }
  const copy = copyPages(m.pages, (id) => {
    const f = files.get(id)
    if (!f) throw Error('A referenced attachment is missing.')
    return f
  })
  if (copy.assets.size !== files.size) throw Error('Unreferenced attachment in Folio file.')
  const preview = describe(copy, digest(bytes), bytes.length)
  return { copy, entries, preview }
}
function checked(bytes: Uint8Array, limit: number) {
  if (bytes.byteLength > limit) throw tooLarge(limit)
  try {
    return decode(bytes, limit)
  } catch {
    throw Error('This Folio file is damaged, incomplete or unsupported. Ask for a fresh export.')
  }
}
export function previewImport(bytes: Uint8Array, limit = desktopLimit) {
  return checked(bytes, limit).preview
}
export function importPages(
  db: Workspace,
  bytes: Uint8Array,
  expected: string,
  parent: string | null = null,
  limit = desktopLimit,
) {
  const { copy, entries, preview } = checked(bytes, limit)
  if (!expected || preview.fingerprint !== expected)
    throw Error('The file changed. Open it again to check its contents.')
  return db.transaction(() => {
    if (parent !== null) {
      const dest = db.get(parent)
      if (dest.id !== parent || dest.db || dest.locked || dest.template || dest.folder)
        throw Error('Choose an unlocked page or the top of the workspace.')
    }
    // Content-addressed storage reuses existing blobs. Check the recipient's copy
    // before creating any files so a damaged local asset cannot silently win.
    for (const hash of new Set(Array.from(copy.assets.values(), (f) => f.hash))) {
      const path = join(db.root, 'Files', hash)
      const existing = lstatSync(path, { throwIfNoEntry: false })
      if (
        existing &&
        (!existing.isFile() ||
          existing.size !== entries['Files/' + hash].length ||
          digest(readPackageFile(path, limit)) !== hash)
      )
        throw Error('An existing attachment is damaged. Check workspace health before importing.')
    }
    const roots: string[] = []
    let order = (db.children(parent).at(-1)?.order ?? 0) + 1024
    for (const p of copy.pages) {
      if (!p.parent) {
        roots.push(p.id)
        p.parent = parent
        p.order = order
        order += 1024
      }
      db.create(p, true)
    }
    for (const file of copy.assets.values()) {
      const saved = db.addFile(file.name, file.type, entries['Files/' + file.hash], file.id)
      if (saved.hash !== file.hash || saved.id !== file.id)
        throw Error('The attachment copy could not be verified.')
    }
    return { id: roots[0], roots, count: copy.pages.length, files: copy.assets.size }
  })
}
