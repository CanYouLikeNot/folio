import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Workspace } from '../core/store'
import { blocksText } from '../core/blocks'
import { stringValue } from '../core/types'

const reader = `<!doctype html><html lang="en-GB"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Folio reader</title>
<style>body{font:17px/1.6 -apple-system,system-ui;margin:30px auto;max-width:720px;padding:0 20px;color:#24383b;background:#faf9f5}header{color:#186959;font-weight:650;letter-spacing:.04em}button,input{font:inherit;padding:12px;background:white;color:inherit;border:1px solid #deded9;border-radius:12px;width:100%;box-sizing:border-box;text-align:left;margin-top:12px}button{cursor:pointer}section{white-space:pre-wrap;overflow-wrap:anywhere}h1{font-size:25px;line-height:1.2}small{color:#59716e}</style>
<header>Folio · Read only</header><main>Opening…</main><script>
const token=location.hash.slice(1);history.replaceState(null,'','/')
const main=document.querySelector('main')
const el=(tag,text)=>{let item=document.createElement(tag);item.textContent=text;main.append(item);return item}
let timer
async function show(id=''){
 clearTimeout(timer)
 try{
 const res=await fetch('/read/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+token},cache:'no-store'})
 if(!res.ok)throw Error()
 const data=await res.json()
 main.replaceChildren()
 if(id){
 el('button','‹ All shared pages').onclick=()=>show()
 el('h1',data.title)
 el('small','Last edited '+new Date(data.updated).toLocaleString())
 el('section',data.body)
 el('button','Refresh page').onclick=()=>show(id)
 }else{
 el('h1','Shared pages')
 let q=el('input','');q.placeholder='Find a page'
 let rows=data.pages.map(p=>{const b=el('button',p.title);b.onclick=()=>show(p.id);return b})
 q.oninput=()=>rows.forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(q.value.toLowerCase()))
 }
 scrollTo(0,0);timer=setTimeout(()=>main.textContent='Session ended.',data.remaining)
 }catch{main.textContent='Link unavailable. Open a fresh link from Folio on the Mac.'}
}
show()
</script></html>`

let active: { url: string; expires: number; count: number; stop: () => void } | undefined
export function stopMobile() {
  active?.stop()
  active = undefined
}
export function mobileState() {
  if (active && Date.now() >= active.expires) stopMobile()
  return active ? { url: active.url, expires: active.expires, count: active.count } : null
}
let starting = false
export async function mobile(db: Workspace, ids: string[]) {
  if (starting || mobileState()) throw Error('Stop the current session first.')
  if (!Array.isArray(ids) || !ids.length || ids.length > 50) throw Error('Select 1 to 50 pages.')
  const allowed = new Set(ids.map((id) => db.get(id).id))
  starting = true
  try {
    const host = await promisify(execFile)(
      '/Applications/Tailscale.app/Contents/MacOS/tailscale',
      ['ip', '-4'],
      { timeout: 4000 },
    )
      .then((r) => r.stdout.trim())
      .catch(() => '')
    if (!/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(host))
      throw Error('Start Tailscale on this Mac and your phone first.')
    const token = randomBytes(32).toString('hex'),
      expires = Date.now() + 15 * 60000
    const server = createServer((req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      )
      res.setHeader('X-Content-Type-Options', 'nosniff')
      const deny = () => {
        res.statusCode = 404
        res.end()
      }
      if (req.method !== 'GET' || req.headers.host !== host + ':' + port || Date.now() >= expires)
        return deny()
      if (req.url === '/') {
        res.setHeader('Content-Type', 'text/html;charset=utf-8')
        res.end(reader)
        return
      }
      if (req.headers.authorization !== 'Bearer ' + token || !req.url?.startsWith('/read/')) return deny()
      res.setHeader('Content-Type', 'application/json')
      const id = req.url.slice(6),
        remaining = expires - Date.now()
      try {
        if (!id) {
          res.end(
            JSON.stringify({
              remaining,
              pages: db
                .list()
                .filter((p) => allowed.has(p.id))
                .map((p) => ({ id: p.id, title: p.title || 'Untitled' })),
            }),
          )
          return
        }
        if (!allowed.has(id)) return deny()
        const p = db.get(id)
        const body = [
          ...Object.entries(p.props).map(([k, v]) => k + ' · ' + stringValue(v)),
          blocksText(p.blocks, true),
        ].join('\n')
        res.end(JSON.stringify({ remaining, title: p.title, updated: p.updated, body }))
      } catch {
        deny()
      }
    })
    let port = 0
    await new Promise<void>((ok, fail) => {
      server.once('error', fail)
      server.listen(0, host, () => ok())
    })
    const address = server.address()
    if (!address || typeof address === 'string') {
      server.close()
      throw Error('Could not open the private reader.')
    }
    port = address.port
    const timer = setTimeout(stopMobile, 15 * 60000)
    active = {
      url: 'http://' + host + ':' + port + '/#' + token,
      expires,
      count: allowed.size,
      stop: () => {
        clearTimeout(timer)
        server.close()
        server.closeAllConnections()
      },
    }
    return mobileState()
  } finally {
    starting = false
  }
}
