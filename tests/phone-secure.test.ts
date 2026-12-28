import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { Workspace } from '../core/store'
import { authorised, parseNetwork, phoneUrl, port } from '../desktop/phone/network'
import { phoneServer } from '../desktop/phone/server'
import { phoneCertificate } from '../desktop/phone/secure'

test('The Mac certificate must match the current approved private name', async () => {
  const dns = 'desktop.example.ts.net'
  const self = {
    ID: 'mac',
    UserID: 1,
    OS: 'macOS',
    HostName: 'Mac',
    Online: true,
    TailscaleIPs: ['100.64.0.1'],
    DNSName: dns + '.',
  }
  const peer = { ...self, ID: 'ios', OS: 'iOS', TailscaleIPs: ['100.64.0.2'] }
  const status = {
    BackendState: 'Running',
    Self: self,
    Peer: { peer },
    CurrentTailnet: { MagicDNSEnabled: true },
    CertDomains: [dns],
  }
  const net = parseNetwork(status)
  const grant = { ...net, device: net.devices[0], secure: true }
  assert.ok(net.httpsReady)
  assert.ok(authorised(net, grant, grant.device.ip))
  assert.equal(phoneUrl(grant), 'https://desktop.example.ts.net:47193/')
  for (const broken of [
    { CertDomains: [] },
    { CertDomains: ['other.example.ts.net'] },
    { CurrentTailnet: { MagicDNSEnabled: false } },
  ]) {
    const other = parseNetwork({ ...status, ...broken })
    assert.equal(other.httpsReady, false)
    assert.equal(authorised(other, grant, grant.device.ip), false)
    assert.ok(authorised(other, { ...grant, secure: false }, grant.device.ip))
  }
  assert.ok(!authorised({ ...net, dns: 'other.example.ts.net' }, grant, grant.device.ip))
  for (const name of ['foo.example.org', '--help', 'a.ts.net/path', 'a.b.ts.net\n.example.org'])
    await assert.rejects(phoneCertificate(name), /private DNS/)
})

test('HTTPS uses the approved port, redirects only old shortcuts, rejects wrong origins and survives certificate renewal', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'folio-https-'))
  const db = new Workspace(root, 'Folio Mobile')
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const page = db.create({ title: 'Sample file', markdown: '- [x] Read\n- [ ] Send' })
  const host = '127.0.0.1',
    dns = 'localhost'
  const device = { id: 'ios', name: 'Test', ip: host, online: true }
  const grant = { host, dns, mac: 'mac', owner: 1, device, secure: true }
  let allowed = true
  const check = async () => ({ ...grant, httpsReady: true, devices: allowed ? [device] : [] })
  const pem = join(root, 'test.pem')
  const key = join(root, 'test.key')
  const config = join(root, 'test.cnf')
  writeFileSync(
    config,
    '[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=DNS:localhost\n',
  )
  execFileSync(
    'openssl',
    [
      'req',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-x509',
      '-days',
      '1',
      '-config',
      config,
      '-out',
      pem,
      '-keyout',
      key,
    ],
    { stdio: 'ignore' },
  )
  const cert = readFileSync(pem)
  const combined = Buffer.concat([cert, readFileSync(key)])
  const tls = { cert: combined, key: combined }
  assert.throws(() => phoneServer(db, grant, {}, check), /mismatch/)
  assert.throws(() => phoneServer(db, { ...grant, secure: false }, {}, check, tls), /mismatch/)
  const server = phoneServer(
    db,
    grant,
    { '/': ['text/plain', Buffer.from('app').toString('base64')] },
    check,
    tls,
  )
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  server.listen(0, host)
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const name = dns + ':' + port
  const send = (secure: boolean, path: string, data?: object, extra: Record<string, string> = {}) =>
    new Promise<{ code?: number; body: Buffer; location?: string }>((resolve, reject) => {
      const req = (secure ? https : http)(
        {
          host,
          port: addr.port,
          servername: dns,
          ca: cert,
          agent: false,
          method: data ? 'POST' : 'GET',
          path,
          headers: {
            Host: name,
            ...(data
              ? {
                  'X-Folio': 'workspace',
                  'Content-Type': 'application/json',
                  Origin: (secure ? 'https://' : 'http://') + name,
                }
              : {}),
            ...extra,
          },
        },
        (res) => {
          const parts: Buffer[] = []
          res.on('data', (b) => parts.push(b))
          res.on('end', () =>
            resolve({ code: res.statusCode, body: Buffer.concat(parts), location: res.headers.location }),
          )
          res.on('error', reject)
        },
      )
      req.setTimeout(4000, () => req.destroy(Error('Phone listener timed out')))
      req.on('error', reject)
      req.end(data ? JSON.stringify(data) : undefined)
    })
  for (const Host of [name, host + ':' + port]) {
    const r = await send(false, '/', undefined, { Host })
    assert.equal(r.code, 302)
    assert.equal(r.location, phoneUrl(grant))
    assert.equal(r.body.byteLength, 0)
  }
  for (const target of ['/phone.js', '/api/home', '/api/export', '/download/123/456', '/?forward=other']) {
    assert.equal((await send(false, target)).code, 403)
    assert.equal((await send(false, target, {})).code, 403)
  }
  assert.equal((await send(false, '/', undefined, { Host: 'example.com' })).code, 403)
  assert.equal((await send(true, '/')).body.toString(), 'app')
  assert.equal((await send(true, '/', undefined, { Host: host + ':' + port })).code, 403)
  assert.equal((await send(true, '/api/home', {}, { Origin: 'http://' + name })).code, 403)
  assert.equal((await send(true, '/api/home', {}, { 'Sec-Fetch-Site': 'cross-site' })).code, 403)
  const options = { id: page.id, rev: page.rev, children: true, files: true }
  const preview = await send(true, '/api/export-preview', options)
  assert.equal(preview.code, 200)
  assert.ok('renew' in server)
  server.renew(tls)
  const exported = await send(true, '/api/export', {
    ...options,
    fingerprint: JSON.parse(preview.body.toString()).fingerprint,
  })
  assert.equal(exported.code, 200)
  assert.equal(exported.body.readUInt32LE(), 0x04034b50)
  allowed = false
  assert.equal((await send(true, '/api/home', {})).code, 403)
  assert.equal((await send(false, '/')).code, 403)
})
