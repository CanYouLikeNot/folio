// Exercise the shipped web assets with synthetic data. No physical device is granted access.
import { chromium, webkit } from 'playwright'
import { mkdtempSync, rmSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { Workspace } from '../core/store.ts'
import { newDatabase } from '../core/types.ts'
import { phoneServer } from '../desktop/phone/server.ts'
import { phoneUrl, port, network } from '../desktop/phone/network.ts'
const assets = JSON.parse(readFileSync('build/phone-assets.json', 'utf8'))
const shots = process.env.FOLIO_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
async function run(browserType) {
  const root = mkdtempSync(join(tmpdir(), 'folio-phone-ui-'))
  const db = new Workspace(root, 'Folio Mobile')
  const desktop = new Workspace(root, 'Desktop')
  const page = db.create({
    title: 'Field notes',
    favourite: true,
    icon: 'symbol:notebook:teal',
    cover: 'forest',
    markdown:
      'A **quiet** morning.\n\n## Trail plan\n\n- [ ] Pack lunch\n- [x] Check the forecast\n\n> Bring water.\n\nA long line ' +
      'A'.repeat(90),
  })
  db.create({ title: 'Results', markdown: '| Trail | Miles |\n| --- | --- |\n| Valley | 15 |' })
  const dbPage = db.create({ title: 'Weekend projects', kind: 'database', db: newDatabase(true) })
  const row = db.create({ parent: dbPage.id, title: 'Book train', props: { Due: '2000-01-01' } })
  db.create({ title: 'Packing list', parent: page.id, markdown: 'Tent and rucksack' })
  db.create({ title: 'Locked note', locked: true, markdown: '- [ ] Read only' })
  db.create({ title: 'Studio notes', icon: '🖋️', markdown: '<script>alert(1)</script>' })
  db.create({ title: 'Long title ' + 'b'.repeat(120) })
  // Optional self-loop through the Mac's Tailscale interface. Only this test process maps
  // the Mac to a synthetic peer. The packaged helper always uses the real status map.
  const net = process.env.FOLIO_TEST_MOBILE ? await network() : null
  const host = net?.host || '127.0.0.1',
    device = { id: 'phone', name: 'Phone', ip: host, online: true }
  const grant = { host, dns: net?.dns, mac: 'test', owner: 1, device }
  let allowed = true
  const server = phoneServer(db, grant, assets, async () => ({ ...grant, devices: allowed ? [device] : [] }))
  let browser, p
  const name = browserType.name()
  const snap = async (label) => {
    if (shots && p) await p.screenshot({ path: join(shots, name + '-' + label + '.png') })
  }
  try {
    server.listen(port, host)
    await once(server, 'listening')
    const base = phoneUrl(grant)
    if (process.argv.includes('--simulator')) {
      console.log('Serving simulator sample on ' + base)
      await new Promise((ok) => {
        process.once('SIGTERM', ok)
        process.once('SIGINT', ok)
        setTimeout(ok, 600000).unref()
      })
      return
    }
    browser = await browserType.launch(browserType === chromium ? { channel: 'chrome' } : {})
    p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'en-GB',
    })
    p.setDefaultTimeout(6500)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (![base, 'data:', 'blob:'].some((s) => r.url().startsWith(s))) errors.push('External request')
    })
    p.on('response', (r) => {
      if (!r.ok()) console.log('Response', r.status(), new URL(r.url()).pathname)
    })
    const button = (s) => p.getByRole('button', { name: s, exact: true })
    const click = async (s) => button(s).first().tap()
    const link = (s) => p.getByRole('link', { name: s, exact: true }).first().tap()
    const heading = (s) => p.getByRole('heading', { name: s, exact: true }).first().waitFor()
    const label = (s) => p.getByLabel(s, { exact: true }).first()
    const saved = () => p.getByRole('dialog').waitFor({ state: 'hidden' })
    const widths = async () => {
      for (const [width, height] of [
        [320, 650],
        [844, 390],
        [768, 1024],
        [390, 844],
      ]) {
        await p.setViewportSize({ width, height })
        await p.waitForTimeout(70)
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'Overflow at ' + width + ' on ' + p.url(),
        )
      }
    }
    await p.goto(base)
    await heading('My workspace')
    await widths()
    await snap('home')
    const manifest = await (await fetch(base + 'manifest.webmanifest')).json()
    assert.equal(manifest.display, 'standalone')
    assert.equal(manifest.start_url, '/')
    await link('Field notes')
    await heading('Field notes')
    await widths()
    await snap('page')
    await label('Pack lunch').tap()
    await p.waitForFunction(() => document.querySelector('input[aria-label="Pack lunch"]').checked)
    assert.equal(desktop.checklists(page.id)[0].checked, true)
    await click('Edit')
    await click('Edit A quiet morning.')
    await label('Text 2').fill('sunny')
    await click('Save')
    await saved()
    await p.getByText('sunny', { exact: true }).waitFor()
    assert.equal(desktop.get(page.id).blocks[0].content[1].styles.bold, true)
    await click('Rename page')
    await label('Title').fill('Trail diary')
    await click('Save')
    await saved()
    await heading('Trail diary')
    await click('Done')
    await click('Checklist')
    await label('New text').fill('Pack map\nBring flask')
    await click('Save')
    await saved()
    await label('Bring flask').waitFor()
    assert.equal(desktop.checklists(page.id).length, 4)
    await click('Text')
    await label('New text').fill('Keep this draft')
    const remote = desktop.get(page.id)
    desktop.update(page.id, { title: 'Desktop version' }, remote.rev)
    await click('Save')
    await p.getByRole('alert').filter({ hasText: 'page has changed' }).waitFor()
    assert.equal(await label('New text').inputValue(), 'Keep this draft')
    await snap('conflict')
    await click('Cancel')
    await click('Refresh')
    await heading('Desktop version')
    await click('Photo')
    await label('Photo').setInputFiles({
      name: 'broken.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('not a photo'),
    })
    await click('Save')
    await p.getByRole('alert').filter({ hasText: 'valid JPEG' }).waitFor()
    assert.equal(desktop.attachments(page.id).length, 0)
    await label('Photo').setInputFiles('build/Folio.iconset/icon_256x256.png')
    await label('Caption').fill('Map · 12° 🌲')
    await snap('photo')
    await click('Save')
    await saved()
    await p.locator('figcaption').filter({ hasText: 'Map · 12° 🌲' }).waitFor()
    await p.locator('figure img').scrollIntoViewIfNeeded()
    await p.waitForFunction(() => document.querySelector('figure img')?.naturalWidth === 256)
    assert.equal(desktop.attachments(page.id)[0].type, 'image/jpeg')
    await widths()
    await link('Packing list')
    await heading('Packing list')
    await click('Back')
    await heading('Desktop version')
    await link('Tasks')
    await click('Overdue')
    await label('Book train').tap()
    await p.getByText('No overdue tasks.').waitFor()
    await click('Done')
    await label('Book train').waitFor()
    assert.equal(desktop.get(row.id).props.Status, 'Done')
    await snap('tasks')
    await link('Search')
    await label('Search workspace').fill('sunny')
    await p.locator('.row').filter({ hasText: 'Desktop version' }).tap()
    await heading('Desktop version')
    await link('Pages')
    await link('Weekend projects')
    await heading('Weekend projects')
    await click('Row')
    await label('Title').fill('Pick up keys')
    await click('Save')
    await saved()
    await heading('Pick up keys')
    await click('Edit Status')
    await label('Value').selectOption({ label: 'Done' })
    await click('Save')
    await saved()
    await button('Edit Status').filter({ hasText: 'Done' }).waitFor()
    assert.equal(desktop.children(dbPage.id).length, 2)
    await click('New page')
    await label('Title').fill('A quick note')
    await label('Note').fill('Hello from the phone')
    await click('Save')
    await saved()
    await heading('A quick note')
    await p.reload()
    await heading('A quick note')
    await p.getByText('Hello from the phone').waitFor()
    await link('Pages')
    await link('Results')
    await p.getByRole('columnheader', { name: 'Miles' }).waitFor()
    await p.getByRole('cell', { name: 'Valley' }).waitFor()
    await link('Pages')
    await link('Locked note')
    await heading('Locked note')
    assert.ok(await label('Read only').isDisabled())
    assert.equal(await button('Edit').count(), 0)
    assert.equal(await button('Photo').count(), 0)
    await link('Pages')
    await link('Desktop version')
    await heading('Desktop version')
    await click('Export or import pages')
    await p.getByText('1 page · 1 file').waitFor()
    await label('Include subpages and rows').check()
    await p.getByText('2 pages · 1 file').waitFor()
    await widths()
    await snap('transfer')
    // Exercise the web share boundary without sending data to another application.
    await p.evaluate(() => {
      window.testShare = { mode: 'ok', calls: [] }
      Object.defineProperty(navigator, 'canShare', {
        configurable: true,
        value: ({ files }) => {
          const { mode } = window.testShare
          if (mode === 'throws') throw Error('Unavailable')
          if (mode === 'zip') return files[0].type === 'application/zip'
          return mode !== 'unavailable'
        },
      })
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data) => {
          const { mode, calls } = window.testShare
          if (mode === 'cancel') throw new DOMException('Cancelled', 'AbortError')
          if (mode === 'error') throw new DOMException('No permission', 'NotAllowedError')
          const [file] = data.files
          calls.push({
            keys: Object.keys(data),
            count: data.files.length,
            active: navigator.userActivation?.isActive,
            name: file.name,
            type: file.type,
            bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
          })
        },
      })
    })
    const mode = (value) =>
      p.evaluate((v) => {
        window.testShare.mode = v
      }, value)
    const share = button('Save or share')
    await click('Create file')
    await share.waitFor()
    await widths()
    await snap('direct-share')
    await mode('cancel')
    await share.tap()
    await p.getByRole('link', { name: 'Download .folio' }).waitFor()
    assert.equal(await p.getByRole('alert').count(), 0)
    await mode('error')
    await share.tap()
    await p.getByRole('alert').filter({ hasText: 'Couldn’t open' }).waitFor()
    await mode('ok')
    await share.tap()
    await p.waitForFunction(() => window.testShare.calls.length === 1)
    assert.equal(await p.getByRole('alert').count(), 0)
    const downloadPromise = p.waitForEvent('download')
    await p.getByRole('link', { name: 'Download .folio' }).click()
    const download = await downloadPromise
    assert.equal(download.suggestedFilename(), 'Desktop version.folio')
    const bundle = join(root, 'Transfer.folio')
    await download.saveAs(bundle)
    const first = await p.evaluate(() => window.testShare.calls[0])
    assert.deepEqual(first.keys, ['files'])
    assert.equal(first.count, 1)
    assert.equal(first.name, 'Desktop version.folio')
    assert.equal(first.type, 'application/octet-stream')
    assert.notEqual(first.active, false)
    assert.deepEqual(Buffer.from(first.bytes), readFileSync(bundle))
    await mode('zip')
    await label('Include files').uncheck()
    await p.getByText('2 pages · 0 files').waitFor()
    assert.equal(await share.count(), 0)
    await click('Create file')
    await p.getByText('This browser shares the same pages', { exact: false }).waitFor()
    await share.tap()
    await p.waitForFunction(() => window.testShare.calls.length === 2)
    const zipShare = await p.evaluate(() => window.testShare.calls[1])
    assert.equal(zipShare.name, 'Desktop version.folio.zip')
    assert.equal(zipShare.type, 'application/zip')
    assert.equal(Buffer.from(zipShare.bytes).readUInt32LE(), 0x04034b50)
    await mode('throws')
    await label('Include files').check()
    await p.getByText('2 pages · 1 file').waitFor()
    await click('Create file')
    await p.getByRole('link', { name: 'Download .folio' }).waitFor()
    assert.equal(await share.count(), 0)
    await mode('unavailable')
    await label('Save as ZIP for older Folio versions').check()
    await click('Create file')
    const zipPromise = p.waitForEvent('download')
    await p.getByRole('link', { name: 'Download ZIP' }).click()
    const zipDownload = await zipPromise
    assert.equal(await share.count(), 0)
    await p.evaluate(() => {
      delete navigator.canShare
      delete navigator.share
      delete window.testShare
    })
    console.log(name, 'share gesture, file bytes, cancel, retry, ZIP and unavailable API fallbacks passed')
    assert.equal(zipDownload.suggestedFilename(), 'Desktop version.folio.zip')
    const compatible = join(root, 'Transfer.folio.zip')
    await zipDownload.saveAs(compatible)
    assert.equal(readFileSync(compatible).readUInt32LE(), 0x04034b50)
    await click('Close')
    await link('Pages')
    await click('Import Folio pages')
    const previous = db.list().length
    await label('Choose Folio file').setInputFiles({
      name: 'broken.folio',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('damaged'),
    })
    await p.getByRole('alert').filter({ hasText: 'valid .folio' }).waitFor()
    await label('Choose Folio file').setInputFiles(name === 'webkit' ? compatible : bundle)
    await p.getByText('2 pages · 1 file').waitFor()
    await snap('receive')
    assert.equal(db.list().length, previous)
    await click('Import copies')
    await heading('Desktop version')
    const newId = await p.evaluate(() => location.hash.slice(6))
    assert.notEqual(newId, page.id)
    assert.equal(db.list().length, previous + 2)
    assert.equal(db.children(newId)[0].title, 'Packing list')
    assert.equal(db.attachments(newId)[0].hash, db.attachments(page.id)[0].hash)
    assert.equal(db.checklists(newId).length, 4)
    await p.waitForFunction(() => document.querySelector('figure img')?.naturalWidth === 256)
    await label('Pack lunch').tap()
    await p.waitForFunction(() => !document.querySelector('input[aria-label="Pack lunch"]').checked)
    assert.equal(db.checklists(page.id)[0].checked, true)
    assert.equal(db.checklists(newId)[0].checked, false)
    console.log(
      name,
      'editable page download and import with photo, subpage and independent checklist passed',
    )
    await link('Home')
    await heading('My workspace')
    await p.emulateMedia({ colorScheme: 'dark' })
    await snap('dark')
    allowed = false
    await click('Refresh')
    await p.getByRole('alert').filter({ hasText: 'Access unavailable' }).waitFor()
    assert.deepEqual(errors, [])
    const result = db.verify()
    assert.equal(result.integrity, 'ok')
    assert.equal(result.indexed, result.pages)
    assert.deepEqual(result.badFiles, [])
    assert.deepEqual(result.orphanPages, [])
    console.log(
      name,
      'navigation, edits, conflicts, properties, image validation & upload, tasks, search, reload, widths, locks and access loss passed',
    )
  } catch (e) {
    await snap('failure')
    if (p) console.log((await p.locator('body').innerText()).slice(0, 500))
    throw e
  } finally {
    await browser?.close()
    server.closeAllConnections()
    server.close()
    desktop.close()
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}
for (const type of process.argv.includes('--simulator') ? [webkit] : [webkit, chromium]) await run(type)
