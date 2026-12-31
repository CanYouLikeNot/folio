import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Workspace } from '../core/store'
import { stringValue, type Page } from '../core/types'
import { phoneBlock, type PhoneBlock } from './phone/pages'

export interface ReaderSelection {
  ids: string[]
  expires: number
}

export const readerLifetime = 15 * 60 * 1000

// Only pass visible content to the reader. An editable block can also contain
// identifiers, link targets, action definitions and private attachment paths.
function part(b: PhoneBlock, depth: number) {
  const styled = b.runs?.some((r) => r.bold || r.italic || r.code || r.strike)
  return {
    type: b.type,
    text: String(b.text || ''),
    depth,
    level: b.type === 'heading' ? Number(b.level || 1) : undefined,
    checked: b.type === 'checkListItem' ? b.checked : undefined,
    rows: b.rows,
    headerRows: b.rows ? Number(b.headerRows || 0) : undefined,
    runs: styled
      ? b.runs?.map(({ text, bold, italic, code, strike }) => ({ text, bold, italic, code, strike }))
      : undefined,
  }
}

export function readerContent(db: Workspace, page: Page) {
  const schema = page.parent ? db.summary(page.parent)?.db?.fields : undefined
  const properties = Object.entries(page.props).flatMap(([name, raw]) => {
    const type = schema?.find((f) => f.name === name)?.type
    if (type === 'button' || type === 'id') return []
    const value =
      type === 'relation' || type === 'files'
        ? raw && (!Array.isArray(raw) || raw.length)
          ? type === 'files'
            ? 'Files on Mac'
            : 'Linked on Mac'
          : ''
        : stringValue(raw)
    return value ? [{ name, value }] : []
  })
  const parts: ReturnType<typeof part>[] = []
  function append(b: PhoneBlock, depth: number) {
    parts.push(part(b, depth))
    for (const child of b.children) append(child, depth + 1)
  }
  for (const block of page.blocks) append(phoneBlock(block), 0)
  return { properties, parts }
}

// A guest link and a trusted phone preview use independent keys. Only the
// page selection and its original expiry are passed between the two helpers.
export class ReaderSession {
  private selection?: { ids: string[]; expires: number; token: string }
  private policy: string

  constructor(private html: string) {
    const allow = (tag: 'style' | 'script') => {
      const part = html.split('<' + tag + '>')[1]?.split('</' + tag + '>')[0]
      if (!part) throw Error('Missing reader resources.')
      return "'sha256-" + createHash('sha256').update(part.replaceAll('\r\n', '\n')).digest('base64') + "'"
    }
    this.policy =
      "default-src 'none'; connect-src 'self'; script-src " +
      allow('script') +
      '; style-src ' +
      allow('style') +
      "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  }

  set(next: ReaderSelection | null) {
    this.selection = undefined
    if (!next) return
    const { ids, expires } = next
    const remaining = expires - Date.now()
    if (
      !Number.isSafeInteger(expires) ||
      remaining <= 0 ||
      remaining > readerLifetime ||
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 50 ||
      ids.some((id) => typeof id !== 'string' || !/^[\w-]{1,120}$/.test(id))
    )
      return
    this.selection = { ids: [...new Set(ids)], expires, token: randomBytes(32).toString('hex') }
  }

  private current() {
    if (this.selection && Date.now() >= this.selection.expires) this.selection = undefined
    return this.selection
  }

  info() {
    const s = this.current()
    return s && { token: s.token, count: s.ids.length, expires: s.expires }
  }

  serve(db: Workspace, req: IncomingMessage, res: ServerResponse, path: string) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', this.policy)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const deny = () => {
      res.statusCode = 404
      res.end()
    }
    if (req.method !== 'GET') return deny()
    if (path === '/') {
      res.setHeader('Content-Type', 'text/html;charset=utf-8')
      res.end(this.html)
      return
    }
    const s = this.current()
    if (!s || req.headers.authorization !== 'Bearer ' + s.token || !path.startsWith('/read/')) return deny()
    const key = path.slice(6)
    try {
      const remaining = s.expires - Date.now()
      const visible = (p: Omit<Page, 'blocks'>) => !p.template && !p.db && !p.folder && !p.trashed
      res.setHeader('Content-Type', 'application/json')
      if (!key) {
        const pages = s.ids.flatMap((id, index) => {
          const p = db.summary(id)
          return p && visible(p) ? [{ id: String(index + 1), title: p.title || 'Untitled' }] : []
        })
        res.end(JSON.stringify({ remaining, pages }))
        return
      }
      if (!/^[1-9][0-9]?$/.test(key)) return deny()
      const id = s.ids[Number(key) - 1]
      if (!id) return deny()
      const p = db.get(id)
      if (p.id !== id || !visible(p)) return deny()
      res.end(
        JSON.stringify({
          remaining,
          title: p.title || 'Untitled',
          updated: p.updated,
          ...readerContent(db, p),
        }),
      )
    } catch {
      deny()
    }
  }
}
