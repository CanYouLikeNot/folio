import { execFile } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { createServer as createHTTP, type RequestListener } from 'node:http'
import { createServer as createHTTPS } from 'node:https'
import { createServer as createTCP, type Socket } from 'node:net'
import { promisify } from 'node:util'
import { phoneUrl, port, type Grant } from './network'

export type Certificate = { cert: Buffer; key: Buffer }

// Only called after the owner enables HTTPS and Tailscale confirms this exact Mac name.
// Both outputs go to a private pipe. Never put keys in arguments, a file, a log or IPC.
export async function phoneCertificate(dns: string): Promise<Certificate> {
  if (!/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(dns)) throw Error('Check private DNS in Tailscale.')
  try {
    const { stdout: pem } = await promisify(execFile)(
      '/Applications/Tailscale.app/Contents/MacOS/tailscale',
      ['cert', '--cert-file=-', '--key-file=-', '--min-validity=24h', dns],
      {
        encoding: 'buffer',
        timeout: 60000,
        maxBuffer: 64 * 1024,
        env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin', TAILSCALE_BE_CLI: '1' },
      },
    )
    const leaf = new X509Certificate(pem)
    if (!leaf.checkHost(dns, { wildcards: false }) || Date.parse(leaf.validTo) <= Date.now()) throw Error()
    return { cert: pem, key: pem }
  } catch {
    throw Error('Tailscale could not provide a certificate for this Mac.')
  }
}

// Keep the existing device rule and port. An old HTTP shortcut can only open
// the HTTPS home page. No API, document, or file is served over HTTP in this mode.
export function secureListener(
  grant: Grant,
  handler: RequestListener,
  allowed: () => Promise<boolean>,
  credentials: Certificate,
) {
  if (!grant.secure || !grant.dns) throw Error('HTTPS requires a trusted Mac name.')
  const target = phoneUrl(grant)
  const sockets = new Set<Socket>()
  const https = createHTTPS(
    {
      ...credentials,
      minVersion: 'TLSv1.2',
      handshakeTimeout: 10000,
      headersTimeout: 12000,
      requestTimeout: 90000,
    },
    handler,
  )
  const redirect = createHTTP({ headersTimeout: 10000, requestTimeout: 12000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Connection', 'close')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    const host = req.headers.host
    if (
      req.method === 'GET' &&
      req.url === '/' &&
      (host === grant.dns + ':' + port || host === grant.host + ':' + port) &&
      (!req.headers.origin || req.headers.origin === 'http://' + host) &&
      (!req.headers['sec-fetch-site'] ||
        ['none', 'same-origin'].includes(String(req.headers['sec-fetch-site']))) &&
      (await allowed().catch(() => false))
    ) {
      res.writeHead(302, { Location: target })
    } else res.writeHead(403)
    res.end()
  })
  redirect.maxRequestsPerSocket = 1
  const server = createTCP((socket) => {
    if (socket.remoteAddress !== grant.device.ip || socket.localAddress !== grant.host) {
      socket.destroy()
      return
    }
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    const stop = () => socket.destroy()
    socket.on('error', stop)
    socket.setTimeout(10000, stop)
    socket.once('data', (chunk: Buffer) => {
      socket.pause()
      socket.setTimeout(0)
      socket.off('timeout', stop)
      socket.unshift(chunk)
      // TLS ClientHello begins with a handshake record. Other traffic can
      // reach only the fixed, GET-only shortcut redirect.
      const destination = chunk[0] === 22 ? https : redirect
      destination.emit('connection', socket)
      if (destination === redirect) socket.resume()
    })
  })
  server.maxConnections = 20
  server.once('close', () => {
    https.close()
    redirect.close()
  })
  return Object.assign(server, {
    closeAllConnections() {
      for (const socket of sockets) socket.destroy()
    },
    renew(next: Certificate) {
      https.setSecureContext({ ...next, minVersion: 'TLSv1.2' })
    },
  })
}
