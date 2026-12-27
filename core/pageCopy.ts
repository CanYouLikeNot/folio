import { block, validatedBlocks, walkBlocks } from './blocks'
import { validateDatabase } from './compute'
import { checkFocus } from './art'
import { dateHref, readDate } from './mentions'
import { fileUrl, type Attachment } from './store'
import {
  uid,
  isPageLink,
  linkedUrl,
  type Block,
  type Database,
  type FilterNode,
  type Page,
  type Values,
} from './types'

// A package is a closed set of editable copies. Apply the same projection on both
// sides of the transfer. In particular, never resolve an incoming ID against the
// recipient's existing pages, files, database views or assistant configuration.
const localFile = /^folio-asset:\/\/files\/([\w-]{1,120})(?:\/[^\s]*)?$/i
const localPage = /^folio:\/\/page\/([\w-]+)(?:\?v=([\w-]+))?(?:#([\w-]+))?$/i
const internal =
  /(?:folio:\/\/page\/[\w-]+(?:\?v=[\w-]+)?(?:#[\w-]+)?|folio-asset:\/\/files\/[\w-]+(?:\/[^\s)\]"']*)?)/gi
const validId = (id: string) => typeof id === 'string' && /^[\w-]{1,120}$/.test(id)
const list = (v: unknown): string[] => {
  if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) throw Error('Invalid property list.')
  return v
}
function plain(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function primitive(v: unknown) {
  return v === null || typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v)
}
function checkedProps(obj: unknown) {
  if (!plain(obj) || Object.values(obj).some((v) => !primitive(v)))
    throw Error('Invalid block properties in Folio file.')
  return obj
}
export function copyPages(
  input: Page[],
  attachment: (id: string) => Attachment | undefined,
  // A single exported row can become a standalone page. Only consult its original
  // schema on export, to recognise relation values without copying that database.
  originalSchema?: (id: string) => Database | undefined,
) {
  const pages = new Map(input.map((p) => [p.id, p]))
  const ids = new Map<string, string>()
  const assets = new Map<string, Attachment>()
  const views = new Map<string, string>()
  const blocks = new Map<string, string>()
  let detached = 0,
    inactive = 0
  for (const p of input) {
    if (
      !validId(p.id) ||
      ids.has(p.id) ||
      typeof p.title !== 'string' ||
      p.title.length > 20000 ||
      (p.parent !== null && !validId(p.parent)) ||
      !['page', 'row', 'database', 'meeting', 'event'].includes(p.kind) ||
      !!p.db !== (p.kind === 'database')
    )
      throw Error('Invalid or duplicate page in Folio file.')
    ids.set(p.id, uid())
    validatedBlocks(p.blocks)
    walkBlocks(p.blocks, (b) => blocks.set(p.id + '/' + b.id, uid()))
    if (p.db) {
      validateDatabase(p.db)
      for (const v of p.db.views) views.set(p.id + '/' + v.id, uid())
    }
  }
  const view = (parent: string, v?: string) => (v ? views.get(parent + '/' + v) : undefined)
  const ref = (id?: string | null) => {
    if (!id) return
    const next = ids.get(id)
    if (!next) detached++
    return next
  }
  function asset(s: string) {
    const id = s.match(localFile)?.[1]
    if (!id) return ''
    if (!assets.has(id)) {
      const f = attachment(id)
      if (!f) return ''
      assets.set(id, { id: uid(), name: f.name, type: f.type, size: f.size, hash: f.hash })
    }
    return fileUrl(assets.get(id)!)
  }
  function href(s: unknown): string {
    if (typeof s !== 'string' || /[\0-\x1f]/.test(s)) return ''
    if (isPageLink(s)) {
      const [, id, v, b] = s.match(localPage)!
      const target = ref(id)
      return target ? linkedUrl(target, view(id, v), b ? blocks.get(id + '/' + b) : undefined) : ''
    }
    if (localFile.test(s)) return asset(s)
    const date = readDate(s)
    if (date) return dateHref({ ...date, alert: undefined })
    return /^(?:https?:\/\/|mailto:|tel:)/i.test(s) ? s : ''
  }
  // Quoted text never pulls a new file into a package. A real file reference
  // must be an attachment, an icon, a cover, a property or a structured link.
  const prose = (s: string) =>
    s.replace(internal, (url) => {
      const file = url.match(localFile)
      if (file && !assets.has(file[1])) return '[file link omitted]'
      return href(url) || '[link omitted]'
    })
  const values = (props: Values, schema?: Database, standalone = false) => {
    if (!plain(props)) throw Error('Invalid page properties.')
    const out: Values = {}
    for (const [key, v] of Object.entries(props)) {
      if (['prototype', 'constructor', '__proto__'].includes(key)) throw Error('Invalid property name.')
      const f = schema?.fields.find((x) => x.name === key)
      if (f?.type === 'relation' && v != null && v !== '') {
        out[key] = list(v).flatMap((id) => {
          const target = ref(id)
          if (!target || (f.relation && pages.get(id)?.parent !== f.relation)) return []
          // A detached row no longer has a schema. Store a real page link so the
          // next importer can recognise and remap its remaining relationships.
          return [standalone ? linkedUrl(target) : target]
        })
        continue
      }
      const convert = (s: string) => (localFile.test(s) ? asset(s) : prose(s))
      if (Array.isArray(v))
        out[key] = list(v).flatMap((s) => (localFile.test(s) && !asset(s) ? [] : [convert(s)]))
      else if (!primitive(v)) throw Error('Invalid page property.')
      else out[key] = typeof v === 'string' ? convert(v) : v
    }
    return out
  }
  function spans(arr: any, inLink = false): any[] {
    if (!Array.isArray(arr)) throw Error('Invalid text in Folio file.')
    return arr.flatMap((s: any): any[] => {
      if (s?.type === 'text' && typeof s.text === 'string')
        return [{ type: 'text', text: prose(s.text), styles: checkedProps(s.styles ?? {}) }]
      if (s?.type === 'link' && !inLink) {
        const url = href(s.href)
        const content = spans(s.content, true)
        return url ? [{ type: 'link', href: url, content }] : content
      }
      throw Error('Invalid text span in Folio file.')
    })
  }
  function content(c: any) {
    if (c == null) return undefined
    if (typeof c === 'string') return prose(c)
    if (c.type !== 'tableContent') return spans(c)
    if (
      !Array.isArray(c.rows) ||
      !c.rows.length ||
      c.rows.length > 50000 ||
      (c.columnWidths &&
        (!Array.isArray(c.columnWidths) || c.columnWidths.some((v: any) => v != null && !Number.isFinite(v))))
    )
      throw Error('Invalid table in Folio file.')
    return {
      ...c,
      rows: c.rows.map((row: any) => {
        if (!Array.isArray(row.cells) || !row.cells.length || row.cells.length > 1000)
          throw Error('Invalid table row.')
        return {
          cells: row.cells.map((cell: any) => {
            if (Array.isArray(cell)) return spans(cell)
            return { type: 'tableCell', props: checkedProps(cell.props ?? {}), content: spans(cell.content) }
          }),
        }
      }),
    }
  }
  function section(arr: Block[], owner: string): Block[] {
    return arr.map((b) => {
      const id = blocks.get(owner + '/' + b.id) || uid()
      const props = { ...checkedProps(b.props ?? {}) }
      const children = section(b.children || [], owner)
      const fallback = (text: string) => ({ ...block('paragraph', prose(text), {}, children), id })
      if (b.type === 'starterAction' || (b.type === 'button' && props.recipe)) {
        inactive++
        return fallback(String(props.title || props.action || 'Action') + ' (action omitted)')
      }
      delete props.recipe
      delete props.action
      if (['linkedDatabase', 'syncedPage', 'pageLink', 'button'].includes(b.type)) {
        const old = props.page
        const next = ref(old)
        if (!next) return fallback(String(props.title || 'Page') + ' (link omitted)')
        props.page = next
        if (props.view) props.view = view(old, props.view) || ''
      } else {
        delete props.page
        delete props.view
      }
      if (['file', 'image', 'video', 'audio'].includes(b.type)) {
        const url = typeof props.url === 'string' && asset(props.url)
        if (!url)
          return fallback(
            [props.name || 'Attachment', props.caption, '(file omitted)'].filter(Boolean).join(' · '),
          )
        props.url = url
      } else delete props.url
      if (b.type === 'table' && b.content?.type !== 'tableContent') throw Error('Invalid table content.')
      return { id, type: b.type, props, content: content(b.content), children }
    })
  }
  function database(source: Database, owner: string) {
    const db = structuredClone(source)
    delete db.collection
    delete db.templates
    inactive += db.rules?.length || 0
    delete db.rules
    db.defaultTemplate = ref(db.defaultTemplate)
    for (const f of db.fields) {
      if (f.options) list(f.options)
      if (f.complete) list(f.complete)
      if (f.steps?.length || f.set || f.autofill) inactive++
      delete f.steps
      delete f.set
      delete f.autofill
      delete f.confirmation
      if (f.formula) f.formula = prose(f.formula)
      if (f.type === 'relation') {
        f.relation = ref(f.relation)
        if (!f.relation) delete f.paired
      }
    }
    const filter = (nodes?: FilterNode[], schema = source) => {
      for (const n of nodes || []) {
        if ('filters' in n) filter(n.filters, schema)
        else if (schema.fields.some((f) => f.type === 'relation' && f.name === n.field)) {
          if (typeof n.value === 'string') n.value = ref(n.value) || ''
          else if (Array.isArray(n.value)) n.value = n.value.flatMap((x) => ref(x) || [])
        }
      }
    }
    for (const v of db.views) {
      v.id = view(owner, v.id)!
      delete v.sourcePage
      if (v.defaultTemplate) v.defaultTemplate = ref(v.defaultTemplate)
      for (const k of ['visible', 'groupOrder', 'hiddenGroups', 'required', 'collapsed'] as const)
        if (v[k]) list(v[k])
      if (v.group && source.fields.some((f) => f.type === 'relation' && f.name === v.group)) {
        for (const k of ['groupOrder', 'hiddenGroups'] as const)
          if (v[k]) v[k] = v[k].flatMap((id) => (id === '' ? [''] : ref(id) || []))
      }
      if (v.sorts && !Array.isArray(v.sorts)) throw Error('Invalid view sorting.')
      if (v.rowOrder) v.rowOrder = list(v.rowOrder).flatMap((id) => ids.get(id) || [])
      filter(v.filters)
      for (const h of v.highlights || []) filter(h.filters)
      if (v.sources)
        v.sources = v.sources.flatMap((s) => {
          const database = ref(s.database)
          return database ? [{ database, view: view(s.database, s.view) }] : []
        })
      if (v.widgets)
        v.widgets = v.widgets.filter((w) => {
          const src = w.source || owner
          if (w.source) {
            const target = ref(w.source)
            if (!target) return false
            w.source = target
          }
          w.id = uid()
          w.view = view(src, w.view)
          filter(w.filters, pages.get(src)?.db)
          return true
        })
    }
    if (db.planning) {
      for (const cycle of db.planning.cycles) {
        cycle.id = uid()
        cycle.tasks = list(cycle.tasks).flatMap((id) => ids.get(id) || [])
        delete cycle.snapshot
      }
    }
    return validateDatabase(db)
  }
  const stamp = new Date().toISOString()
  const copies: Page[] = input.map((p, i) => {
    const parent = p.parent ? pages.get(p.parent) : undefined
    if (parent && (p.kind === 'row') !== !!parent.db) throw Error('Invalid page hierarchy.')
    const standalone = p.kind === 'row' && !parent
    const schema = parent?.db || (standalone && p.parent ? originalSchema?.(p.parent) : undefined)
    const art = (s: string) => (typeof s !== 'string' ? '' : localFile.test(s) ? asset(s) : s)
    return {
      id: ids.get(p.id)!,
      parent: parent ? ids.get(parent.id)! : null,
      title: prose(p.title),
      kind: standalone ? 'page' : p.kind,
      order: (i + 1) * 1024,
      icon: art(p.icon),
      cover: art(p.cover),
      coverFocus: p.coverFocus ? checkFocus(p.coverFocus) : undefined,
      props: values(p.props, schema, standalone),
      blocks: section(p.blocks, p.id),
      db: p.db ? database(p.db, p.id) : undefined,
      titleLinks: p.titleLinks?.flatMap((l) => {
        const url = href(l.url)
        return url && typeof l.label === 'string' ? [{ url, label: prose(l.label) }] : []
      }),
      links: p.links?.flatMap((l) => {
        const id = ref(l.id)
        return id ? [{ id, view: view(l.id, l.view) }] : []
      }),
      template: (!standalone && p.kind === 'row' && p.template === true) || undefined,
      folder: (p.kind === 'page' && p.folder === true) || undefined,
      meeting: p.meeting === true || undefined,
      wide: p.wide === true,
      small: p.small === true,
      font: ['mono', 'serif'].includes(p.font) ? p.font : 'default',
      // Older Folio versions expect full page records when reading the optional ZIP.
      created: stamp,
      updated: stamp,
      createdBy: 'Folio',
      updatedBy: 'Folio',
      rev: 1,
      trashed: null,
      locked: false,
      favourite: false,
    }
  })
  return { pages: copies, assets, detached, inactive }
}
