import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Check,
  Clock3,
  Copy,
  FileText,
  Link2,
  RefreshCw,
  Search,
  Share,
  ShieldCheck,
  Smartphone,
  Unplug,
} from 'lucide-react'
import type { PhoneHost } from '../desktop/phone/host'
import { Btn, IconOf, run, useApp } from './common'

type Status = Awaited<ReturnType<PhoneHost['status']>>
type Session = NonNullable<ReturnType<typeof import('../desktop/readerHost').mobileState>>

function Address({ url, temporary = false }: { url: string; temporary?: boolean }) {
  const { toast } = useApp()
  const [copied, mark] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => mark(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  async function copy() {
    try {
      await run('copy', { text: url })
      mark(true)
    } catch {
      toast('Select the address and press ⌘C to copy it.')
    }
  }
  return (
    <div className="phone-link">
      <input
        className="reader-link"
        aria-label={temporary ? 'Private reader link' : 'Mobile address'}
        value={url}
        readOnly
        onFocus={(e) => e.target.select()}
      />
      <Btn icon={copied ? Check : Copy} onClick={copy} aria-live="polite">
        {copied ? 'Copied' : temporary ? 'Copy link' : 'Copy address'}
      </Btn>
    </div>
  )
}

// The illustration uses the same built-in coastline as the default workspace cover.
function Devices() {
  return (
    <div className="phone-devices" aria-hidden="true">
      <div className="device-mac">
        <div />
      </div>
      <div className="device-phone">
        <div />
      </div>
    </div>
  )
}

function PhoneAccess({ onChange }: { onChange: (enabled: boolean) => void }) {
  const { flush } = useApp()
  const [state, set] = useState<Status>()
  const [choice, choose] = useState('')
  const [busy, work] = useState(false),
    [error, fail] = useState('')
  const request = useRef(0)
  const selected = state?.devices.find((d) => d.id === choice)
  async function load(op: 'phoneStatus' | 'allowPhone' | 'phoneSharing' | 'revokePhone' = 'phoneStatus') {
    const current = ++request.current
    try {
      if (op !== 'phoneStatus') work(true)
      if (op === 'allowPhone') await flush()
      const data: Status = await run(
        op,
        op === 'phoneSharing'
          ? { id: state?.allowed?.id, enabled: !state?.secure }
          : { id: selected?.id, ip: selected?.ip },
      )
      if (current !== request.current) return
      set(data)
      onChange(Boolean(data.allowed))
      choose((previous) =>
        op === 'phoneStatus' && data.devices.some((d) => d.id === previous) ? previous : '',
      )
      fail('')
    } catch (e) {
      if (current === request.current) fail(String(e))
    } finally {
      if (op !== 'phoneStatus') work(false)
    }
  }
  useEffect(() => {
    if (busy) return
    if (!state) void load()
    const timer = setInterval(
      () => void load(),
      state?.allowed && (!state.running || !state.qr) ? 2000 : 10000,
    )
    return () => clearInterval(timer)
  }, [busy, state?.allowed?.id, state?.running, !!state?.qr])
  const message = error || state?.message
  return (
    <section className="phone-access" aria-label="Private mobile workspace">
      {state?.allowed ? (
        <>
          <div className="phone-device">
            <Smartphone aria-hidden size={23} />
            <span>
              <b dir="auto">{state.allowed.name}</b>
              <small>{state.allowed.ip}</small>
            </span>
            <span className={'phone-state' + (state.running ? ' enabled' : '')} role="status">
              {state.running ? 'Access enabled' : 'Waiting for connection'}
            </span>
          </div>
          {state.running && state.url && (
            <div className="phone-pair">
              <div className="phone-code">
                {state.qr ? (
                  <img src={state.qr} alt="Scan to open Folio on your phone" />
                ) : (
                  <small>Preparing code…</small>
                )}
              </div>
              <div>
                <h3>{state.secure ? 'Open Folio over HTTPS' : 'Open Folio on your phone'}</h3>
                {state.secure ? (
                  <p>
                    Connect Tailscale, scan this code and check the address starts with <b>https://</b>. In
                    Safari, choose <b>Share → Add to Home Screen</b>.
                  </p>
                ) : (
                  <p>
                    Connect Tailscale, then scan the code. For <b>Save or share</b>, enable direct sharing
                    below and scan the new code before adding a Home Screen shortcut.
                  </p>
                )}
                <Address key={state.url} url={state.url} />
                {state.fallback && (
                  <details>
                    <summary>Address not opening?</summary>
                    <p>
                      Check Tailscale on both devices. If private DNS is off, use this address while
                      connected.
                    </p>
                    <input
                      className="reader-link"
                      aria-label="Alternative address"
                      value={state.fallback}
                      readOnly
                      onFocus={(e) => e.target.select()}
                    />
                  </details>
                )}
              </div>
            </div>
          )}
          {message && <p role="alert">{message}</p>}
          <div className="phone-sharing">
            <Share aria-hidden size={18} />
            <div>
              <b>Save and share files</b>
              {state.secure ? (
                <p>
                  Direct sharing is on. Create a file on your phone, then tap <b>Save or share</b> to open the
                  share sheet.
                </p>
              ) : (
                <p>
                  Downloads work without HTTPS. To use the share sheet, Tailscale needs a certificate. The
                  Mac’s DNS name will appear in a public log. Access stays limited to your phone.
                  {!state.httpsReady && ' Enable MagicDNS and HTTPS certificates in Tailscale first.'}
                </p>
              )}
            </div>
            <Btn disabled={busy || (!state.secure && !state.httpsReady)} onClick={() => load('phoneSharing')}>
              {state.secure ? 'Turn off direct sharing' : 'Enable direct sharing'}
            </Btn>
          </div>
          <div className="phone-footer">
            <p>
              Keep Folio open and the Mac awake. Revoking access stops new requests. Open pages and downloads
              may stay on the device.
            </p>
            <Btn
              className="phone-revoke"
              icon={Unplug}
              size={15}
              disabled={busy}
              onClick={() => load('revokePhone')}
            >
              Revoke phone access
            </Btn>
          </div>
        </>
      ) : (
        <>
          <div className="phone-intro">
            <div>
              <h3>Your workspace on your phone</h3>
              <p>
                Read and edit pages, tick off tasks and add photos. Changes save to this Mac while it’s awake
                with Folio open.
              </p>
            </div>
            <Devices />
          </div>
          <div className="phone-step">
            <span aria-hidden>1</span>
            <div>
              <h4>Connect both devices</h4>
              <p>Sign in to the same Tailscale account on your Mac and phone. Turn on Tailscale on both.</p>
            </div>
          </div>
          <div className="phone-step">
            <span aria-hidden>2</span>
            <div>
              <h4>Choose a trusted phone or tablet</h4>
              <p>Match the 100.x address shown in Tailscale on your device.</p>
              <div className="phone-choice">
                <select
                  aria-label="Trusted phone"
                  value={selected?.id || ''}
                  disabled={busy}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">
                    {state || message ? 'Choose your device…' : 'Looking for devices…'}
                  </option>
                  {state?.devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} · {d.ip} · {d.online ? 'Online' : 'Offline'}
                    </option>
                  ))}
                </select>
                <Btn icon={RefreshCw} size={15} disabled={busy} onClick={() => load()}>
                  Refresh devices
                </Btn>
              </div>
              {message ? (
                <p role="alert">{message}</p>
              ) : (
                state &&
                !state.devices.length && (
                  <p role="status">No iOS or Android devices found. Check Tailscale, then refresh devices.</p>
                )
              )}
            </div>
          </div>
          <div className="phone-step">
            <span aria-hidden>3</span>
            <div>
              <h4>Open Folio on your phone</h4>
              <p>After allowing access, scan the code that appears here with your phone camera.</p>
            </div>
          </div>
          <div className="phone-footer">
            <ShieldCheck aria-hidden size={18} />
            <p id="phone-permission">
              <b>Any app on this device can read and edit your workspace</b> until you revoke access. Access
              resumes when Folio opens.
            </p>
            <Btn
              className="primary"
              aria-describedby="phone-permission"
              disabled={!selected || busy}
              onClick={() => load('allowPhone')}
            >
              Allow full access
            </Btn>
          </div>
        </>
      )}
    </section>
  )
}

function Reader({
  session,
  changeSession,
}: {
  session?: Session | null
  changeSession: (session: Session | null) => void
}) {
  const { pages, byId, flush } = useApp()
  const [chosen, choose] = useState<string[]>([])
  const [q, query] = useState('')
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  const [limit, more] = useState(60)
  const matches = pages.filter(
    (p) =>
      !p.template &&
      !p.db &&
      !p.folder &&
      (p.title || 'Untitled').toLowerCase().includes(q.trim().toLowerCase()),
  )
  async function share() {
    if (busy || session === undefined) return
    work(true)
    fail('')
    try {
      if (!session) await flush()
      changeSession(await run(session ? 'stopMobile' : 'startMobile', { ids: chosen }))
    } catch (e) {
      fail(String(e))
    } finally {
      work(false)
    }
  }
  return (
    <section className="phone-reader" aria-label="Temporary reader">
      {session ? (
        <div className="reader-active">
          <Clock3 size={22} aria-hidden />
          <h3>
            Sharing {session.count} {session.count === 1 ? 'page' : 'pages'} until{' '}
            {new Date(session.expires).toLocaleTimeString('en-GB')}
          </h3>
          <p>
            The link works for people who can reach this Mac on the temporary Tailscale port. Closing this
            window keeps the link active.
          </p>
          <Address temporary url={session.url} />
          <p>
            On your approved phone, refresh Home and tap <b>Preview shared pages</b>. This uses your existing
            phone connection.
          </p>
          <details className="reader-selection" open={session.ids.length <= 4}>
            <summary>Shared pages</summary>
            <ul>
              {session.ids.map((id) => {
                const p = byId.get(id)
                const parent = byId.get(p?.parent || '')
                return (
                  <li key={id}>
                    {p ? <IconOf p={p} size={16} /> : <FileText aria-hidden size={16} />}
                    <span dir="auto">{p ? p.title || 'Untitled' : 'Page unavailable'}</span>
                    {p && <small dir="auto">{parent?.title || 'Workspace'}</small>}
                  </li>
                )
              })}
            </ul>
          </details>
        </div>
      ) : (
        <>
          <h3>Read-only access for 15 minutes</h3>
          <p>
            Readers see the current text and properties of selected pages. Attachments stay on this Mac.
            Linked pages are shared only if selected.
          </p>
          <div className="reader-filter">
            <Search aria-hidden size={16} />
            <input
              type="search"
              aria-label="Find pages"
              placeholder="Find pages…"
              value={q}
              onChange={(e) => {
                query(e.target.value)
                more(60)
              }}
            />
            <span role="status">{chosen.length} of 50 selected</span>
            {chosen.length > 0 && (
              <Btn disabled={busy} onClick={() => choose([])}>
                Clear selection
              </Btn>
            )}
          </div>
          <div className="share-pages">
            {matches.slice(0, limit).map((p) => {
              const checked = chosen.includes(p.id)
              const parent = byId.get(p.parent || '')
              return (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy || (!checked && chosen.length >= 50)}
                    onChange={() => choose(checked ? chosen.filter((k) => k !== p.id) : [...chosen, p.id])}
                  />
                  <IconOf p={p} size={16} />
                  <span title={p.title} dir="auto">
                    {p.title || 'Untitled'}
                  </span>
                  <small title={parent?.title} dir="auto">
                    {parent?.title || 'Workspace'}
                  </small>
                </label>
              )
            })}
            {!matches.length && <p>{q ? 'No matching pages.' : 'No pages available.'}</p>}
            {matches.length > limit && <Btn onClick={() => more(limit + 100)}>Show more</Btn>}
          </div>
        </>
      )}
      {!!error && <p role="alert">{error}</p>}
      <div className="phone-footer">
        {session ? <FileText aria-hidden size={17} /> : <Clock3 aria-hidden size={17} />}
        <p>
          {session
            ? 'Stopping blocks new requests. Text already displayed may remain visible.'
            : 'The link stays active if you close this window. You can stop sharing here at any time.'}
        </p>
        <Btn
          className={session ? 'phone-revoke' : 'primary'}
          icon={session ? undefined : Link2}
          size={16}
          disabled={busy || session === undefined || (!session && !chosen.length)}
          onClick={share}
        >
          {session ? 'Stop sharing' : 'Start private reader'}
        </Btn>
      </div>
    </section>
  )
}

export function Mobile() {
  const [reader, select] = useState(false)
  const [enabled, connected] = useState(false)
  const [session, set] = useState<Session | null>()
  const [error, fail] = useState('')
  const generation = useRef(0)
  useEffect(() => {
    async function check() {
      const current = ++generation.current
      try {
        const value = await run('mobileState')
        if (generation.current === current) {
          set(value)
          fail('')
        }
      } catch (e) {
        if (generation.current === current) fail(String(e))
      }
    }
    void check()
    const timer = setInterval(check, 10000)
    return () => {
      generation.current++
      clearInterval(timer)
      window.dispatchEvent(new Event('folio-mobile-change'))
    }
  }, [])
  return (
    <div className="access-settings">
      <div className="access-kind" role="group" aria-label="Mobile access">
        <button
          aria-description={enabled ? 'Access allowed' : undefined}
          aria-pressed={!reader}
          onClick={() => select(false)}
        >
          <Smartphone size={16} aria-hidden /> My phone{' '}
          {enabled && <span aria-hidden title="Access allowed" />}
        </button>
        <button
          aria-description={session ? 'Reader active' : undefined}
          aria-pressed={reader}
          onClick={() => select(true)}
        >
          <BookOpen size={16} aria-hidden /> Temporary reader{' '}
          {session && <span aria-hidden title="Reader active" />}
        </button>
      </div>
      <div hidden={reader}>
        <PhoneAccess onChange={connected} />
      </div>
      <div hidden={!reader}>
        {!!error && <p role="alert">{error}</p>}
        <Reader
          session={session}
          changeSession={(value) => {
            generation.current++
            set(value)
            fail('')
          }}
        />
      </div>
    </div>
  )
}
