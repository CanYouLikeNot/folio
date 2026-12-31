import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { zipSync, unzipSync } from 'fflate'
import { Workspace, fileUrl } from '../core/store'
import { pageFilename } from '../core/pageFilename'
import { fileBlock, restorePortable, portable } from '../core/transfer'
import { block, blocksText, parseMarkdown } from '../core/blocks'
import { linkedUrl, newDatabase, uid } from '../core/types'
import { dateSpan } from '../core/mentions'
import {
  previewExport,
  exportPages,
  previewImport,
  importPages,
  isPageArchive,
  phoneLimit,
} from '../core/pagePackage'

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'folio-pages-'))
  const db = new Workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  return db
}
function pack(db: Workspace, ids: string[], children = true, files = true, limit?: number) {
  const options = { ids, children, files }
  const preview = previewExport(db, options, limit)
  const data = exportPages(db, options, preview.fingerprint, limit)
  assert.equal(data.length, preview.bytes)
  assert.ok(isPageArchive(data))
  const incoming = previewImport(data, limit)
  assert.deepEqual(incoming.items, preview.items)
  assert.deepEqual(incoming.files, preview.files)
  return {
    preview,
    data,
    importInto: (db: Workspace, parent: string | null = null) =>
      importPages(db, data, incoming.fingerprint, parent, limit),
  }
}
test('only the selection travels, with file contents, internal links, checklists, tables and art', (t) => {
  const db = workspace(t),
    target = workspace(t)
  db.settings({ user: 'PRIVATE author', name: 'PRIVATE workspace' })
  const outside = db.create({ title: 'PRIVATE source' })
  const secret = db.addFile('PRIVATE file', 'text/plain', Buffer.from('PRIVATE attachment'))
  const file = db.addFile('Picture (1).png', 'image/png', Buffer.from('real bytes'))
  const photo = fileBlock(file)
  photo.props!.caption = 'Picture caption'
  const root = db.create({
    title: 'Guide',
    source: 'PRIVATE source URL',
    markdown: 'PRIVATE old',
    parent: outside.id,
    icon: fileUrl(file),
    cover: 'forest',
    wide: true,
    font: 'serif',
    favourite: true,
    reminder: '2030-07-02T11:10:00.000Z',
  })
  const child = db.create({
    title: 'Inside',
    parent: root.id,
    markdown: '## Point\n\n- [x] Test\n- [ ] Check\n\n| Day | Name |\n|---|---|\n| Friday | Bus |',
  })
  const url = linkedUrl(child.id, undefined, child.blocks[0].id)
  db.update(root.id, {
    blocks: [
      ...parseMarkdown('**Go** [there](' + url + ') [elsewhere](' + linkedUrl(outside.id) + ')'),
      block('tabGroup', undefined, {}, [block('tabPanel', 'Details', {}, [photo])]),
      block('pageLink', undefined, { page: child.id }),
      block('syncedPage', undefined, { page: outside.id }),
      block('paragraph', [dateSpan({ day: '2030-05-17', alert: '2030-05-16T08:00:00Z' })]),
      block('button', undefined, { title: 'Action', recipe: 'PRIVATE recipe' }),
      block('paragraph', 'A quoted path ' + fileUrl(secret)),
    ],
  })
  db.comment(root.id, 'PRIVATE comment')
  db.trash(db.create({ title: 'PRIVATE in bin', parent: root.id }).id)
  const serial = db.serial
  const pkg = pack(db, [child.id, root.id, root.id])
  assert.equal(db.serial, serial)
  const raw = Buffer.from(pkg.data).toString()
  for (const s of ['PRIVATE', outside.id, child.id, root.id, file.id, secret.id, 'alert=', '2030-07-02'])
    assert.ok(!raw.includes(s), s)
  assert.equal(pkg.preview.items.length, 2)
  assert.equal(pkg.preview.files.length, 1)
  assert.equal(pkg.preview.inactive, 1)
  assert.equal(pkg.preview.detached, 2)
  const home = target.create({ title: 'Destination' })
  const existing = target.create({ id: root.id, parent: home.id, title: root.title, markdown: 'untouched' })
  const prefs = target.prefs()
  const before = target.get(existing.id)
  const r = pkg.importInto(target, home.id)
  assert.equal(r.count, 2)
  const copy = target.get(r.id)
  assert.equal(copy.parent, home.id)
  assert.equal(copy.title, root.title)
  assert.equal(copy.font, 'serif')
  assert.ok(copy.wide && !copy.favourite && !copy.locked && !copy.reminder && !copy.source)
  const sub = target.get(target.children(copy.id)[0].id)
  assert.deepEqual(
    target.checklists(sub.id).map((c) => c.checked),
    [true, false],
  )
  assert.equal(sub.blocks.at(-1)?.type, 'table')
  assert.equal(copy.blocks[0].content[0].styles.bold, true)
  assert.equal(copy.blocks[0].content[2].href, linkedUrl(sub.id, undefined, sub.blocks[0].id))
  assert.equal(copy.blocks[2].props?.page, sub.id)
  assert.equal(copy.blocks[3].type, 'paragraph')
  assert.equal(copy.blocks[4].content[0].href, 'folio://date/2030-05-17')
  assert.equal(copy.blocks[1].children![0].children![0].props?.caption, 'Picture caption')
  assert.equal(copy.blocks[1].children![0].children![0].props?.url, copy.icon)
  assert.equal(readFileSync(target.file(target.attachments(r.id)[0].id).path, 'utf8'), 'real bytes')
  assert.deepEqual(target.get(existing.id), before)
  assert.deepEqual(target.prefs(), prefs)
  assert.equal(target.comments().length, 0)
  const two = pkg.importInto(target)
  assert.notEqual(two.id, r.id)
  assert.notEqual(target.get(two.id).icon, copy.icon)
  assert.equal(readdirSync(join(target.root, 'Files')).length, 1)
  const omitted = pack(db, [root.id], false, false)
  assert.equal(omitted.preview.files.length, 0)
  assert.equal(omitted.preview.items.length, 1)
  assert.ok(!Buffer.from(omitted.data).includes('real bytes'))
  assert.match(blocksText(target.get(omitted.importInto(target).id).blocks), /Picture caption/)
})
test('multiple databases, self links, views, templates, filters and paired records point to the copies', (t) => {
  const db = workspace(t),
    target = workspace(t)
  const a = uid(),
    b = uid(),
    schema = newDatabase(true),
    other = newDatabase()
  schema.fields.push(
    { name: 'Customer', type: 'relation', relation: b, paired: 'Orders' },
    { name: 'Proof', type: 'files' },
  )
  other.fields.push({ name: 'Orders', type: 'relation', relation: a, paired: 'Customer' })
  const project = db.create({ id: a, title: 'Orders', kind: 'database', db: schema })
  const clients = db.create({ id: b, title: 'Contacts', kind: 'database', db: other })
  const person = db.create({ parent: clients.id, title: 'Alex' })
  const proof = db.addFile('Notes.pdf', 'application/pdf', Buffer.from('test'))
  const row = db.create({
    parent: a,
    title: 'Plan',
    props: { Customer: [person.id], Proof: [fileUrl(proof)] },
  })
  const template = db.create({ parent: a, template: true, title: 'Starter' })
  schema.defaultTemplate = template.id
  schema.views[0].filters = [{ field: 'Customer', op: 'contains', value: person.id }]
  schema.views[0].rowOrder = [row.id]
  schema.views[0].group = 'Customer'
  schema.views[0].groupOrder = [person.id, '']
  schema.views[0].hiddenGroups = ['']
  schema.rules = [{ id: uid(), enabled: true, trigger: 'create', set: { Status: 'Done' } }]
  db.update(project.id, { db: schema })
  const article = db.create({
    title: 'Summary',
    blocks: [
      block('linkedDatabase', undefined, { page: a, view: schema.views[0].id }),
      ...parseMarkdown('[All](' + linkedUrl(a, schema.views[0].id) + ')'),
    ],
  })
  const bundle = pack(db, [article.id, a, b])
  const out = bundle.importInto(target)
  const [note, sales, contacts] = out.roots.map((id) => target.get(id))
  assert.equal(out.count, 6)
  const customer = target.children(contacts.id)[0]
  const order = target.children(sales.id).find((r) => !r.template)!
  assert.deepEqual(customer.props.Orders, [order.id])
  assert.deepEqual(order.props.Customer, [customer.id])
  assert.equal(target.attachments(order.id)[0].name, 'Notes.pdf')
  assert.equal(sales.db!.fields.find((f) => f.name === 'Customer')!.relation, contacts.id)
  assert.equal(target.get(sales.db!.defaultTemplate!).template, true)
  assert.equal(sales.db!.rules, undefined)
  const v = sales.db!.views[0]
  assert.deepEqual(v.rowOrder, [order.id])
  assert.deepEqual(v.groupOrder, [customer.id, ''])
  assert.deepEqual(v.hiddenGroups, [''])
  const selectedRows = pack(db, [row.id, person.id], false).importInto(target)
  const [one, two] = selectedRows.roots.map((id) => target.get(id))
  assert.deepEqual(one.props.Customer, [linkedUrl(two.id)])
  assert.deepEqual(two.props.Orders, [linkedUrl(one.id)])
  assert.equal(target.query(sales.id, v).total, 1)
  assert.equal(note.blocks[0].props?.view, v.id)
  assert.equal(note.blocks[0].props?.page, sales.id)
  assert.equal(note.blocks[1].content[0].href, linkedUrl(sales.id, v.id))
  target.update(order.id, { props: { Customer: [] } })
  assert.deepEqual(target.get(customer.id).props.Orders, [])
  const solo = pack(db, [row.id], false)
  assert.equal(solo.preview.items[0].kind, 'page')
  assert.ok(!Buffer.from(solo.data).includes(person.id))
  assert.deepEqual(target.get(solo.importInto(target).id).props.Customer, [])
  const mobile = pack(db, [a], true, true, phoneLimit)
  assert.equal(mobile.preview.items.length, 2)
  assert.equal(target.get(mobile.importInto(target).id).db?.defaultTemplate, undefined)
})
test('the ZIP variant opens in the earlier Folio backup importer without restoring personal data', (t) => {
  const source = workspace(t),
    fresh = workspace(t),
    existing = workspace(t)
  source.settings({ name: 'secret' })
  const root = source.create({
    title: 'Useful',
    blocks: [fileBlock(source.addFile('list.txt', 'text/plain', Buffer.from('data')))],
  })
  source.create({ title: 'Excluded' })
  existing.create({ title: 'Existing' })
  const { data } = pack(source, [root.id])
  for (const dest of [fresh, existing]) {
    const result = restorePortable(dest, unzipSync(data))
    assert.equal(result.count, 1)
    assert.equal(result.files, 1)
    assert.equal(dest.search('Excluded').length, 0)
    assert.equal(dest.search('Useful').length, 1)
    assert.notEqual(dest.prefs().name, 'secret')
  }
  assert.throws(() => previewImport(portable(source)), /damaged/)
})
test('preview conflicts, damaged data and invalid destinations leave existing work unchanged', (t) => {
  const db = workspace(t),
    receiver = workspace(t)
  const item = db.create({
    title: 'Version 1',
    blocks: [fileBlock(db.addFile('a.txt', 'text/plain', Buffer.from('test')))],
  })
  const options = { ids: [item.id], children: true, files: true }
  const before = previewExport(db, options)
  const { data, importInto } = pack(db, [item.id])
  db.create({ parent: item.id, title: 'New item' })
  assert.throws(() => exportPages(db, options, before.fingerprint), /changed/)
  assert.throws(() => previewExport(db, options, 30), /limit/)
  const dbPage = receiver.create({ kind: 'database' })
  const locked = receiver.create({ locked: true })
  const serial = receiver.serial
  assert.throws(() => importInto(receiver, dbPage.id), /unlocked/)
  assert.throws(() => importInto(receiver, locked.id), /unlocked/)
  assert.throws(() => importPages(receiver, data, 'bad'), /changed/)
  const change = (edit: (m: any) => void) => {
    const entries = unzipSync(data)
    const m = JSON.parse(Buffer.from(entries['Folio.json']).toString())
    edit(m)
    entries['Folio.json'] = Buffer.from(JSON.stringify(m))
    entries['Folio.pages'] = Buffer.from(createHash('sha256').update(entries['Folio.json']).digest('hex'))
    return zipSync(entries, { level: 0 })
  }
  const damaged = unzipSync(data)
  damaged[Object.keys(damaged).find((k) => k.startsWith('Files/'))!][0] ^= 2
  for (const broken of [
    data.slice(16),
    data.slice(0, -15),
    zipSync(damaged, { level: 0 }),
    change((m) => m.pages.push(m.pages[0])),
    change((m) => (m.pages[0].parent = locked.id)),
    change((m) => (m.pages[0].parent = m.pages[0].id)),
    change((m) => (m.files[0].name = '../bad')),
    change((m) => (m.pages[0].blocks[0].props.url = 'file:///bad')),
    change((m) => (m.pages[0].blocks[0].type = 'invalid')),
    change((m) => (m.pages[0].props = { constructor: 'bad' })),
  ]) {
    assert.throws(() => previewImport(broken), /damaged/)
  }
  assert.equal(receiver.serial, serial)
  assert.equal(receiver.list().length, 2)
  assert.equal(readdirSync(join(receiver.root, 'Files')).length, 0)
})
test('a damaged blob already on the receiver cannot be silently reused or overwritten', (t) => {
  const sender = workspace(t),
    receiver = workspace(t)
  const file = sender.addFile('original.txt', 'text/plain', Buffer.from('sound'))
  const root = sender.create({ blocks: [fileBlock(file)] })
  const bundle = pack(sender, [root.id])
  const prior = receiver.addFile(file.name, file.type, Buffer.from('sound'))
  const path = receiver.file(prior.id).path
  writeFileSync(path, 'other')
  const serial = receiver.serial
  assert.throws(() => bundle.importInto(receiver), /existing attachment is damaged/)
  assert.equal(receiver.serial, serial)
  assert.equal(receiver.list().length, 0)
  assert.equal(readFileSync(path, 'utf8'), 'other')
})

test('Phone and Mac suggest the same safe, bounded Folio filename', () => {
  assert.equal(pageFilename('  Walks & tides  ', false), 'Walks & tides.folio')
  assert.equal(pageFilename('..Cliff/walk:map?', true), 'Cliff-walk-map-.folio.zip')
  assert.equal(pageFilename('...', false), 'Untitled.folio')
  assert.equal(pageFilename('', true, 'Folio pages'), 'Folio pages.folio.zip')
  assert.equal(pageFilename('🐚'.repeat(57), false), '🐚'.repeat(55) + '.folio')
  assert.equal(pageFilename('a\u202eb\u2066c\u0000d', false), 'a-b-c-d.folio')
})
