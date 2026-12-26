import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { Workspace } from '../core/store'
import { workList, inspect, network, design } from '../core/focus'
import { newDatabase } from '../core/types'
import { refreshBridge } from '../desktop/bridge'
test('Combined tasks include inherited due dates, completed parents and independent checks', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'folio-today-')),
    db = new Workspace(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const root = db.create({ title: 'Tasks', kind: 'database', db: newDatabase(true) })
  const page = db.create({
    title: 'Check',
    parent: root.id,
    props: { Status: 'Done', Due: '2000-01-01' },
    markdown: '- [ ] Keep open',
  })
  db.create({ title: 'Next', parent: root.id, props: { Due: '2000-01-02' } })
  db.create({ title: 'Sample', template: true, markdown: '- [ ] Ignore' })
  const rows = workList(db)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].rank, 0)
  assert.equal(rows.filter((x) => x.parentDone).length, 1)
  assert.equal(network(db, page.id)[0].id, root.id)
})
test('Maintenance is read only and suggested changes preserve data', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'folio-review-')),
    db = new Workspace(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const input = {
    title: 'Manual',
    markdown:
      'Some text. '.repeat(22) +
      '\n\n## Actions\n\n- Write doc\n- [x] Leave alone\n\n## Details\n\n- Ordinary',
  }
  const page = db.create(input)
  db.create(input)
  const serial = db.serial
  assert.ok(inspect(db).some((i) => i.issue === 'Matching text'))
  assert.equal(db.serial, serial)
  const result = design(page, { lead: true, tasks: true, art: true }).patch
  assert.equal(result.blocks![2].type, 'checkListItem')
  assert.deepEqual(result.blocks![3], page.blocks[3])
  assert.deepEqual(result.blocks![5], page.blocks[5])
  assert.deepEqual(JSON.parse(JSON.stringify(page)), db.get(page.id))
  assert.throws(() => design({ ...page, locked: true }, {}))
})
test('Managed bridge refresh respects opt-out and preserves modified installations', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'folio-managed-')),
    src = join(dir, 'files')
  mkdirSync(src)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(refreshBridge(dir, src, src).installed, false)
  const files: Record<string, string> = {}
  for (const name of ['folio-cli.cjs', 'folio-mcp.cjs', 'folio-read', 'folio-meaning', 'clip-host.cjs']) {
    writeFileSync(join(dir, name), 'old')
    writeFileSync(join(src, name), 'new')
    files[name] = createHash('sha256').update('old').digest('hex')
  }
  writeFileSync(join(dir, 'managed.json'), JSON.stringify({ enabled: false, files }))
  assert.equal(refreshBridge(dir, src, src).enabled, false)
  assert.equal(refreshBridge(dir, src, src, true).updated, 5)
  assert.equal(refreshBridge(dir, src, src).updated, 0)
  const target = join(dir, 'folio-cli.cjs')
  writeFileSync(target, 'local')
  assert.throws(() => refreshBridge(dir, src, src), /Custom/)
  assert.equal(readFileSync(target, 'utf8'), 'local')
})
