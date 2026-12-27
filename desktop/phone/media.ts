import { spawn } from 'node:child_process'
import { basename, join } from 'node:path'
import { homedir } from 'node:os'

export function render(mode: 'photo' | 'preview' | 'qr', input: Buffer) {
  const here = typeof __dirname === 'string' ? __dirname : import.meta.dirname
  const dir = here.includes('/app.asar/')
    ? process.resourcesPath
    : basename(here) === 'Resources'
      ? here
      : join(here, basename(here) === 'dist' ? '..' : '../..', 'build')
  return new Promise<Buffer>((resolve, reject) => {
    const proc = spawn(join(dir, 'folio-read'), [mode], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { HOME: homedir(), PATH: '/usr/bin:/bin' },
    })
    const timer = setTimeout(() => proc.kill('SIGKILL'), 20000)
    const chunks: Buffer[] = []
    let size = 0
    proc.stdout.on('data', (part: Buffer) => {
      size += part.length
      if (size > 24 * 1024 * 1024) proc.kill('SIGKILL')
      else chunks.push(part)
    })
    proc.on('error', reject)
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0 && size) resolve(Buffer.concat(chunks))
      else reject(Error('Could not process image.'))
    })
    proc.stdin.on('error', () => {})
    proc.stdin.end(input)
  })
}
