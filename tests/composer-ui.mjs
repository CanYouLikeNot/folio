import { _electron as electron } from 'playwright'
import { mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const root = mkdtempSync(join(tmpdir(), 'folio-composer-'))
const app = await electron.launch({
  ...(process.argv[2] ? { executablePath: resolve(process.argv[2]), args: [] } : { args: ['.'] }),
  env: { ...process.env, FOLIO_HOME: root },
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.locator('.home-view').waitFor()
  for (const title of [
    'Handover',
    'Research report',
    'Technical guide',
    'Development plan',
    'Meeting notes',
  ]) {
    await page.getByRole('button', { name: 'Templates', exact: true }).first().click()
    await page.locator('.templates button').filter({ hasText: title }).click()
    await page.waitForFunction((title) => document.querySelector('.page-title')?.value === title, title)
    await page.locator('.bn-editor .callout').first().waitFor()
    if (title === 'Research report') {
      await page.locator('.doc-tab-rail').getByText('Limitations').click()
      await page.getByText('Which questions remain unanswered?').waitFor()
    }
    if (title === 'Handover') {
      const check = page.locator('.bn-editor input[type=checkbox]').first()
      await check.click()
      await page.waitForFunction(async () => {
        const p = await window.folio.run('get', {
          id: document.querySelector('article.page-sheet').dataset.id,
        })
        return p.blocks.some((b) => b.type === 'checkListItem' && b.props.checked)
      })
    }
    console.log('Desktop template passed', title)
  }
  assert.deepEqual(errors, [])
} finally {
  await app.close()
  rmSync(root, { recursive: true, force: true })
}
