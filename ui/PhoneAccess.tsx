import { useEffect, useRef, useState } from 'react'
import type { PhoneHost } from '../desktop/phone/host'
import { Btn, run, useApp } from './common'

type Status = Awaited<ReturnType<PhoneHost['status']>>
export function PhoneAccess() {
  const { flush, toast } = useApp()
  const [state, set] = useState<Status>()
  const [choice, choose] = useState('')
  const [busy, work] = useState(false),
    [error, fail] = useState('')
  const request = useRef(0)
  const selected = state?.devices.find((d) => d.id === choice)
  async function load(op = 'phoneStatus') {
    const current = ++request.current
    try {
      if (op !== 'phoneStatus') work(true)
      if (op === 'allowPhone') await flush()
      const data = await run(op, { id: selected?.id, ip: selected?.ip })
      if (current !== request.current) return
      set(data)
      if (op !== 'phoneStatus') choose('')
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
  return (
    <section className="phone-access">
      <strong>Private mobile workspace</strong>
      {state?.allowed ? (
        <>
          <p>
            <b>{state.allowed.name}</b> · {state.allowed.ip} ·{' '}
            {state.running ? 'Access enabled' : 'Waiting for connection'}
          </p>
          {state.running && (
            <>
              <div className="phone-pair">
                {state.qr && <img src={state.qr} alt="Scan to open Folio on your phone" />}
                <div>
                  <p>
                    Connect Tailscale and scan the code or open this address on your phone. In Safari, tap
                    Share → Add to Home Screen.
                  </p>
                  <input
                    className="reader-link"
                    aria-label="Mobile address"
                    value={state.url}
                    readOnly
                    onFocus={(e) => e.target.select()}
                  />
                  <Btn
                    onClick={async () => {
                      await run('copy', { text: state.url })
                      toast('Address copied')
                    }}
                  >
                    Copy address
                  </Btn>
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
            </>
          )}
          <p>
            Keep Folio open and the Mac awake. Revoking stops new requests. Already opened pages and downloads
            may remain on the device.
          </p>
          <Btn disabled={busy} onClick={() => load('revokePhone')}>
            Revoke phone access
          </Btn>
        </>
      ) : (
        <>
          <p>
            Connect both devices to the same Tailscale account. Match the 100.x address shown in Tailscale on
            your phone or tablet. Any app on that device can read and edit the workspace until you revoke
            access here. Access resumes when Folio opens.
          </p>
          <div className="focus-bar">
            <select
              aria-label="Trusted phone"
              value={selected?.id || ''}
              disabled={busy}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Choose your device…</option>
              {state?.devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.ip} · {d.online ? 'Online' : 'Offline'}
                </option>
              ))}
            </select>
            <Btn disabled={busy} onClick={() => load()}>
              Refresh devices
            </Btn>
            <Btn className="primary" disabled={!selected || busy} onClick={() => load('allowPhone')}>
              Allow full access
            </Btn>
          </div>
          {state && !state.message && !state.devices.length && (
            <p>No iOS or Android devices found. Check Tailscale and refresh devices.</p>
          )}
        </>
      )}
      {(state?.message || error) && <p role="alert">{error || state?.message}</p>}
    </section>
  )
}
