import { _electron as electron, chromium } from 'playwright'
import { mkdtempSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const root = mkdtempSync(join(tmpdir(), 'folio-focus-'))
const app = await electron.launch({
  ...(process.argv[2] ? { executablePath: resolve(process.argv[2]), args: [] } : { args: ['.'] }),
  env: {
    ...process.env,
    FOLIO_HOME: root,
    FOLIO_RENDER_APP: resolve(
      process.argv[2] || 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron',
    ),
    FOLIO_RENDER_DEV: process.argv[2] ? '0' : '1',
  },
})
let browser
try {
  const p = await app.firstWindow()
  p.setDefaultTimeout(14000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const run = (op, a) => p.evaluate(([op, a]) => window.folio.run(op, a), [op, a])
  const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
  const close = async () => {
    await p.keyboard.press('Escape')
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  const snap = async (name) => {
    if (process.env.FOLIO_SHOTS) await p.screenshot({ path: join(process.env.FOLIO_SHOTS, name + '.png') })
  }
  await p.locator('.pulse').waitFor()
  const source = await run('create', {
    title: 'Vehicle maintenance',
    markdown:
      'Review the service plan.\n\n## Next steps\n\n- Book inspection\n\n## Evidence\n\n- [ ] Record mileage\n\n## Parts\n\nKeep existing parts.',
  })
  const other = await run('create', {
    title: 'Decision log',
    markdown: '[Schedule](folio://page/' + source.id + ')',
  })
  await run('create', {
    title: 'Decision log',
    markdown: '[Missing](folio://page/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)',
  })
  const db = await run('create', {
    title: 'Workshop tasks',
    kind: 'database',
    db: {
      task: true,
      title: 'Task',
      fields: [{ name: 'Status', type: 'status', options: ['Open', 'Done'] }],
      views: [{ id: 'table', type: 'table', name: 'Table' }],
    },
  })
  await run('create', { parent: db.id, title: 'Check brakes' })
  await p.locator('.pulse-task').first().waitFor()
  await p.waitForTimeout(600)
  await snap('daily')
  await click('Task centre')
  await p.getByText('Record mileage', { exact: false }).last().waitFor()
  await p.locator('.focus-row').nth(1).waitFor()
  assert.equal(await p.locator('.focus-row').count(), 2)
  await p.getByLabel('Complete Record mileage').click()
  await p.locator('.focus-row').filter({ hasText: 'Record mileage' }).waitFor({ state: 'hidden' })
  await p.getByLabel('Complete Check brakes').click()
  await p.getByText('No matching items.', { exact: true }).waitFor()
  await close()
  await click('Maintenance')
  await p
    .locator('.focus-row')
    .getByText(/Duplicate title/)
    .first()
    .waitFor()
  await p
    .locator('.focus-row')
    .getByText(/Broken link/)
    .first()
    .waitFor()
  await close()
  await click('Meaning search')
  await p.locator('.focus input').fill('car')
  await click('Find related pages')
  await p.locator('.focus-row').filter({ hasText: 'Vehicle maintenance' }).waitFor()
  await close()
  await click('Connections')
  await p.locator('.focus select').selectOption(source.id)
  await p.locator('.map button').filter({ hasText: 'Decision log' }).waitFor()
  await snap('graph')
  await p.locator('.map button').filter({ hasText: 'Decision log' }).click()
  await p.locator('.map .hub').filter({ hasText: 'Decision log' }).waitFor()
  await close()
  console.log('Home, unified tasks, tick, duplicates, missing links, word embeddings and graph passed')
  const before = await run('get', { id: source.id })
  await click('Design page')
  await p.locator('.focus select').selectOption(source.id)
  await click('Preview layout')
  await p.locator('.compare img').last().waitFor()
  await snap('designer')
  await click('Apply layout')
  await p.getByText('Layout saved').waitFor()
  const after = await run('get', { id: source.id })
  assert.equal(after.blocks[0].type, 'callout')
  assert.equal(after.blocks.filter((b) => b.type === 'checkListItem').length, 2)
  assert.ok(after.blocks.find((b) => b.type === 'toc'))
  await click('Undo layout')
  await p.getByText('Layout saved').waitFor({ state: 'hidden' })
  assert.deepEqual((await run('get', { id: source.id })).blocks, before.blocks)
  await assert.rejects(run('layoutApply', { id: source.id, rev: after.rev, options: { art: true } }))
  await close()
  console.log('Before and after, apply, undo and stale rejection passed')
  if (process.env.FOLIO_TEST_MOBILE) {
    await click('Mobile')
    await click('Temporary reader')
    await p.locator('.share-pages label').filter({ hasText: 'Vehicle maintenance' }).click()
    await click('Start private reader')
    const activeReader = p.getByLabel('Private reader link')
    const url = await activeReader.inputValue()
    assert.equal(await p.locator('.reader-selection li').count(), 1)
    await p.locator('.reader-selection li').filter({ hasText: 'Vehicle maintenance' }).waitFor()
    const fetch = (url, opts = {}) => globalThis.fetch(url, { ...opts, signal: AbortSignal.timeout(4000) })
    const base = new URL(url).origin,
      headers = { Authorization: 'Bearer ' + new URL(url).hash.slice(1) }
    assert.equal((await fetch(base + '/read/')).status, 404)
    assert.equal((await fetch(base + '/read/' + other.id, { headers })).status, 404)
    assert.equal((await fetch(base + '/read/', { method: 'POST', headers })).status, 404)
    assert.equal((await (await fetch(base + '/read/', { headers })).json()).pages.length, 1)
    browser = await chromium.launch({ channel: 'chrome' })
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    await phone.goto(url, { timeout: 8000 })
    await phone.getByText('Vehicle maintenance').click()
    await phone.getByText(/Record mileage/).waitFor()
    assert.ok(await phone.evaluate(() => document.body.scrollWidth <= innerWidth))
    await click('Stop sharing')
    await activeReader.waitFor({ state: 'hidden' })
    await assert.rejects(fetch(base + '/read/', { headers }))
    console.log('Mobile viewport, live Tailscale interface, access limits and shutdown passed')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await app.close()
  rmSync(root, { recursive: true, force: true })
}
