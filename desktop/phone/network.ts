import { execFile } from 'node:child_process'
import { isIPv4 } from 'node:net'
import { promisify } from 'node:util'

export const port = 47193
export type Device = { id: string; name: string; ip: string; online: boolean }
export type Network = {
  host: string
  dns?: string
  mac: string
  owner: number
  devices: Device[]
  httpsReady?: boolean
}
export type Grant = Omit<Network, 'devices' | 'httpsReady'> & { device: Device; secure?: boolean }
type NodeInfo = {
  DNSName?: string
  ID: string
  UserID: number
  OS: string
  HostName: string
  TailscaleIPs?: string[]
  Online: boolean
  Expired?: boolean
  Tags?: string[]
}
function ipOf(node: NodeInfo) {
  return node.TailscaleIPs?.find((s) => isIPv4(s) && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(s))
}
export function parseNetwork(status: {
  BackendState: string
  CurrentTailnet?: { MagicDNSEnabled?: boolean }
  CertDomains?: string[]
  Self: NodeInfo
  Peer?: Record<string, NodeInfo>
}): Network {
  const me = status.Self
  const host = me && ipOf(me)
  if (
    status.BackendState !== 'Running' ||
    !host ||
    !me.ID ||
    !me.Online ||
    me.Expired ||
    !Number.isSafeInteger(me.UserID) ||
    me.UserID <= 0 ||
    me.Tags?.length
  )
    throw Error('Connect Tailscale on this Mac using your personal account.')
  const devices: Device[] = []
  for (const peer of Object.values(status.Peer || {})) {
    const ip = ipOf(peer)
    if (
      !ip ||
      ip === host ||
      !peer.ID ||
      peer.ID === me.ID ||
      peer.UserID !== me.UserID ||
      peer.Tags?.length ||
      peer.Expired ||
      !/^(ios|android)$/i.test(peer.OS)
    )
      continue
    devices.push({ id: peer.ID, name: peer.HostName || peer.OS, ip, online: !!peer.Online })
  }
  const name = me.DNSName?.replace(/\.$/, '').toLowerCase()
  const dns =
    status.CurrentTailnet?.MagicDNSEnabled && name && /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(name)
      ? name
      : undefined
  return {
    host,
    dns,
    httpsReady: !!dns && !!status.CertDomains?.includes(dns),
    mac: me.ID,
    owner: me.UserID,
    devices: devices.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)),
  }
}
export async function network(): Promise<Network> {
  const { stdout } = await promisify(execFile)(
    '/Applications/Tailscale.app/Contents/MacOS/tailscale',
    ['status', '--json'],
    {
      timeout: 4000,
      maxBuffer: 8 * 1024 * 1024,
      env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin', TAILSCALE_BE_CLI: '1' },
    },
  ).catch(() => {
    throw Error('Install and connect Tailscale on this Mac, then refresh devices.')
  })
  return parseNetwork(JSON.parse(stdout))
}
export function authorised(net: Network, grant: Grant, remote: string) {
  return (
    net.host === grant.host &&
    net.mac === grant.mac &&
    net.owner === grant.owner &&
    (!grant.secure || (!!grant.dns && net.dns === grant.dns && !!net.httpsReady)) &&
    remote === grant.device.ip &&
    net.devices.some((d) => d.id === grant.device.id && d.ip === remote)
  )
}
export const phoneUrl = (grant: Grant) =>
  (grant.secure ? 'https://' : 'http://') + (grant.dns || grant.host) + ':' + port + '/'
