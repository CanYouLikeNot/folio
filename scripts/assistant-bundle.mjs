import { zipSync } from 'fflate'
import { readFileSync, writeFileSync } from 'node:fs'

// Keep this list explicit. No workspace, settings or local model belong in a release.
export function assistantBundle(licences = []) {
  const files = [
    'scripts/install-local.py',
    'build/folio-meaning',
    'build/folio-read',
    'dist/folio-mcp.cjs',
    'dist/folio-cli.cjs',
    'dist/clip-host.cjs',
    ...[16, 32, 128].map((size) => 'build/Folio.iconset/icon_' + size + 'x' + size + '.png'),
    ...['manifest.json', 'popup.html', 'popup.css', 'popup.js'].map((name) => 'desktop/clipper/' + name),
    'codex/folio/SKILL.md',
    'codex/folio/agents/openai.yaml',
    'codex/folio/assets/logo.svg',
    'codex/folio/assets/logo.png',
    'docs/Codex.md',
    ...licences,
  ]
  const entries = Object.fromEntries(files.map((file) => ['Folio Assistant/' + file, readFileSync(file)]))
  entries['Folio Assistant/README.txt'] = Buffer.from(`Folio assistant tools for Mac

These optional tools give your chosen assistant read and write access to your local Folio workspace. Content and images the assistant reads enter its session. Only connect a client you trust.

Use Node 26 and Python 3.11 or later. The example uses Python 3.12.
Open Terminal in this extracted folder. To install or update the bridge and register it in Codex, run

python3.12 scripts/install-local.py --bridge-only --configure-codex

For other MCP clients, leave off --configure-codex. Choose a stdio server with the full path to node as the command and the following single argument, with ~ expanded to your home folder.

~/Library/Application Support/Folio/Bridge/folio-mcp.cjs

Restart your client or open a fresh session. Verify the connection in Terminal with

~/.local/bin/folio status
~/.local/bin/folio tools compose_document

See docs/Codex.md for examples. This installation enables managed bridge updates when Folio starts. Disable them under Settings. Restart your assistant to discover new tools. Your pages are preserved.
`)
  writeFileSync('build/Folio-Assistant.zip', zipSync(entries, { level: 6 }))
}
