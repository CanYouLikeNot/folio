import { createServer, type IncomingMessage, type RequestListener } from 'node:http'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Workspace } from '../../core/store'
import { addPhoto, change, details, find, home, PhoneError, tasks, upload, visible } from './pages'
import { authorised, network, port, type Grant } from './network'
import { secureListener, type Certificate } from './secure'
import { previewExport, exportPages, previewImport, importPages, phoneLimit } from '../../core/pagePackage'
import { render } from './media'
import type { ReaderSession } from '../readerSession'

export type Assets = Record<string, [contentType: string, base64: string]>
const key = z.string().regex(/^[\w-]{1,120}$/)
const query = z.object({ text: z.string().max(500), offset: z.number().int().min(0).max(1000000) })
const MB = 1024 * 1024
async function read(req: IncomingMessage, max: number) {
  if (Number(req.headers['content-length']) > max)
    throw new PhoneError('Choose a smaller file or shorter text.', 413)
  const chunks: Buffer[] = []
  let size = 0
  for await (const data of req) {
    size += data.length
    if (size > max) throw new PhoneError('Choose a smaller file or shorter text.', 413)
    chunks.push(data)
  }
  return Buffer.concat(chunks)
}
async function attachment(db: Workspace, page: string, id: string) {
  visible(db, page)
  const file = db.attachments(page).find((f) => f.id === id)
  if (!file) throw new PhoneError('Attachment unavailable.', 404)
  if (file.size > 50 * MB) throw new PhoneError('Open files over 50 MB on your Mac.', 413)
  const fd = await open(db.file(id).path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await fd.stat()
    if (!info.isFile() || info.size !== file.size) throw new PhoneError('Attachment unavailable.', 404)
    const bytes = await fd.readFile()
    if (createHash('sha256').update(bytes).digest('hex') !== file.hash)
      throw new PhoneError('Check this file on your Mac.')
    return { file, bytes }
  } finally {
    await fd.close()
  }
}
export function phoneServer(
  db: Workspace,
  grant: Grant,
  assets: Assets,
  check = network,
  tls?: Certificate,
  preview?: ReaderSession,
) {
  if (!!grant.secure !== !!tls) throw Error('Mobile transport mismatch.')
  const hosts = (tls ? [grant.dns] : [grant.host, grant.dns]).filter(Boolean).map((s) => s + ':' + port)
  const protocol = tls ? 'https://' : 'http://'
  let uploads = 0,
    downloads = 0
  let incoming: { ticket: string; fingerprint: string; bytes: Buffer } | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  function discard() {
    incoming = undefined
    clearTimeout(expiry)
  }
  // Bound the number of simultaneous image decoders and file buffers.
  const waiting: (() => void)[] = []
  const handle: RequestListener = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self' data: blob:; connect-src 'self'; script-src 'self'; style-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    const json = (data: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json;charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    const deny = () => {
      res.writeHead(403, { 'Content-Type': 'text/plain;charset=utf-8' })
      res.end('Access unavailable. Check Mobile in Folio on your Mac.')
    }
    try {
      const url = req.url || '',
        ip = req.socket.remoteAddress
      const { origin, host } = req.headers
      if (
        !ip ||
        ip !== grant.device.ip ||
        req.socket.localAddress !== grant.host ||
        !host ||
        !hosts.includes(host) ||
        (origin && origin !== protocol + host) ||
        (req.headers['sec-fetch-site'] &&
          !['same-origin', 'none'].includes(String(req.headers['sec-fetch-site'])))
      )
        return deny()
      const allowed = async () => !res.destroyed && authorised(await check(), grant, ip)
      if (!(await allowed())) return deny()
      if (req.method === 'GET') {
        if (preview && url.startsWith('/preview/')) {
          preview.serve(db, req, res, url.slice('/preview'.length))
          return
        }
        if (Object.hasOwn(assets, url)) {
          const [type, data] = assets[url]
          res.writeHead(200, { 'Content-Type': type })
          return res.end(Buffer.from(data, 'base64'))
        }
        const match = url.match(/^\/(image|download)\/([\w-]{1,120})\/([a-f0-9-]{32,36})$/i)
        if (!match) return deny()
        if (downloads >= 2) await new Promise<void>((resolve) => waiting.push(resolve))
        else downloads++
        try {
          if (res.destroyed) return
          const { file, bytes } = await attachment(db, match[2], match[3])
          if (match[1] === 'image') {
            const data = await render('preview', bytes)
            res.writeHead(200, { 'Content-Type': 'image/jpeg' })
            return res.end(data)
          }
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Security-Policy': "sandbox; default-src 'none'",
            'Content-Disposition':
              "attachment; filename*=UTF-8''" + encodeURIComponent(file.name).replaceAll("'", '%27'),
          })
          return res.end(bytes)
        } finally {
          const next = waiting.shift()
          if (next) next()
          else downloads--
        }
      }
      if (
        req.method !== 'POST' ||
        origin !== protocol + host ||
        req.headers['x-folio'] !== 'workspace' ||
        req.headers['content-encoding']
      )
        return deny()
      if (url === '/api/import-preview') {
        if (req.headers['content-type'] !== 'application/octet-stream') return deny()
        if (uploads) throw new PhoneError('Wait for the current upload to finish.', 429)
        uploads++
        try {
          const bytes = await read(req, phoneLimit)
          if (!(await allowed())) return deny()
          try {
            const preview = previewImport(bytes, phoneLimit)
            discard()
            const ticket = randomUUID()
            incoming = { ticket, bytes, fingerprint: preview.fingerprint }
            expiry = setTimeout(discard, 5 * 60 * 1000)
            expiry.unref()
            return json({ ticket, preview })
          } catch {
            throw new PhoneError('Choose a valid .folio file or Folio pages ZIP.')
          }
        } finally {
          uploads--
        }
      }
      if (url === '/api/photo') {
        if (req.headers['content-type'] !== 'application/octet-stream') return deny()
        if (uploads) throw new PhoneError('Wait for the current upload to finish.', 429)
        uploads++
        try {
          const info = upload.parse(JSON.parse(decodeURIComponent(String(req.headers['x-folio-photo']))))
          const bytes = await read(req, 24 * MB)
          const jpeg = await render('photo', bytes).catch(() => {
            throw new PhoneError('Choose a valid JPEG, PNG, WebP, TIFF or HEIC photo.')
          })
          if (!(await allowed())) return deny()
          const page = addPhoto(db, info, jpeg)
          return json({ id: page.id, rev: page.rev })
        } finally {
          uploads--
        }
      }
      if (req.headers['content-type'] !== 'application/json') return deny()
      const data = JSON.parse((await read(req, 512 * 1024)).toString('utf8'))
      if (!(await allowed())) return deny()
      if (url === '/api/cancel-import' || url === '/api/import') {
        if (!incoming || data?.ticket !== incoming.ticket)
          throw new PhoneError('Choose the Folio file again. The preview expired.', 409)
        if (url === '/api/cancel-import') {
          discard()
          return json({ ok: true })
        }
        const parent = key.nullable().parse(data.parent)
        if (parent) visible(db, parent)
        try {
          const result = importPages(db, incoming.bytes, incoming.fingerprint, parent, phoneLimit)
          discard()
          return json(result)
        } catch {
          throw new PhoneError('Could not import these pages. Check the destination on your Mac.')
        }
      }
      if (url === '/api/export-preview' || url === '/api/export') {
        const a = z
          .object({
            id: key,
            rev: z.number().int().positive(),
            children: z.boolean(),
            files: z.boolean(),
            fingerprint: z.string().length(64).optional(),
          })
          .parse(data)
        const selection = { ids: [a.id], children: a.children, files: a.files }
        const preview = url === '/api/export-preview'
        if (!preview && !a.fingerprint) throw new PhoneError('Review the file first.')
        try {
          const result = db.readSnapshot(() => {
            if (visible(db, a.id).rev !== a.rev)
              throw new PhoneError('The page changed. Refresh and try again.', 409)
            return preview
              ? previewExport(db, selection, phoneLimit)
              : exportPages(db, selection, a.fingerprint!, phoneLimit)
          })
          if (!(result instanceof Uint8Array)) return json(result)
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="pages.folio"',
            'Content-Security-Policy': "sandbox; default-src 'none'",
          })
          return res.end(result)
        } catch (e) {
          if (e instanceof PhoneError) throw e
          if (e instanceof Error && e.message.includes('selection has changed'))
            throw new PhoneError('The selection changed. Open a fresh preview.', 409)
          throw new PhoneError(
            'Check the attachments or choose fewer pages. Use the Mac for files over 32 MB.',
          )
        }
      }
      if (url === '/api/change') {
        const page = change(db, data)
        return json({ id: page.id, rev: page.rev })
      }
      const answer = db.readSnapshot(() => {
        switch (url) {
          case '/api/home':
            return { ...home(db), reader: preview?.info() }
          case '/api/page':
            return details(db, key.parse(data?.id))
          case '/api/tasks':
            return tasks(db)
          case '/api/find': {
            const q = query.parse(data)
            return find(db, q.text, q.offset)
          }
          default:
            throw new PhoneError('Unknown request.', 404)
        }
      })
      return json(answer)
    } catch (e) {
      if (res.destroyed || res.headersSent) return
      if (e instanceof PhoneError) return json({ error: e.message }, e.status)
      if (e instanceof z.ZodError || e instanceof SyntaxError || e instanceof URIError)
        return json({ error: 'Invalid request.' }, 400)
      json({ error: 'Unable to complete this action. Check the page and Tailscale on your Mac.' }, 503)
    }
  }
  const server = tls
    ? secureListener(grant, handle, async () => authorised(await check(), grant, grant.device.ip), tls)
    : createServer({ headersTimeout: 12000, requestTimeout: 90000 }, handle)
  server.once('close', discard)
  server.maxConnections = 20
  return server
}
