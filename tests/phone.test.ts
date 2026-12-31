import { test } from 'node:test'
import { get } from 'node:http'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { Workspace, fileUrl } from '../core/store'
import { block } from '../core/blocks'
import { newDatabase } from '../core/types'
import { authorised, parseNetwork, phoneUrl } from '../desktop/phone/network'
import { phoneServer } from '../desktop/phone/server'
import { ReaderSession, readerLifetime } from '../desktop/readerSession'
import { home, addPhoto, change, details, find, tasks } from '../desktop/phone/pages'

function fixture(t: { after: (cb: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-phone-'))
  const db = new Workspace(dir, 'Folio Mobile')
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return db
}
const mac = {
  ID: 'self',
  UserID: 10,
  OS: 'macOS',
  HostName: 'Mac',
  TailscaleIPs: ['100.64.0.2'],
  Online: true,
}
const ios = { ...mac, OS: 'iOS', ID: 'phone', HostName: 'Phone', TailscaleIPs: ['100.127.0.3'] }
test('Only same-account direct Tailscale phones and tablets appear. IP reuse, reassignment and account changes fail closed', () => {
  const status = {
    Self: mac,
    BackendState: 'Running',
    Peer: {
      phone: ios,
      android: { ...ios, ID: 'tablet', OS: 'android', TailscaleIPs: ['100.90.0.2'], Online: false },
      mac,
      other: { ...ios, UserID: 20 },
      tagged: { ...ios, Tags: ['tag:lab'] },
      expired: { ...ios, Expired: true },
      lan: { ...ios, TailscaleIPs: ['192.168.1.12'] },
      invalid: { ...ios, TailscaleIPs: ['100.127.999.99'] },
    },
  }
  const net = parseNetwork(status)
  assert.equal(
    parseNetwork({
      ...status,
      Self: { ...mac, DNSName: 'some-mac.example.ts.net.' },
      CurrentTailnet: { MagicDNSEnabled: true },
    }).dns,
    'some-mac.example.ts.net',
  )
  assert.equal(
    parseNetwork({
      ...status,
      Self: { ...mac, DNSName: 'bad.invalid.' },
      CurrentTailnet: { MagicDNSEnabled: true },
    }).dns,
    undefined,
  )
  assert.deepEqual(
    net.devices.map((d) => d.id),
    ['phone', 'tablet'],
  )
  const grant = { ...net, device: net.devices[0] },
    ip = grant.device.ip
  assert.ok(authorised(net, grant, ip))
  for (const change of [
    { host: '100.64.0.4' },
    { mac: 'other' },
    { owner: 2 },
    { devices: [{ ...grant.device, id: 'other' }] },
    { devices: [] },
  ]) {
    assert.equal(authorised({ ...net, ...change }, grant, ip), false)
  }
  assert.equal(authorised(net, grant, '127.0.0.1'), false)
  for (const s of [
    { BackendState: 'Stopped' },
    { Self: { ...mac, Online: false } },
    { Self: { ...mac, Tags: ['tag:lab'] } },
    { Self: { ...mac, TailscaleIPs: ['0.0.0.0'] } },
  ])
    assert.throws(() => parseNetwork({ ...status, ...s }))
})
test('Phone edits preserve rich spans, native links, check states, children, history and the search index', (t) => {
  const db = fixture(t)
  const page = db.create({
    title: 'Field notes',
    favourite: true,
    markdown: 'A **red** [link](https://example.org)\n\n- [ ] Inspect\n  - [x] Keep',
  })
  const info = details(db, page.id)
  assert.equal(info.blocks[0].runs?.length, 4)
  const draft = {
    id: page.id,
    rev: page.rev,
    op: 'edit',
    block: page.blocks[0].id,
    runs: ['A ', 'green', ' ', 'reference'],
  }
  const next = change(db, draft)
  assert.equal(next.blocks[0].content[1].styles.bold, true)
  assert.equal(next.blocks[0].content[3].href, 'https://example.org')
  assert.deepEqual(next.blocks[1], page.blocks[1])
  assert.deepEqual(db.version(page.id, 1).blocks, page.blocks)
  assert.equal(find(db, 'green', 0)[0]?.id, page.id)
  assert.equal(home(db).favourites.length, 1)
  assert.throws(() => change(db, draft), /changed/)
  assert.throws(() => change(db, { ...draft, rev: next.rev, runs: ['replace'] }), /formatting/)
  const updated = change(db, {
    op: 'check',
    id: page.id,
    rev: next.rev,
    block: page.blocks[1].id,
    checked: true,
  })
  assert.equal(tasks(db).filter((i) => !i.done).length, 0)
  const after = change(db, {
    op: 'append',
    id: page.id,
    rev: updated.rev,
    kind: 'checkListItem',
    text: 'One\nTwo',
  })
  assert.equal(tasks(db).filter((i) => !i.done).length, 2)
  assert.equal(after.blocks.length, page.blocks.length + 2)
  assert.equal(after.updatedBy, 'Folio Mobile')
  assert.throws(() =>
    change(db, { op: 'append', id: page.id, rev: after.rev, kind: 'button', text: 'Action' }),
  )
  const locked = db.update(page.id, { locked: true }, after.rev)
  assert.throws(() => change(db, { ...draft, rev: locked.rev }), /Unlock/)
  assert.throws(
    () => addPhoto(db, { id: page.id, rev: locked.rev, caption: '' }, Buffer.from('test')),
    /Unlock/,
  )
  assert.equal(db.all('SELECT id FROM files').length, 0)
})
test('Mobile properties validate schema revisions, task states and locks. New rows use normal defaults', (t) => {
  const db = fixture(t),
    config = newDatabase(true)
  config.fields.push({ name: 'Cost', type: 'number' }, { name: 'Total', type: 'formula', formula: '2 + 2' })
  const root = db.create({ title: 'Project', kind: 'database', db: config })
  const row = change(db, { op: 'new', parent: { id: root.id, rev: root.rev }, title: 'A', note: 'Notes' })
  assert.equal(row.kind, 'row')
  assert.equal(tasks(db)[0].done, false)
  const p = change(db, { op: 'task', id: row.id, rev: row.rev, dbRev: root.rev, checked: true })
  assert.equal(tasks(db)[0].done, true)
  const field = { op: 'field', name: 'Cost', value: '12.5', id: p.id, rev: p.rev, dbRev: root.rev }
  assert.throws(() => change(db, { ...field, name: 'Total' }))
  assert.throws(() => change(db, { ...field, name: 'Status', value: 'Unknown' }))
  assert.throws(() => change(db, { ...field, value: 'NaN' }))
  const saved = change(db, field)
  assert.equal(saved.props.Cost, 12.5)
  assert.equal(details(db, row.id).props.find((x) => x.name === 'Total')?.value, '4')
  const locked = db.update(root.id, { locked: true }, root.rev)
  assert.throws(() => change(db, { ...field, rev: saved.rev }), /changed/)
  assert.throws(() => change(db, { ...field, rev: saved.rev, dbRev: locked.rev }), /Unlock/)
  assert.equal(tasks(db)[0].locked, true)
})
test('No Bin or template access. Photo tags and attachments stay with the intended page and folder', (t) => {
  const db = fixture(t)
  const folder = db.create({ title: 'Album', folder: true }),
    template = db.create({ title: 'Template', template: true })
  const p = db.create({ title: 'Sample' })
  const bytes = Buffer.from('synthetic')
  const photo = addPhoto(db, { id: p.id, rev: 1, caption: 'Sample caption' }, bytes)
  assert.equal(photo.blocks[0].props?.caption, 'Sample caption')
  const updated = addPhoto(db, { id: folder.id, rev: 1, caption: '' }, bytes)
  assert.ok(updated.folder)
  assert.equal(details(db, folder.id).files.length, 1)
  assert.throws(() => addPhoto(db, { id: p.id, rev: 1, caption: 'Another' }, Buffer.from('new')), /changed/)
  assert.equal(db.all('SELECT id FROM files').length, 1)
  db.trash(p.id)
  for (const id of [p.id, template.id]) {
    assert.throws(() => details(db, id))
    assert.throws(() => change(db, { id, rev: 1, op: 'title', title: 'Change' }))
    assert.ok(!home(db).recent.some((row) => row.id === id))
  }
})
const readerShell = '<style>body{margin:0}</style><script>void 0</script>'
test('Reader sessions rotate keys, cap the selection and never extend its original expiry', (t) => {
  const now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now)
  const guest = new ReaderSession(readerShell)
  const preview = new ReaderSession(readerShell)
  const valid = { ids: ['page', 'page'], expires: now + readerLifetime }
  guest.set(valid)
  preview.set(valid)
  const key = preview.info()!.token
  assert.equal(preview.info()?.count, 1)
  assert.notEqual(key, guest.info()?.token)
  for (const invalid of [
    { ...valid, ids: [] },
    { ...valid, ids: Array(51).fill('page') },
    { ...valid, ids: ['../folder'] },
    { ...valid, expires: valid.expires + 1 },
    { ...valid, expires: now },
    null,
  ]) {
    preview.set(invalid)
    assert.equal(preview.info(), undefined)
    preview.set(valid)
    assert.notEqual(preview.info()?.token, key)
  }
  clock.mock.mockImplementation(() => valid.expires)
  assert.equal(guest.info(), undefined)
  assert.equal(preview.info(), undefined)
})
test('Private HTTP requires a trusted device, exact host and same-origin commands. It only downloads referenced files', async (t) => {
  const db = fixture(t)
  const file = db.addFile('note.html', 'text/html', Buffer.from('<h1>Download only</h1>'))
  const page = db.create({ title: 'Private', blocks: [block('file', undefined, { url: fileUrl(file) })] })
  const other = db.create({ title: 'Other' })
  const host = process.env.FOLIO_TEST_IPV6 === '1' ? '::1' : '127.0.0.1'
  const device = { id: 'phone', name: 'Test', ip: host, online: true }
  const grant = { host, dns: host === '::1' ? '[::1]' : undefined, mac: 'test-mac', owner: 1, device }
  let allow = true
  const reader = new ReaderSession(readerShell)
  const server = phoneServer(
    db,
    grant,
    {},
    async () => ({ ...grant, devices: allow ? [device] : [] }),
    undefined,
    reader,
  )
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  await new Promise<void>((yes, no) =>
    server.once('error', no).listen(Number(new URL(phoneUrl(grant)).port), host, yes),
  )
  const base = phoneUrl(grant)
  // Change only the Host header. Do not resolve localhost to a different loopback listener.
  const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
    get(base, { headers: { Host: 'localhost:' + new URL(base).port } }, (res) => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject)
  })
  assert.equal(wrongHost, 403)
  const headers = { 'X-Folio': 'workspace', 'Content-Type': 'application/json', Origin: new URL(base).origin }
  const post = (url: string, body: unknown, h: Record<string, string> = headers) =>
    fetch(base + 'api/' + url, { method: 'POST', headers: h, body: JSON.stringify(body) })
  const action = { op: 'title', id: page.id, rev: 1, title: 'New' }
  assert.equal((await fetch(base + 'api/home')).status, 403)
  assert.equal((await post('home', {})).status, 200)
  const document = db.create({
    title: 'Reading copy',
    markdown: '- [x] Read this\n\n[Visible label](https://example.org/private-destination)',
  })
  reader.set({ ids: [document.id], expires: Date.now() + 60000 })
  const key = reader.info()!.token
  const read = (id: string, token = key) =>
    fetch(base + 'preview/read/' + id, {
      headers: { Authorization: 'Bearer ' + token },
    })
  const shell = await fetch(base + 'preview/')
  assert.equal(shell.status, 200)
  assert.ok(shell.headers.get('content-security-policy')?.includes("script-src 'sha256-"))
  assert.equal(shell.headers.get('cache-control'), 'no-store')
  assert.equal(await shell.text(), readerShell)
  assert.equal((await read('', 'expired')).status, 404)
  assert.equal((await read(other.id)).status, 404)
  assert.equal((await read(document.id)).status, 404)
  const response = await read('1')
  assert.equal(response.status, 200)
  const text = await response.text()
  assert.ok(
    text.includes('Visible label') && !text.includes('private-destination') && !text.includes(document.id),
  )
  const selection = (await (await read('')).json()) as { pages: { id: string }[] }
  assert.deepEqual(
    selection.pages.map((p) => p.id),
    ['1'],
  )
  db.trash(document.id)
  assert.equal((await read('1')).status, 404)
  assert.deepEqual(((await (await read('')).json()) as any).pages, [])
  reader.set(null)
  assert.equal((await read('')).status, 404)
  assert.equal((await post('change', action, { ...headers, Origin: 'https://example.org' })).status, 403)
  assert.equal((await post('change', action, { Origin: headers.Origin })).status, 403)
  assert.equal((await post('change', action, { ...headers, 'Content-Type': 'text/plain' })).status, 403)
  assert.equal((await post('change', { op: 'trash', id: page.id })).status, 400)
  assert.equal((await post('change', { ...action, title: 'a'.repeat(600000) })).status, 413)
  assert.equal((await post('page', { id: '../../workspace.sqlite' })).status, 400)
  assert.equal((await fetch(base + 'download/' + other.id + '/' + file.id)).status, 404)
  const ok = await fetch(base + 'download/' + page.id + '/' + file.id)
  assert.match(ok.headers.get('content-disposition')!, /^attachment/)
  assert.equal(ok.headers.get('content-type'), 'application/octet-stream')
  assert.equal(ok.headers.get('cache-control'), 'no-store')
  assert.equal(ok.headers.get('access-control-allow-origin'), null)
  const options = { id: page.id, rev: 1, children: true, files: true }
  assert.equal(
    (await post('export-preview', options, { ...headers, Origin: 'https://example.org' })).status,
    403,
  )
  const preview = (await (await post('export-preview', options)).json()) as any
  assert.equal(preview.files.length, 1)
  assert.equal((await post('export', options)).status, 400)
  const exportRequest = { ...options, fingerprint: preview.fingerprint }
  const data = await post('export', exportRequest)
  assert.equal(data.status, 200)
  const bytes = await data.arrayBuffer()
  const start = () =>
    fetch(base + 'api/import-preview', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/octet-stream' },
      body: bytes,
    })
  const ticket = ((await (await start()).json()) as any).ticket
  assert.equal((await post('cancel-import', { ticket })).status, 200)
  assert.equal((await post('import', { ticket, parent: null })).status, 409)
  const second = ((await (await start()).json()) as any).ticket
  assert.equal((await post('import', { ticket: second, parent: other.id })).status, 200)
  assert.equal((await post('import', { ticket: second, parent: other.id })).status, 409)
  assert.equal(db.children(other.id).length, 1)
  const unused = ((await (await start()).json()) as any).ticket
  assert.equal((await post('change', action)).status, 200)
  assert.equal((await post('export', exportRequest)).status, 409)
  assert.equal((await post('change', action)).status, 409)
  allow = false
  assert.equal((await post('import', { ticket: unused, parent: other.id })).status, 403)
  assert.equal((await post('export-preview', options)).status, 403)
  assert.equal(db.children(other.id).length, 1)
  assert.equal((await post('page', { id: page.id })).status, 403)
  assert.equal((await post('change', { ...action, rev: 2 })).status, 403)
  assert.equal(db.get(page.id).rev, 2)
})
