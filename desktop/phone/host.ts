import { readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs'
import type { Workspace } from '../../core/store'
import { render } from './media'
import { followReader, startHelper } from '../readerHost'
import { authorised, network, phoneUrl, type Device, type Grant } from './network'

// A grant belongs to this Mac's profile, never the portable workspace or backups.
export class PhoneHost {
  private grant?: Grant
  private child?: ReturnType<typeof startHelper>
  private qr?: string
  private busy = false
  private closed = false
  private ready = false
  private message = ''
  private retry?: ReturnType<typeof setInterval>
  constructor(
    private db: Workspace,
    private path: string,
  ) {
    if (!existsSync(path)) return
    try {
      const g = JSON.parse(readFileSync(path, 'utf8'))
      if (!g?.device?.id || !g.mac || !g.owner) throw Error()
      this.grant = g
      this.resume()
    } catch {
      this.message = 'Choose your phone again to restore mobile access.'
    }
  }
  get running() {
    return !!this.grant && this.ready
  }
  private resume() {
    void this.connect()
    this.retry ??= setInterval(() => {
      if (!this.child) void this.connect()
    }, 30000)
    this.retry.unref()
  }
  private async connect() {
    if (!this.grant || this.closed || this.busy || this.child) return
    this.busy = true
    const g = this.grant
    try {
      const net = await network()
      if (g.secure && (!net.httpsReady || net.dns !== g.dns))
        throw Error('Check MagicDNS and HTTPS certificates in Tailscale or turn off direct sharing.')
      if (!authorised(net, g, g.device.ip))
        throw Error('Device unavailable. Check Tailscale or revoke access and choose your phone again.')
      if (this.closed || this.grant !== g) return
      const proc = startHelper(this.db)
      this.child = proc
      this.message = g.secure ? 'Starting HTTPS with Tailscale…' : 'Starting…'
      const timeout = setTimeout(
        () => {
          if (this.child === proc) proc.kill()
        },
        g.secure ? 75000 : 10000,
      )
      const stopped = () => {
        clearTimeout(timeout)
        if (this.child !== proc) return
        this.child = undefined
        this.ready = false
        this.message = g.secure
          ? 'Waiting for Tailscale HTTPS. Check the certificate and mobile port or turn off direct sharing. Retrying automatically.'
          : 'Waiting for Tailscale, Node 26 and the mobile port. Retrying automatically.'
      }
      proc.once('error', stopped)
      proc.once('exit', stopped)
      proc.stdin.on('error', () => {})
      proc.stdout.once('data', (data) => {
        if (this.child !== proc || String(data).trim() !== 'ready') return
        clearTimeout(timeout)
        this.ready = true
        followReader(proc)
        void render('qr', Buffer.from(phoneUrl(g)))
          .then((data) => {
            if (this.child === proc) this.qr = 'data:image/png;base64,' + data.toString('base64')
          })
          .catch(() => {})
        this.message = ''
      })
      proc.stdin.write(JSON.stringify({ workspace: g }) + '\n')
    } catch (e) {
      if (this.grant === g) this.message = (e as Error).message
    } finally {
      this.busy = false
    }
  }
  async status() {
    let httpsReady = false
    let devices: Device[] = [],
      message = this.message
    try {
      const net = await network()
      devices = net.devices
      httpsReady = !!net.httpsReady && !!net.dns
      if (this.grant?.secure && (!httpsReady || net.dns !== this.grant.dns))
        message = 'Check MagicDNS and HTTPS certificates in Tailscale or turn off direct sharing.'
      else if (this.grant && !authorised(net, this.grant, this.grant.device.ip))
        message = 'This device or account has changed. Revoke access and select it again.'
    } catch (e) {
      message = (e as Error).message
    }
    return {
      devices,
      message,
      qr: this.qr,
      allowed: this.grant?.device,
      secure: !!this.grant?.secure,
      httpsReady,
      url: this.grant && phoneUrl(this.grant),
      fallback: !this.grant?.secure && this.grant?.dns && phoneUrl({ ...this.grant, dns: undefined }),
      running: this.running && !message,
    }
  }
  async allow(id: string, ip: string) {
    if (this.closed || this.grant || this.busy) throw Error('Check mobile access and try again.')
    this.busy = true
    try {
      const { host, dns, mac, owner, devices } = await network()
      const device = devices.find((d) => d.id === id && d.ip === ip)
      if (!device || this.closed) throw Error('Refresh devices and choose your phone again.')
      this.save({ host, dns, mac, owner, device })
    } finally {
      this.busy = false
    }
    this.resume()
    return this.status()
  }
  private save(grant: Grant) {
    const temp = this.path + '.' + crypto.randomUUID()
    writeFileSync(temp, JSON.stringify(grant), { mode: 0o600, flag: 'wx' })
    try {
      renameSync(temp, this.path)
    } catch (e) {
      unlinkSync(temp)
      throw e
    }
    this.grant = grant
  }
  async sharing(enabled: boolean, deviceId: string) {
    const g = this.grant
    if (!g || this.busy || this.closed || g.device.id !== deviceId || typeof enabled !== 'boolean')
      throw Error('Refresh Mobile and check the selected device.')
    if (enabled === !!g.secure) return this.status()
    this.busy = true
    try {
      const net = await network()
      if (this.closed || this.grant !== g || !authorised(net, { ...g, secure: false }, g.device.ip))
        throw Error('Check the phone and account in Tailscale.')
      if (enabled && (!net.httpsReady || !net.dns))
        throw Error('Enable MagicDNS and HTTPS certificates in Tailscale first.')
      this.save({ ...g, dns: net.dns, secure: enabled })
      const prior = this.child
      this.stop()
      if (prior && prior.exitCode === null && prior.signalCode === null)
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(resolve, 2000)
          prior.once('exit', () => {
            clearTimeout(timeout)
            resolve()
          })
        })
    } finally {
      this.busy = false
    }
    if (this.grant && !this.closed) this.resume()
    return this.status()
  }
  private stop() {
    clearInterval(this.retry)
    this.retry = undefined
    this.qr = undefined
    const proc = this.child
    this.child = undefined
    this.ready = false
    proc?.stdin.end()
    proc?.kill()
  }
  revoke() {
    this.stop()
    if (existsSync(this.path)) unlinkSync(this.path)
    this.grant = undefined
    this.message = ''
    return this.status()
  }
  close() {
    this.closed = true
    this.stop()
  }
}
