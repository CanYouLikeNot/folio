// Explicit integration check. A fresh, empty test profile briefly serves one
// synthetic note to an offline phone on this user's own Tailscale account.
// The real workspace, device and installed profile are never modified.
import { _electron as electron } from 'playwright'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
if (process.env.FOLIO_TEST_MOBILE !== '1')
  throw Error('Set FOLIO_TEST_MOBILE=1 for the isolated Tailscale test.')
const root = mkdtempSync(join(tmpdir(), 'folio-mobile-test-'))
const config = join(root, 'Profile', 'phone-device.json')
const launch = () =>
  electron.launch({
    ...(process.argv[2] ? { executablePath: resolve(process.argv[2]), args: [] } : { args: ['.'] }),
    env: { ...process.env, FOLIO_HOME: root },
  })
let app, p, url
const run = (op, args) => p.evaluate(([op, args]) => window.folio.run(op, args), [op, args])
async function boot() {
  app = await launch()
  p = await app.firstWindow()
  p.setDefaultTimeout(16000)
  await p.locator('.pulse').waitFor()
  const index = await run('index')
  assert.ok(index.path === root && index.pages.every((t) => t.title === 'Mobile sample'))
  await p.locator('.pulse-tools button').filter({ hasText: 'Mobile' }).click()
  await p.locator('.phone-access').waitFor()
}
const address = async () => {
  const link = p.getByLabel('Mobile address')
  await link.waitFor()
  const value = await link.inputValue()
  const qr = p.locator('.phone-pair img')
  await qr.waitFor()
  const src = await qr.getAttribute('src')
  assert.ok(src.startsWith('data:image/png;base64,'))
  const data = Buffer.from(src.split(',')[1], 'base64')
  const decoded = execFileSync(
    '/usr/bin/swift',
    [
      '-e',
      [
        'import Vision',
        'let request=VNDetectBarcodesRequest()',
        'let input=FileHandle.standardInput.readDataToEndOfFile()',
        'try VNImageRequestHandler(data:input).perform([request])',
        'if let code=request.results?.first?.payloadStringValue { print(code) }',
      ].join('\n'),
    ],
    { input: data, encoding: 'utf8', timeout: 60000 },
  )
  assert.ok(decoded.trim() === value, 'The scanned code must match the address exactly')
  const blocked = await fetch(value, { signal: AbortSignal.timeout(4000) })
  assert.equal(blocked.status, 403, 'The Mac itself is not the trusted phone')
  assert.ok(!(await blocked.text()).includes('Mobile sample'))
  return value
}
try {
  await boot()
  assert.equal(existsSync(config), false)
  await run('create', { title: 'Mobile sample', markdown: 'Temporary test only.' })
  const status = await run('phoneStatus')
  assert.ok(!status.allowed && !status.url && !status.running)
  const device = status.devices.find((d) => !d.online)
  assert.ok(device, 'Connect Tailscale and provide an offline test device.')
  await assert.rejects(run('allowPhone', { id: 'absent', ip: device.ip }))
  await assert.rejects(run('allowPhone', { id: device.id, ip: '127.0.0.1' }))
  await p.getByLabel('Trusted phone').selectOption(device.id)
  await p.getByRole('button', { name: 'Allow full access' }).click()
  url = await address()
  assert.equal(JSON.parse(readFileSync(config, 'utf8')).device.id === device.id, true)
  await assert.rejects(run('allowPhone', device))
  await app.close()
  app = null
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(4000) }))
  console.log('Mac approval, QR scan, wrong device denial and quit passed.')
  await boot()
  assert.ok((await address()) === url, 'Expected the same address after relaunch')
  await p.getByRole('button', { name: 'Revoke phone access' }).click()
  await p.getByLabel('Trusted phone').waitFor()
  assert.ok(!existsSync(config))
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(4000) }))
  await app.close()
  app = null
  await boot()
  assert.ok(!(await run('phoneStatus')).allowed)
  assert.equal((await run('index')).pages.length, 1)
  console.log('Stable address on restart, explicit revocation, shutdown and persistence passed.')
} finally {
  await app?.close()
  rmSync(root, { recursive: true, force: true })
}
