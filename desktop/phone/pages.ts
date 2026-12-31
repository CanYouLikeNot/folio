import { z } from 'zod'
import { fileUrl, type Workspace } from '../../core/store'
import { block, describeBlock } from '../../core/blocks'
import { locateBlock } from '../../core/content'
import { calculator } from '../../core/compute'
import { workList } from '../../core/focus'
import { updateFolder } from '../../core/fileFolders'
import { symbolUri, scenes } from '../../core/art'
import {
  cleanId,
  isLocalFile,
  isTaskDb,
  taskState,
  stringValue,
  type Page,
  type Summary,
  type Block,
  type Field,
} from '../../core/types'

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/)
const rev = z.number().int().positive()
const title = z.string().trim().min(1).max(20000)
const target = { id: key, rev }
const text = z.string().max(100000)
const write = z.discriminatedUnion('op', [
  z.object({ op: z.literal('new'), title, parent: z.object(target).optional(), note: text }),
  z.object({ op: z.literal('title'), ...target, title }),
  z.object({
    op: z.literal('append'),
    ...target,
    kind: z.enum(['paragraph', 'heading', 'bulletListItem', 'checkListItem', 'callout']),
    text: text.trim().min(1),
  }),
  z.object({ op: z.literal('edit'), ...target, block: key, runs: z.array(text).min(1).max(2000) }),
  z.object({ op: z.literal('check'), ...target, block: key, checked: z.boolean() }),
  z.object({ op: z.literal('task'), ...target, dbRev: rev, checked: z.boolean() }),
  z.object({
    op: z.literal('field'),
    ...target,
    dbRev: rev,
    name: z.string().min(1).max(500),
    value: z.union([text, z.boolean()]),
  }),
  z.object({ op: z.literal('favourite'), ...target, value: z.boolean() }),
])
export const upload = z.object({ ...target, caption: z.string().max(1000) })
export type Change = z.infer<typeof write>
export class PhoneError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}
export function visible(db: Workspace, id: string) {
  const p = db.summary(id)
  if (!p || p.trashed || p.template) throw new PhoneError('Page unavailable. Check it on your Mac.', 404)
  return db.get(id)
}
function editable(db: Workspace, id: string, version: number) {
  const p = visible(db, id)
  if (p.rev !== version)
    throw new PhoneError(
      'This page has changed. Your edit was not applied. Copy any draft, then refresh.',
      409,
    )
  if (p.locked) throw new PhoneError('Unlock this page on your Mac first.', 423)
  return p
}
function graphic(icon: string) {
  return symbolUri(icon) || (icon && icon.length < 16 && /\p{Extended_Pictographic}/u.test(icon) ? icon : '')
}
function item(p: Summary) {
  return {
    id: p.id,
    title: p.title || 'Untitled',
    kind: p.folder ? 'folder' : p.kind,
    icon: graphic(p.icon),
    updated: p.updated,
    detail:
      p.kind === 'row'
        ? [stringValue(p.props.Status), stringValue(p.props.Due)].filter(Boolean).join(' · ')
        : '',
  }
}
export function home(db: Workspace) {
  const pages = db.list().filter((p) => !p.template)
  return {
    roots: pages.filter((p) => !p.parent).map(item),
    favourites: pages.filter((p) => p.favourite).map(item),
    recent: [...pages]
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .slice(0, 12)
      .map(item),
  }
}
export function find(db: Workspace, query: string, offset: number) {
  return db.search(query, 41, undefined, undefined, offset).map((p) => {
    const summary = db.summary(p.id)!
    return summary.template
      ? null
      : { ...item(summary), detail: p.preview.slice(0, 180) || db.summary(p.parent || '')?.title || '' }
  })
}
function transition(p: Summary | Page, parent?: Summary | Page) {
  if (!isTaskDb(parent) || !parent?.db || p.kind !== 'row') return
  const state = taskState(p, parent.db),
    f = state.field
  if (!f) return
  const value =
    f.type === 'checkbox'
      ? !state.done
      : f.options?.find((v) => taskState({ props: { [f.name]: v } }, parent.db).done !== state.done)
  if (value !== undefined) return { name: f.name, value, done: state.done }
}
export function tasks(db: Workspace) {
  const map = new Map(db.list().map((p) => [p.id, p]))
  return workList(db).map((t) => {
    const p = map.get(t.page)!,
      parent = map.get(p.parent || '')
    return {
      id: t.page,
      rev: t.rev,
      block: t.block,
      dbRev: parent?.rev,
      title: t.title,
      source: t.source,
      due: t.due,
      priority: t.priority,
      done: t.done,
      blocked: t.blocked,
      parentDone: t.parentDone,
      overdue: t.rank === 0,
      locked: t.locked || (!t.block && (!!parent?.locked || !transition(p, parent))),
    }
  })
}
type Span = {
  type: string
  text: string
  styles?: Record<string, boolean | string>
  href?: string
  content?: Span[]
}
function spans(b: Block) {
  if (
    ![
      'paragraph',
      'heading',
      'quote',
      'callout',
      'checkListItem',
      'bulletListItem',
      'numberedListItem',
      'toggleListItem',
      'codeBlock',
      'tabPanel',
    ].includes(b.type) ||
    !Array.isArray(b.content)
  )
    return
  const result: { run: Span; link?: string }[] = []
  for (const s of b.content as Span[]) {
    if (s.type === 'link' && s.content) {
      for (const run of s.content) result.push({ run, link: s.href })
    } else result.push({ run: s })
  }
  if (result.some(({ run }) => run.type !== 'text' || typeof run.text !== 'string')) return
  return result
}
function fileId(url?: string) {
  return url && isLocalFile(url) ? new URL(url).pathname.split('/')[1] : undefined
}
export function phoneBlock(b: Block): PhoneBlock {
  const props = b.props || {}
  const runs = spans(b)?.map(({ run, link }) => ({
    text: run.text,
    bold: !!run.styles?.bold,
    italic: !!run.styles?.italic,
    strike: !!run.styles?.strike,
    code: !!run.styles?.code,
    page: link?.startsWith('folio://page/') ? cleanId(link) : undefined,
    href: link && /^https?:\/\//i.test(link) ? link : undefined,
  }))
  const rows =
    b.type === 'table'
      ? b.content?.rows?.map((row: { cells: unknown[] }) =>
          row.cells.map((cell) => describeBlock({ type: 'paragraph', content: cell })),
        )
      : undefined
  return {
    id: b.id!,
    type: b.type,
    text: rows ? '' : describeBlock(b),
    rows,
    headerRows: b.content?.headerRows,
    runs,
    checked: !!props.checked,
    level: props.level,
    file: fileId(props.url),
    caption: props.caption,
    name: props.name,
    page: ['pageLink', 'linkedDatabase', 'syncedPage'].includes(b.type) ? props.page : undefined,
    children: (b.children || []).map(phoneBlock),
  }
}
export type PhoneBlock = {
  id: string
  type: string
  text: string
  checked: boolean
  level?: number
  file?: string
  caption?: string
  name?: string
  page?: string
  rows?: string[][]
  headerRows?: number
  children: PhoneBlock[]
  runs?: {
    text: string
    bold: boolean
    italic: boolean
    strike: boolean
    code: boolean
    page?: string
    href?: string
  }[]
}
function canEdit(f: Field) {
  return (
    ['text', 'number', 'checkbox', 'date', 'select', 'status', 'email', 'phone', 'url'].includes(f.type) &&
    !['__proto__', 'constructor', 'prototype'].includes(f.name)
  )
}
export function details(db: Workspace, id: string) {
  const p = visible(db, id)
  const parent = p.parent ? db.summary(p.parent) : undefined
  const schema = p.kind === 'row' ? parent?.db : undefined
  const value = schema ? calculator(db.list()) : undefined
  const fields: Field[] = schema?.fields || Object.keys(p.props).map((name) => ({ name, type: 'text' }))
  const properties = fields
    .filter((f) => f.type !== 'button')
    .map((f) => {
      const raw = value ? value(p, f.name) : p.props[f.name]
      const links =
        f.type === 'relation' && Array.isArray(raw)
          ? raw.flatMap((key) => {
              const row = db.summary(key)
              return row && !row.trashed && !row.template ? [item(row)] : []
            })
          : []
      return {
        name: f.name,
        type: f.type,
        options: f.options,
        value: stringValue(raw),
        links,
        editable: !!schema && !parent?.locked && !p.locked && canEdit(f) && !Array.isArray(raw),
      }
    })
  return {
    id: p.id,
    title: p.title,
    icon: graphic(p.icon),
    cover: scenes.includes(p.cover) ? p.cover : undefined,
    coverFile: fileId(p.cover),
    parent: parent && !parent.trashed && !parent.template ? item(parent) : undefined,
    dbRev: parent?.rev,
    props: properties,
    kind: p.kind,
    folder: !!p.folder,
    rev: p.rev,
    locked: p.locked,
    favourite: p.favourite,
    updated: p.updated,
    children: db
      .children(id)
      .filter((c) => !c.template)
      .map(item),
    blocks: p.blocks.map(phoneBlock),
    files: db.attachments(id).map(({ id, name, type, size }) => ({ id, name, type, size })),
  }
}
export type PhonePage = ReturnType<typeof details>
export type PhoneItem = ReturnType<typeof item>
export type PhoneTask = ReturnType<typeof tasks>[number]
export type PhoneHome = ReturnType<typeof home> & {
  reader?: { token: string; count: number; expires: number }
}

// Accept only narrow commands. Never accept page patches, raw block trees or tool names.
export function change(db: Workspace, input: unknown): Page {
  const parsed = write.safeParse(input)
  if (!parsed.success) throw new PhoneError('Check the text and try again.')
  const a = parsed.data
  return db.transaction(() => {
    if (a.op === 'new') {
      const parent = a.parent && editable(db, a.parent.id, a.parent.rev)
      if (parent?.folder) throw new PhoneError('Create a page outside file folders.')
      return db.create({
        title: a.title,
        parent: parent?.id,
        blocks: a.note ? [block('paragraph', a.note)] : [],
      })
    }
    const p = editable(db, a.id, a.rev)
    if (a.op === 'favourite') return db.update(p.id, { favourite: a.value }, p.rev)
    if (a.op === 'title') return db.update(p.id, { title: a.title }, p.rev)
    if (a.op === 'task' || a.op === 'field') {
      if (!p.parent || p.kind !== 'row') throw new PhoneError('Choose a database row.')
      const parent = editable(db, p.parent, a.dbRev)
      if (a.op === 'task') {
        const next = transition(p, parent)
        if (!next || next.done === a.checked) throw new PhoneError('Choose a status in the row instead.')
        return db.update(p.id, { props: { [next.name]: next.value } }, p.rev)
      }
      const f = parent.db?.fields.find((f) => f.name === a.name)
      if (
        !f ||
        !canEdit(f) ||
        Array.isArray(p.props[a.name]) ||
        (f.type === 'checkbox') !== (typeof a.value === 'boolean') ||
        (['select', 'status'].includes(f.type) &&
          f.options?.length &&
          a.value !== '' &&
          !f.options.includes(String(a.value)))
      )
        throw new PhoneError('Choose an editable property and a valid value.')
      return db.update(p.id, { props: { [a.name]: a.value } }, p.rev)
    }
    if (p.folder) throw new PhoneError('Only photos can be added to folders.')
    if (a.op === 'check') return db.tick(p.id, a.block, a.checked, p.rev)
    if (a.op === 'append') {
      const props = a.kind === 'checkListItem' ? { checked: false } : a.kind === 'heading' ? { level: 2 } : {}
      const additions = (
        ['checkListItem', 'bulletListItem'].includes(a.kind)
          ? a.text.split(/\r?\n/).filter((s) => s.trim())
          : [a.text]
      ).map((s) => block(a.kind, s, props))
      if (additions.length > 500) throw new PhoneError('Add at most 500 items at once.')
      p.blocks.push(...additions)
    } else {
      const { item: b } = locateBlock(p.blocks, a.block)
      const parts = spans(b)
      if (!parts || Math.max(1, parts.length) !== a.runs.length || !a.runs.join('').trim())
        throw new PhoneError('Keep the text and formatting sections in place.')
      if (parts.length) parts.forEach(({ run }, i) => (run.text = a.runs[i]))
      else b.content = block('paragraph', a.runs[0]).content
    }
    return db.update(p.id, { blocks: p.blocks }, p.rev)
  })
}
export function addPhoto(db: Workspace, input: z.infer<typeof upload>, jpeg: Buffer) {
  return db.transaction(() => {
    const p = editable(db, input.id, input.rev)
    const file = db.addFile('Photo ' + new Date().toISOString().slice(0, 10) + '.jpg', 'image/jpeg', jpeg)
    if (p.folder) return updateFolder(db, p.id, p.rev, { command: 'add_files', files: [file.id] }).folder
    const image = block('image', undefined, {
      url: fileUrl(file),
      name: file.name,
      caption: input.caption.trim(),
      showPreview: true,
    })
    return db.update(p.id, { blocks: [...p.blocks, image] }, p.rev)
  })
}
