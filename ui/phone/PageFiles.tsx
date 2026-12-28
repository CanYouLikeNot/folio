import { useEffect, useRef, useState } from 'react'
import { Download, FileUp, Share, X } from 'lucide-react'
import type { PhonePage } from '../../desktop/phone/pages'
import type { PackagePreview } from '../../core/pagePackage'
import { PackageSummary, PackageNote } from '../PackageSummary'
import { request } from './editor'

// A Folio file is already a ZIP. Some browsers accept only the ZIP extension.
function shareable(file: File) {
  try {
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return
    if (navigator.canShare({ files: [file] })) return file
    if (file.name.endsWith('.folio')) {
      const zip = new File([file], file.name + '.zip', { type: 'application/zip' })
      if (navigator.canShare({ files: [zip] })) return zip
    }
  } catch {
    // A restricted browser may throw even during the capability check.
  }
}

function ReadyFile({
  file,
  sharing,
  work,
}: {
  file: File
  sharing: boolean
  work: (pending: boolean) => void
}) {
  const [url, link] = useState('')
  const [error, fail] = useState('')
  const [native, setNative] = useState<File>()
  useEffect(() => {
    const u = URL.createObjectURL(file)
    link(u)
    setNative(shareable(file))
    fail('')
    return () => URL.revokeObjectURL(u)
  }, [file])
  async function share() {
    if (!native || sharing) return
    work(true)
    fail('')
    try {
      // This call needs to be made directly from the tap, after the export has finished.
      await navigator.share({ files: [native] })
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError')
        fail('Couldn’t open the share sheet. Try again, or download the file below.')
    } finally {
      work(false)
    }
  }
  return (
    <div className="transfer-ready">
      <strong dir="auto">{(native || file).name}</strong>
      {native ? (
        <>
          <p>
            {native !== file && 'This browser shares the same pages as a ZIP. '}
            Choose <b>Save to Files</b> or pick an app in the share sheet.
          </p>
          <button className="primary" disabled={sharing} onClick={share}>
            <Share /> Save or share
          </button>
        </>
      ) : (
        <p>
          {!window.isSecureContext &&
            'For direct sharing, open Mobile on your Mac and choose Enable direct sharing. '}
          If a preview opens on iPhone, tap <b>Open in… → Save to Files</b>.
        </p>
      )}
      {error && <div role="alert">{error}</div>}
      {url && !sharing && (
        <a className={native ? 'transfer-alternative' : 'primary'} href={url} download={file.name}>
          <Download /> Download {file.name.endsWith('.zip') ? 'ZIP' : '.folio'}
        </a>
      )}
    </div>
  )
}

export function PageFiles({ page, disabled }: { page?: PhonePage; disabled?: boolean }) {
  const [open, set] = useState(false)
  return (
    <>
      <button
        className={page ? '' : 'secondary'}
        disabled={disabled}
        aria-label={page ? 'Export or import pages' : 'Import Folio pages'}
        onClick={() => set(true)}
      >
        {page ? (
          <Share />
        ) : (
          <>
            <FileUp /> Import
          </>
        )}
      </button>
      {open && <Sheet page={page} close={() => set(false)} />}
    </>
  )
}
function Sheet({ page, close }: { page?: PhonePage; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [incoming, mode] = useState(!page),
    [children, sub] = useState(page?.kind === 'database'),
    [files, include] = useState(true)
  const [preview, show] = useState<PackagePreview>()
  const [busy, work] = useState(false),
    [error, fail] = useState(''),
    [name, label] = useState('')
  const [legacy, compatibility] = useState(false)
  const [file, ready] = useState<File>()
  const [sharing, setSharing] = useState(false)
  const generation = useRef(0)
  const ticket = useRef('')
  const canPlace = !!page && !page.locked && !page.folder && page.kind !== 'database'
  const [inside, place] = useState(canPlace)
  function discard() {
    if (ticket.current) void request('cancel-import', { ticket: ticket.current }).catch(() => {})
    ticket.current = ''
  }
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => {
      d.close()
      discard()
    }
  }, [])
  const options = { id: page?.id, rev: page?.rev, children, files }
  useEffect(() => {
    if (incoming) return
    let current = true
    ready(undefined)
    show(undefined)
    fail('')
    request<PackagePreview>('export-preview', options)
      .then((p) => {
        if (current) show(p)
      })
      .catch((e) => {
        if (current) fail(e.message)
      })
    return () => {
      current = false
      generation.current++
    }
  }, [incoming, page?.id, page?.rev, children, files])
  async function create() {
    if (!preview || !page || busy) return
    const started = generation.current
    work(true)
    fail('')
    try {
      const blob = await request<Blob>('export', { ...options, fingerprint: preview.fingerprint })
      if (generation.current !== started) return
      const title = Array.from(
        page.title
          .replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '-')
          .trim()
          .replace(/^\.+/, ''),
      )
        .slice(0, 55)
        .join('')
      ready(
        new File([blob], (title || 'Folio pages') + (legacy ? '.folio.zip' : '.folio'), {
          type: legacy ? 'application/zip' : 'application/octet-stream',
        }),
      )
    } catch (e) {
      fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  async function select(f: File) {
    if (busy) return
    discard()
    fail('')
    label(f.name)
    show(undefined)
    if (f.size > 32 * 1024 * 1024) {
      fail('Use the Mac for files over 32 MB.')
      return
    }
    work(true)
    try {
      const result = await request<{ preview: PackagePreview; ticket: string }>('import-preview', {}, f)
      ticket.current = result.ticket
      show(result.preview)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  async function confirm() {
    if (!ticket.current || busy) return
    work(true)
    fail('')
    try {
      const result = await request<{ id: string }>('import', {
        ticket: ticket.current,
        parent: inside ? page?.id : null,
      })
      ticket.current = ''
      close()
      location.hash = 'page/' + result.id
    } catch (e) {
      fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  return (
    <dialog
      className="transfer-sheet"
      ref={dialog}
      aria-label="Folio pages"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy && !sharing) close()
      }}
    >
      <header>
        <strong>Folio pages</strong>
        <button aria-label="Close" disabled={busy || sharing} onClick={close}>
          <X />
        </button>
      </header>
      {page && (
        <div className="filters">
          {['Export', 'Import'].map((name, i) => (
            <button
              key={name}
              disabled={busy || sharing}
              aria-pressed={incoming === !!i}
              onClick={() => {
                if (incoming === !!i) return
                discard()
                mode(!!i)
                fail('')
                show(undefined)
                ready(undefined)
                label('')
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {incoming ? (
        <>
          <p>Choose a .folio file or a Folio pages ZIP from Files.</p>
          <label className="transfer-pick">
            <FileUp />
            {name || 'Choose file'}
            <input
              aria-label="Choose Folio file"
              type="file"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void select(f)
              }}
            />
          </label>
        </>
      ) : (
        <>
          <strong>{page?.title || 'Untitled'}</strong>
          <div className="folio-options">
            <label>
              <input
                type="checkbox"
                disabled={busy || sharing}
                checked={children}
                onChange={(e) => sub(e.target.checked)}
              />
              Include subpages and rows
            </label>
            <label>
              <input
                type="checkbox"
                disabled={busy || sharing}
                checked={files}
                onChange={(e) => include(e.target.checked)}
              />
              Include files
            </label>
            <label>
              <input
                type="checkbox"
                disabled={busy || sharing}
                checked={legacy}
                onChange={(e) => {
                  ready(undefined)
                  compatibility(e.target.checked)
                }}
              />
              Save as ZIP for older Folio versions
            </label>
          </div>
        </>
      )}
      {error && <div role="alert">{error}</div>}
      {preview && <PackageSummary key={file ? 'ready' : 'preview'} open={!file} preview={preview} />}
      {incoming ? (
        <>
          {preview && (
            <>
              {canPlace && (
                <div className="folio-options">
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={inside}
                      onChange={(e) => place(e.target.checked)}
                    />
                    Import under {page?.title || 'Untitled'}
                  </label>
                </div>
              )}
              <p>
                New copies will appear {inside ? 'under this page' : 'at the top of your workspace'}. Existing
                pages stay unchanged. Only open attachments you trust.
              </p>
              <button className="primary" disabled={busy} onClick={confirm}>
                Import copies
              </button>
            </>
          )}
        </>
      ) : (
        preview && (
          <>
            {!file && <PackageNote preview={preview} />}
            {!file && children && preview.items.some((p) => p.kind === 'database') && (
              <p>Use the Mac to include database templates.</p>
            )}
            {file ? (
              <ReadyFile file={file} sharing={sharing} work={setSharing} />
            ) : (
              <button className="primary" disabled={busy} onClick={create}>
                Create file
              </button>
            )}
          </>
        )
      )}
      {(busy || (!incoming && !preview && !error)) && <p role="status">Working…</p>}
    </dialog>
  )
}
