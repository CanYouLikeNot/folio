import { useEffect, useRef, useState } from 'react'
import { Download, FileUp, Share, X } from 'lucide-react'
import type { PhonePage } from '../../desktop/phone/pages'
import type { PackagePreview } from '../../core/pagePackage'
import { PackageSummary, PackageNote } from '../PackageSummary'
import { request } from './editor'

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
  const [file, ready] = useState<File>(),
    [url, link] = useState('')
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
  useEffect(() => {
    if (!file) {
      link('')
      return
    }
    const u = URL.createObjectURL(file)
    link(u)
    return () => URL.revokeObjectURL(u)
  }, [file])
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
    }
  }, [incoming, page?.id, page?.rev, children, files])
  async function create() {
    if (!preview || !page || busy) return
    work(true)
    fail('')
    try {
      const blob = await request<Blob>('export', { ...options, fingerprint: preview.fingerprint })
      const title = Array.from(
        page.title
          .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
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
        if (!busy) close()
      }}
    >
      <header>
        <strong>Folio pages</strong>
        <button aria-label="Close" disabled={busy} onClick={close}>
          <X />
        </button>
      </header>
      {page && (
        <div className="filters">
          {['Export', 'Import'].map((name, i) => (
            <button
              key={name}
              disabled={busy}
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
                disabled={busy}
                checked={children}
                onChange={(e) => sub(e.target.checked)}
              />
              Include subpages and rows
            </label>
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={files}
                onChange={(e) => include(e.target.checked)}
              />
              Include files
            </label>
            <label>
              <input
                type="checkbox"
                disabled={busy}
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
      {preview && <PackageSummary open preview={preview} />}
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
            <PackageNote preview={preview} />
            {children && preview.items.some((p) => p.kind === 'database') && (
              <p>Use the Mac to include database templates.</p>
            )}
            {file && url ? (
              <div className="transfer-links">
                <a className="primary" href={url} download={file.name}>
                  <Download /> Download {legacy ? 'ZIP' : '.folio'}
                </a>
                {navigator.canShare?.({ files: [file] }) && (
                  <button
                    className="secondary"
                    onClick={() =>
                      navigator.share({ files: [file] }).catch((e) => {
                        if (e.name !== 'AbortError') fail('Download the file and share it from Files.')
                      })
                    }
                  >
                    <Share /> Share
                  </button>
                )}
              </div>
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
