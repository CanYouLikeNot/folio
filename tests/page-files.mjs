import { _electron as electron } from 'playwright'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(), 'folio-pages-ui-'))
const data = join(dir, 'Folio pages.folio'),
  legacy = join(dir, 'Atlas.folio.zip')
const images = process.env.FOLIO_SHOTS
if (images) mkdirSync(images, { recursive: true })
async function run(profile, fn, executable = process.argv[2]) {
  const app = await electron.launch({
    ...(executable ? { executablePath: resolve(executable), args: [] } : { args: ['.'] }),
    env: { ...process.env, FOLIO_HOME: join(dir, profile) },
  })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(9000)
  const emit = (name, arg) =>
    app.evaluate(
      ({ BrowserWindow }, ev) => BrowserWindow.getAllWindows()[0].webContents.send('folio:event', ...ev),
      [name, arg],
    )
  const call = (op, params) => page.evaluate(([op, a]) => window.folio.run(op, a), [op, params])
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const shot = async (name) => {
    const box = page.getByRole('dialog')
    assert.equal(await box.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
    if (images) await box.screenshot({ path: join(images, name + '.png'), scale: 'css' })
  }
  try {
    await page.locator('.home-view').waitFor()
    await app.evaluate(({ dialog }, dir) => {
      dialog.showSaveDialog = async (_, opts) => ({ canceled: false, filePath: dir + '/' + opts.defaultPath })
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir + '/Folio pages.folio'] })
    }, dir)
    await fn({ app, page, call, emit, click, shot })
    assert.deepEqual(errors, [])
  } catch (e) {
    console.error('Synthetic test window:', (await page.locator('body').innerText()).slice(-750))
    throw e
  } finally {
    await app.close()
  }
}
try {
  await run('sender', async ({ page, call, emit, click, shot }) => {
    const root = await call('create', {
      title: 'Atlas',
      icon: '🌍',
      cover: 'forest',
      markdown: '**Day trip**\n\n- [x] Boots\n- [ ] Water',
    })
    const link = await call('upload', { name: 'route.txt', type: 'text/plain', bytes: [65, 66, 67] })
    await call('create', {
      title: 'Packing list',
      parent: root.id,
      blocks: [{ type: 'file', props: { name: 'route.txt', url: link } }],
    })
    const extra = await call('create', { title: 'Travel plans', kind: 'database' })
    await call('create', { title: 'Check timetable', parent: extra.id })
    await call('create', { title: 'Not selected' })
    await page.reload()
    await page.locator('.home-view').waitFor()
    await emit('open', root.id)
    await page.locator('article[data-id="' + root.id + '"]').waitFor()
    await click('Page options')
    await click('Export…')
    await page.getByText('1 page · 0 files').waitFor()
    const action = page.getByRole('button', { name: 'Export', exact: true })
    const place = async () => Math.round((await action.boundingBox()).y)
    const y = await place()
    await page.getByLabel('Include subpages and rows').check()
    await page.getByText('2 pages · 1 file').waitFor()
    const search = page.getByLabel('Add another page or database')
    await search.fill('a')
    await search.press('ArrowDown')
    await page
      .getByRole('listbox', { name: 'Matching pages' })
      .getByRole('option', { selected: true })
      .waitFor()
    assert.equal(await place(), y, 'Finding a page should not move the export action')
    await search.press('Escape')
    assert.equal(await search.inputValue(), '')
    await search.fill('Travel')
    await search.press('ArrowUp')
    await search.press('Enter')
    await page.getByText('4 pages · 1 file').waitFor()
    await page.getByRole('button', { name: 'Remove Travel plans' }).click()
    await page.getByText('2 pages · 1 file').waitFor()
    await search.fill('Travel')
    await page.locator('.folio-pick button').first().click()
    await page.getByText('4 pages · 1 file').waitFor()
    await shot('share')
    await click('Export')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.ok(existsSync(data))
    assert.ok(!readFileSync(data).includes('Not selected'))
    await emit('export', root.id)
    await page.getByText('1 page · 0 files').waitFor()
    await page.getByLabel('Include subpages and rows').check()
    await page.getByText('2 pages · 1 file').waitFor()
    await page.getByLabel('Save as ZIP for older Folio versions').check()
    await click('Export')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.ok(existsSync(legacy))
    console.log('Page menu, multi-select, cover, subpages, files and older format exported.')
  })
  await run('recipient', async ({ page, call, click, shot, app, emit }) => {
    const home = await call('create', { title: 'Reading list' })
    await call('create', { title: 'Atlas', markdown: 'Different note' })
    await page.reload()
    await page.locator('.home-view').waitFor()
    await click('Import')
    await page.getByText('4 pages · 1 file').waitFor()
    await click('Cancel')
    assert.equal((await call('index')).pages.length, 2)
    const finder = () =>
      app.evaluate(({ app }, path) => app.emit('open-file', { preventDefault() {} }, path), data)
    await finder()
    await page.getByText('4 pages · 1 file').waitFor()
    await page.getByLabel('Search for a destination page').fill('Reading')
    await page.locator('.folio-pick button').first().click()
    await shot('receive')
    await click('Import copies')
    await page.locator('article .bn-editor').first().waitFor()
    const index = await call('index')
    assert.equal(index.pages.length, 6)
    const copy = index.pages.find((p) => p.parent === home.id && p.title === 'Atlas')
    assert.ok(copy)
    assert.equal((await call('get', { id: copy.id })).blocks[1].props.checked, true)
    assert.equal(index.pages.find((p) => p.title === 'Packing list').parent, copy.id)
    assert.equal(
      index.pages.find((p) => p.title === 'Check timetable').parent,
      index.pages.find((p) => p.title === 'Travel plans').id,
    )
    assert.equal(index.pages.find((p) => p.title === 'Travel plans').parent, home.id)
    await finder()
    await page.getByText('4 pages · 1 file').waitFor()
    copyFileSync(legacy, data)
    await click('Import copies')
    await page.getByText(/The file changed/).waitFor()
    await click('Cancel')
    assert.equal((await call('index')).pages.length, 6)
    writeFileSync(data, 'bad file')
    await emit('import')
    await page.getByText(/damaged, incomplete/).waitFor()
    assert.equal((await call('index')).pages.length, 6)
    console.log('Import review, Finder open, cancellation, destination, conflicts and damaged files passed.')
  })
  if (process.env.FOLIO_OLDER_APP)
    await run(
      'older',
      async ({ app, call, click, page }) => {
        await app.evaluate(({ dialog }, path) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
        }, legacy)
        await click('Import')
        await page.locator('article .bn-editor').first().waitFor()
        const items = (await call('index')).pages
        assert.equal(items.length, 2)
        const atlas = items.find((p) => p.title === 'Atlas'),
          child = items.find((p) => p.title === 'Packing list')
        assert.equal(child.parent, atlas.id)
        assert.equal((await call('get', { id: atlas.id })).blocks[1].props.checked, true)
        assert.equal((await call('get', { id: child.id })).blocks[0].props.name, 'route.txt')
        assert.deepEqual((await call('health')).badFiles, [])
        console.log('Older Folio executable imported the ZIP successfully.')
      },
      process.env.FOLIO_OLDER_APP,
    )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
