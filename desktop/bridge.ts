import { readFileSync, writeFileSync, existsSync, lstatSync, renameSync, unlinkSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'

const parts = ['folio-mcp.cjs', 'folio-cli.cjs', 'folio-meaning', 'folio-read', 'clip-host.cjs']
const hash = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex')
export function refreshBridge(root: string, dist: string, resources: string, enable?: boolean) {
  const receipt = join(root, 'managed.json')
  if (!existsSync(receipt) || lstatSync(root).isSymbolicLink() || !lstatSync(receipt).isFile())
    return { installed: false }
  const info = JSON.parse(readFileSync(receipt, 'utf8'))
  const replace = (file: string, data: Buffer, mode: number) => {
    const tmp = file + '.' + randomUUID()
    try {
      writeFileSync(tmp, data, { flag: 'wx', mode })
      renameSync(tmp, file)
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp)
    }
  }
  const save = () => replace(receipt, Buffer.from(JSON.stringify(info)), 0o600)
  if (enable !== undefined) {
    info.enabled = enable
    save()
  }
  if (!info.enabled) return { installed: true, enabled: false }
  const pending = []
  for (const name of parts) {
    const file = join(root, name),
      source = join(name.endsWith('.cjs') ? dist : resources, name)
    if (!existsSync(file) || !lstatSync(file).isFile())
      throw Error('Bridge file missing. Reinstall Assistant Tools.')
    const current = hash(file),
      next = hash(source)
    if (current !== info.files[name] && current !== next)
      throw Error('Custom bridge detected. Automatic update skipped.')
    if (current !== next) pending.push({ file, source, name })
    info.files[name] = next
  }
  for (const { file, source, name } of pending)
    replace(file, readFileSync(source), name.endsWith('.cjs') ? 0o600 : 0o700)
  save()
  return { installed: true, enabled: true, updated: pending.length }
}
