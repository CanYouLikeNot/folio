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
import { ReaderSession } from '../desktop/readerSession.ts'
import { phoneUrl, port, network } from '../desktop/phone/network.ts'
const assets = JSON.parse(readFileSync('build/phone-assets.json', 'utf8'))
const shots = process.env.FOLIO_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
// Exercise the same self-contained HTML sent to a temporary reader. This
// fixture intercepts every request, without opening a real sharing session.
async function readerJourney(browser) {
  const p = await browser.newPage({
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    isMobile: true,
    colorScheme: 'dark',
  })
  p.setDefaultTimeout(7500)
  const base = 'https://reader.invalid/'
  const html = readFileSync('build/reader.html', 'utf8')
  const errors = []
  let revoked = false,
    remaining = 900000
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', (route) => {
    const r = route.request()
    if (r.url() === base) return route.fulfill({ contentType: 'text/html;charset=utf-8', body: html })
    if (!r.url().startsWith(base + 'read/') || r.headers().authorization !== 'Bearer preview' || revoked)
      return route.fulfill({ status: 404 })
    const parts = [
      { type: 'heading', text: 'Trip notes' },
      { type: 'checkListItem', checked: true, text: 'Book the cottage' },
      { type: 'checkListItem', checked: false, text: 'Check the tides' },
      { type: 'paragraph', text: '<strong>Literal text</strong>' },
      {
        type: 'table',
        rows: [
          ['Journey', 'Distance'],
          ['Coast path', '4 miles'],
        ],
        headerRows: 1,
      },
    ]
    const data =
      r.url() === base + 'read/'
        ? {
            pages: [
              { id: 'a', title: 'Night train' },
              { id: 'b', title: 'Coast path' },
            ],
          }
        : { title: 'Coast path', updated: new Date().toISOString(), parts }
    return route.fulfill({ json: { remaining, ...data } })
  })
  try {
    const link = base + '#preview'
    await p.goto(link)
    const filter = p.getByLabel('Find a page')
    await filter.waitFor()
    assert.equal(p.url(), base)
    await filter.focus()
    // iPhone Mirroring can move the document down as the hardware keyboard
    // engages. Correct only this case. Preserve software keyboards and zoom.
    assert.deepEqual(
      await p.evaluate(() => {
        const v = window.visualViewport
        const h = document.documentElement.clientHeight
        const original = window.scrollTo
        const attempts = []
        try {
          window.scrollTo = (x, y) => attempts.push([x, y])
          const change = (height, y, scale = 1) => {
            Object.defineProperties(v, {
              height: { configurable: true, value: height },
              scale: { configurable: true, value: scale },
            })
            Object.defineProperty(window, 'scrollY', { configurable: true, value: y })
            v.dispatchEvent(new Event('resize'))
          }
          change(h - 250, -8)
          change(h + 303, 12)
          change(h + 303, -303, 1.25)
          change(h + 303, -303)
          return attempts
        } finally {
          delete v.height
          delete v.scale
          delete window.scrollY
          window.scrollTo = original
        }
      }),
      [[0, 0]],
    )
    await filter.fill('wrong')
    await p.getByText('No matching pages.').waitFor()
    await filter.fill('coast')
    assert.equal(await p.locator('#pages button:visible').count(), 1)
    assert.equal(await p.locator('#pages mark').textContent(), 'Coast')
    await p.getByRole('button', { name: 'Coast path' }).tap()
    await p.getByRole('heading', { name: 'Trip notes' }).waitFor()
    assert.equal(await p.locator('article .task').count(), 2)
    assert.equal(await p.locator('article .done').count(), 1)
    assert.equal(await p.locator('article :is(strong,button,a,input,script,img)').count(), 0)
    await p.getByText('<strong>Literal text</strong>').waitFor()
    await p.getByRole('columnheader', { name: 'Journey' }).waitFor()
    await p.getByRole('cell', { name: '4 miles' }).waitFor()
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.getByRole('button', { name: 'All shared pages' }).tap()
    assert.equal(await filter.inputValue(), 'coast')
    await p.getByRole('button', { name: 'Coast path' }).tap()
    const refresh = p.getByRole('button', { name: 'Refresh page' })
    await refresh.waitFor()
    revoked = true
    await refresh.tap()
    await p.getByText('Link unavailable').waitFor()
    assert.equal(await p.locator('article').count(), 0)
    revoked = false
    remaining = 900
    await p.reload()
    await p.getByText('Link unavailable').waitFor()
    // A fragment is consumed on initial navigation. Open the link afresh.
    await p.goto('about:blank')
    await p.goto(link)
    await p.getByText('Session ended').waitFor()
    assert.equal(await p.locator('#pages').count(), 0)
    assert.deepEqual(errors, [])
    console.log(
      browser.browserType().name(),
      'read-only search, plain text, checklists, revoked link and expiry passed',
    )
  } finally {
    await p.close()
  }
}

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
  const host = net?.host || (process.env.FOLIO_TEST_IPV6 === '1' ? '::1' : '127.0.0.1'),
    device = { id: 'phone', name: 'Phone', ip: host, online: true }
  const grant = { host, dns: host === '::1' ? '[::1]' : net?.dns, mac: 'test', owner: 1, device }
  let allowed = true
  const reader = new ReaderSession(readFileSync('build/reader.html', 'utf8'))
  const server = phoneServer(
    db,
    grant,
    assets,
    async () => ({ ...grant, devices: allowed ? [device] : [] }),
    undefined,
    reader,
  )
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
    // An element can be "visible" to automation yet still sit behind the iOS
    // toolbar. Check the actual painted controls before any tap can scroll them.
    async function checkEditor() {
      const original = p.viewportSize()
      for (const [width, height] of [
        [320, 480],
        [568, 300],
        [402, 714],
      ]) {
        await p.setViewportSize({ width, height })
        await p.waitForFunction(() => {
          const box = document.querySelector('.edit-sheet[open]')?.getBoundingClientRect()
          return box && Math.abs(box.bottom - visualViewport.height) < 2
        })
        const ok = await p.evaluate(() => {
          const panel = document.querySelector('.edit-sheet')
          const header = panel.querySelector('header').getBoundingClientRect()
          const fields = panel.querySelector('.editor-fields').getBoundingClientRect()
          const entry = panel.querySelector('textarea').getBoundingClientRect()
          return (
            header.top >= 0 &&
            header.bottom <= fields.top + 1 &&
            entry.top >= fields.top - 1 &&
            entry.top + 40 < fields.bottom &&
            fields.bottom <= innerHeight + 1 &&
            panel.scrollWidth <= panel.clientWidth + 1 &&
            [...panel.querySelectorAll('header button')].every((button) => {
              const rect = button.getBoundingClientRect()
              return (
                rect.left >= 0 &&
                rect.right <= innerWidth + 1 &&
                button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
              )
            })
          )
        })
        assert.ok(ok, 'Editor input or controls obscured at ' + width + ' × ' + height)
      }
      // A software keyboard changes the visible area without changing the layout
      // viewport. Exercise both a stationary viewport and a panned one.
      const visible = await p.evaluate(() => {
        const viewport = window.visualViewport
        const dialog = document.querySelector('.edit-sheet')
        const bounds = (top) => {
          Object.defineProperties(viewport, {
            height: { configurable: true, value: 316 },
            offsetTop: { configurable: true, value: top },
          })
          viewport.dispatchEvent(new Event(top ? 'scroll' : 'resize'))
          const header = dialog.querySelector('header').getBoundingClientRect()
          const box = dialog.querySelector('textarea').getBoundingClientRect()
          return (
            header.top >= top &&
            header.bottom <= box.top &&
            box.top + 44 < top + 316 &&
            dialog.getBoundingClientRect().bottom <= top + 317
          )
        }
        try {
          return bounds(0) && bounds(264)
        } finally {
          delete viewport.height
          delete viewport.offsetTop
          viewport.dispatchEvent(new Event('resize'))
        }
      })
      assert.ok(visible, 'Keyboard covered editor controls')
      await p.setViewportSize(original)
    }
    const widths = async () => {
      for (const [width, height] of [
        [320, 568],
        [568, 320],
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
        const geometry = await p.evaluate(() => {
          const box = (s) => document.querySelector(s)?.getBoundingClientRect()
          const body = box('.page-scroll'),
            actions = box('.actions'),
            nav = box('nav')
          const sheet = document.querySelector('.transfer-sheet[open]')
          const bodyRect = box('.transfer-body'),
            foot = box('.transfer-sheet footer')
          return {
            content: !body || body.bottom <= (actions ?? nav).top + 1,
            controls: !actions || actions.bottom <= nav.top + 1,
            sheet:
              !sheet ||
              (bodyRect.bottom <= foot.top + 1 &&
                foot.bottom <= innerHeight + 1 &&
                box('.transfer-safety')?.top >= foot.top &&
                box('.transfer-safety')?.bottom <= foot.bottom &&
                box('.transfer-sheet footer button')?.bottom <= foot.bottom + 1 &&
                sheet.scrollWidth <= sheet.clientWidth + 1),
          }
        })
        assert.deepEqual(
          geometry,
          { content: true, controls: true, sheet: true },
          'Control overlap at ' + width + ' × ' + height,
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
    await label('New text').waitFor()
    await checkEditor()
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
    await label('Search workspace').waitFor()
    // Focusing during navigation can move the page by a keyboard height in
    // iPhone Mirroring. Let touch users focus the field after the view settles.
    assert.ok(await label('Search workspace').evaluate((field) => document.activeElement !== field))
    await label('Search workspace').pressSequentially('sunny')
    const hit = p.locator('.row').filter({ hasText: 'Desktop version' })
    await hit.locator('mark').filter({ hasText: /sunny/i }).first().waitFor()
    assert.ok(
      await hit
        .locator('small')
        .evaluate(
          (s) => s.getBoundingClientRect().height <= parseFloat(getComputedStyle(s).lineHeight) * 2 + 1,
        ),
    )
    await hit.tap()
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
    await p.setViewportSize({ width: 320, height: 568 })
    await click('Export or import pages')
    await p.getByText('1 page · 1 file').waitFor()
    // On a real phone with a hardware keyboard, Safari reported an extra
    // 303px and a negative offset. A software keyboard does the opposite.
    await p
      .locator('dialog.transfer-sheet')
      .evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
    assert.ok(
      await p.evaluate(() => {
        const viewport = window.visualViewport
        const layout = document.documentElement.clientHeight
        const within = (height, offset) => {
          Object.defineProperties(viewport, {
            height: { configurable: true, value: height },
            offsetTop: { configurable: true, value: offset },
          })
          viewport.dispatchEvent(new Event('resize'))
          const top = Math.max(0, offset)
          const panel = document.querySelector('.transfer-sheet').getBoundingClientRect()
          const footer = document.querySelector('.transfer-sheet footer button').getBoundingClientRect()
          return (
            panel.top >= top - 1 &&
            Math.abs(panel.bottom - Math.min(layout, top + height)) < 2 &&
            footer.bottom <= panel.bottom &&
            footer.top > panel.top + 44 &&
            document.getElementById('root').getBoundingClientRect().height <= layout + 1
          )
        }
        try {
          return within(layout + 303, -303) && within(325, 105)
        } finally {
          delete viewport.height
          delete viewport.offsetTop
          viewport.dispatchEvent(new Event('resize'))
        }
      }),
      'Share controls must stay on screen with either keyboard',
    )
    const contents = p.locator('.folio-totals')
    assert.equal(await contents.getAttribute('aria-expanded'), 'false')
    await contents.tap()
    await p.locator('.folio-asset-line').last().scrollIntoViewIfNeeded()
    assert.ok(
      await p
        .locator('.folio-asset-line')
        .last()
        .evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <=
            document.querySelector('.transfer-sheet footer').getBoundingClientRect().top + 1,
        ),
    )
    await contents.tap()
    await label('Include subpages and rows').check()
    await p.getByText('2 pages · 1 file').waitFor()
    await widths()
    await snap('transfer')
    const actionY = Math.round((await button('Create file').boundingBox()).y)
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
    assert.equal(Math.round((await share.boundingBox()).y), actionY, 'The next action should stay in place')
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
    const preview = p.getByRole('link', { name: /Preview shared pages/ })
    assert.equal(await preview.count(), 0)
    reader.set({ ids: [page.id], expires: Date.now() + 60000 })
    await click('Refresh')
    await preview.waitFor()
    const firstKey = reader.info().token
    assert.equal(await preview.getAttribute('href'), '/preview/#' + firstKey)
    await snap('reader-invitation')
    await preview.tap()
    await heading('Shared pages')
    assert.equal(p.url(), base + 'preview/')
    assert.equal(await p.locator('#pages button').count(), 1)
    await click('Desktop version')
    await heading('Desktop version')
    assert.equal(await p.locator('article .task').count(), 4)
    assert.equal(await p.locator('article :is(a,input,button,img)').count(), 0)
    assert.equal(await p.locator('article strong').first().textContent(), 'sunny')
    await p.locator('.attachment').getByText('Map · 12° 🌲').waitFor()
    assert.ok(!(await p.locator('article').textContent()).includes('folio-asset:'))
    await snap('reader-preview')
    reader.set(null)
    await click('Refresh page')
    await heading('Link unavailable')
    await link('Return to Folio')
    await heading('My workspace')
    assert.equal(await preview.count(), 0)
    reader.set({ ids: [row.id], expires: Date.now() + 60000 })
    assert.notEqual(reader.info().token, firstKey)
    const get = (token, id = '') =>
      fetch(base + 'preview/read/' + id, {
        headers: { Authorization: 'Bearer ' + token },
      })
    assert.equal((await get(firstKey)).status, 404)
    assert.equal((await get(reader.info().token, page.id)).status, 404)
    assert.equal((await get(reader.info().token, '1')).status, 200)
    allowed = false
    assert.equal((await get(reader.info().token, '1')).status, 403)
    console.log(name, 'approved phone preview, scope, separate keys, stop, restart and access loss passed')
    await click('Refresh')
    await p.getByRole('alert').filter({ hasText: 'Access unavailable' }).waitFor()
    assert.deepEqual(errors, [])
    const result = db.verify()
    assert.equal(result.integrity, 'ok')
    assert.equal(result.indexed, result.pages)
    assert.deepEqual(result.badFiles, [])
    assert.deepEqual(result.orphanPages, [])
    await readerJourney(browser)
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
