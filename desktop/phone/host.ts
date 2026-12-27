import { readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs'
import type { Workspace } from '../../core/store'
import { render } from './media'
import { startHelper } from '../readerHost'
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
      if (!authorised(await network(), g, g.device.ip))
        throw Error('Device unavailable. Check Tailscale or revoke access and choose your phone again.')
      if (this.closed || this.grant !== g) return
      const proc = startHelper(this.db)
      this.child = proc
      this.message = 'Starting…'
      const timeout = setTimeout(() => {
        if (this.child === proc) proc.kill()
      }, 10000)
      const stopped = () => {
        clearTimeout(timeout)
        if (this.child !== proc) return
        this.child = undefined
        this.ready = false
        this.message = 'Waiting for Tailscale, Node 26 and the mobile port. Retrying automatically.'
      }
      proc.once('error', stopped)
      proc.once('exit', stopped)
      proc.stdin.on('error', () => {})
      proc.stdout.once('data', (data) => {
        if (this.child !== proc || String(data).trim() !== 'ready') return
        clearTimeout(timeout)
        this.ready = true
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
    let devices: Device[] = [],
      message = this.message
    try {
      const net = await network()
      devices = net.devices
      if (this.grant && !authorised(net, this.grant, this.grant.device.ip))
        message = 'This device or account has changed. Revoke access and select it again.'
    } catch (e) {
      message = (e as Error).message
    }
    return {
      devices,
      message,
      qr: this.qr,
      allowed: this.grant?.device,
      url: this.grant && phoneUrl(this.grant),
      fallback: this.grant?.dns && phoneUrl({ ...this.grant, dns: undefined }),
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
      const grant = { host, dns, mac, owner, device }
      const temp = this.path + '.' + crypto.randomUUID()
      writeFileSync(temp, JSON.stringify(grant), { mode: 0o600, flag: 'wx' })
      try {
        renameSync(temp, this.path)
      } catch (e) {
        unlinkSync(temp)
        throw e
      }
      this.grant = grant
    } finally {
      this.busy = false
    }
    this.resume()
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
