import { build } from 'esbuild'
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { writeGuide } from './guide.mjs'
import { assets } from './art.mjs'
mkdirSync('dist', { recursive: true })
mkdirSync('build', { recursive: true })
execFileSync('/usr/bin/swiftc', [
  '-O',
  '-target',
  'arm64-apple-macos13.0',
  'desktop/Meaning.swift',
  '-o',
  'build/folio-meaning',
])
execFileSync('/usr/bin/codesign', ['--verify', '--strict', 'build/folio-meaning'])
const tap = 'build/folio-mac-audio'
const swiftTap = 'desktop/MacAudio.swift'
if (!existsSync(tap) || statSync(swiftTap).mtimeMs >= statSync(tap).mtimeMs)
  execFileSync('/usr/bin/swiftc', ['-O', '-target', 'arm64-apple-macos13.0', swiftTap, '-o', tap], {
    stdio: 'inherit',
  })
execFileSync('/usr/bin/codesign', ['--verify', '--strict', tap])
const nativeReader = 'build/folio-read'
const readerSource = 'desktop/ReadDocument.swift'
if (!existsSync(nativeReader) || statSync(readerSource).mtimeMs >= statSync(nativeReader).mtimeMs) {
  execFileSync(
    '/usr/bin/swiftc',
    ['-O', '-target', 'arm64-apple-macos13.0', readerSource, '-o', nativeReader],
    { stdio: 'inherit' },
  )
}
execFileSync('/usr/bin/codesign', ['--verify', '--strict', nativeReader])
if (!process.argv.includes('--quick')) {
  assets()
  writeGuide()
  execFileSync('iconutil', ['-c', 'icns', 'build/Folio.iconset', '-o', 'build/Folio.icns'])
}
copyFileSync('ui/index.html', 'dist/index.html')
const shared = { bundle: true, logLevel: 'info', legalComments: 'linked', minify: !process.env.FOLIO_DEBUG }
// Bundle only the phone UI, app icons and built-in scenes into the isolated Node helper.
await build({
  ...shared,
  platform: 'browser',
  format: 'iife',
  target: ['safari16', 'chrome110'],
  jsx: 'automatic',
  external: ['/coast.svg'],
  entryPoints: ['ui/phone/App.tsx'],
  outfile: 'build/phone.js',
  legalComments: 'inline',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const phone = {}
function add(path, type, file) {
  phone[path] = [type, readFileSync(file).toString('base64')]
}
add('/', 'text/html;charset=utf-8', 'ui/phone/index.html')
add('/manifest.webmanifest', 'application/manifest+json', 'ui/phone/manifest.webmanifest')
add('/phone.js', 'text/javascript;charset=utf-8', 'build/phone.js')
add('/phone.css', 'text/css;charset=utf-8', 'build/phone.css')
add('/icon.png', 'image/png', 'build/Folio.iconset/icon_256x256.png')
add('/large.png', 'image/png', 'build/Folio.iconset/icon_512x512.png')
for (const scene of [
  'coast',
  'summit',
  'dunes',
  'forest',
  'lunar',
  'studio',
  'waves',
  'orchard',
  'city',
  'alpine',
])
  add('/' + scene + '.svg', 'image/svg+xml', 'dist/assets/' + scene + '.svg')
writeFileSync('build/phone-assets.json', JSON.stringify(phone))
const reader = readFileSync('ui/phone/reader.html', 'utf8').replace(
  '<!-- folio-logo -->',
  readFileSync('assets/logo.svg', 'utf8'),
)
writeFileSync('build/reader.html', reader)
await Promise.all([
  build({
    ...shared,
    platform: 'node',
    define: {
      'import.meta.dirname': '__dirname',
      FOLIO_PHONE_ASSETS: JSON.stringify(phone),
      FOLIO_READER_HTML: JSON.stringify(reader),
    },
    format: 'cjs',
    target: 'node22',
    entryPoints: {
      main: 'desktop/main.ts',
      preload: 'desktop/preload.ts',
      'folio-mcp': 'core/mcp.ts',
      'folio-mobile': 'desktop/reader.ts',
      'folio-cli': 'core/cli.ts',
      'clip-host': 'desktop/clip-host.ts',
    },
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
    external: ['electron', 'original-fs'],
  }),
  build({
    ...shared,
    platform: 'browser',
    external: ['folio-app://*'],
    format: 'iife',
    target: 'chrome136',
    jsx: 'automatic',
    entryPoints: ['ui/App.tsx'],
    outfile: 'dist/ui.js',
    assetNames: 'assets/[name]-[hash]',
    loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file', '.svg': 'dataurl', '.png': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
    logLimit: 5,
  }),
])
