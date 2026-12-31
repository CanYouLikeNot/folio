import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Check,
  Download,
  FileUp,
  FolderOpen,
  LockKeyholeOpen,
  ShieldAlert,
  PackageOpen,
  RefreshCw,
  Share,
  X,
} from 'lucide-react'
import type { PhonePage } from '../../desktop/phone/pages'
import type { PackagePreview } from '../../core/pagePackage'
import { pageFilename } from '../../core/pageFilename'
import { FolioFile, PackageSummary, PackageNote, PackageOptionsList } from '../PackageSummary'
import { request } from './editor'
import './transfer.css'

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
  native,
  sharing,
  work,
}: {
  file: File
  native?: File
  sharing: boolean
  work: (pending: boolean) => void
}) {
  const [url, link] = useState('')
  const [error, fail] = useState('')
  useLayoutEffect(() => {
    const u = URL.createObjectURL(file)
    link(u)
    fail('')
    return () => URL.revokeObjectURL(u)
  }, [file])
  async function share() {
    if (!native || sharing) return
    work(true)
    fail('')
    try {
      // Web Share needs the original tap. Do not await file creation or analytics here.
      await navigator.share({ files: [native] })
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError')
        fail('Couldn’t open the share sheet. Try again or download the file.')
    } finally {
      work(false)
    }
  }
  return (
    <div className="transfer-ready">
      {error && <div role="alert">{error}</div>}
      {native && (
        <button className="primary" disabled={sharing} onClick={share}>
          <Share aria-hidden /> Save or share
        </button>
      )}
      {url && (
        <a
          className={native ? 'transfer-alternative' : 'primary'}
          aria-label={file.name.endsWith('.zip') ? 'Download ZIP' : 'Download .folio'}
          href={sharing ? undefined : url}
          aria-disabled={sharing || undefined}
          download={file.name}
        >
          <Download aria-hidden /> Download{!native && (file.name.endsWith('.zip') ? ' ZIP' : ' .folio')}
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
            <FileUp />
            Import
          </>
        )}
      </button>
      {open && <Sheet page={page} close={() => set(false)} />}
    </>
  )
}

function Sheet({ page, close }: { page?: PhonePage; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const scrollArea = useRef<HTMLDivElement>(null)
  const [incoming, mode] = useState(!page)
  const [parts, change] = useState({ children: page?.kind === 'database', files: true })
  const [checked, show] = useState<{ preview: PackagePreview; key: string }>()
  const [busy, work] = useState(false),
    [error, fail] = useState(''),
    [name, label] = useState('')
  const [legacy, compatibility] = useState(false)
  const [file, ready] = useState<File>()
  const [sharing, setSharing] = useState(false)
  const [attempt, retry] = useState(0)
  const generation = useRef(0)
  const ticket = useRef('')
  const canPlace = !!page && !page.locked && !page.folder && page.kind !== 'database'
  const [inside, place] = useState(canPlace)
  const blocked = busy || sharing
  const key = incoming ? 'import' : [page?.id, page?.rev, parts.children, parts.files, attempt].join(':')
  const preview = checked?.key === key ? checked.preview : undefined
  const prepared = !incoming && preview ? file : undefined
  const native = useMemo(() => (prepared ? shareable(prepared) : undefined), [prepared])
  function discard() {
    if (ticket.current) void request('cancel-import', { ticket: ticket.current }).catch(() => {})
    ticket.current = ''
  }
  useLayoutEffect(() => {
    const d = dialog.current!
    d.showModal()
    d.querySelector<HTMLElement>('header strong')?.focus({ preventScroll: true })
    return () => {
      generation.current++
      d.close()
      discard()
    }
  }, [])
  useLayoutEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0
  }, [incoming])
  // The scroll edge is visible only while there is more to review below the fold.
  useLayoutEffect(() => {
    const area = scrollArea.current!
    const update = () =>
      area.toggleAttribute('data-more', area.scrollTop + area.clientHeight < area.scrollHeight - 2)
    const observer = new ResizeObserver(update)
    observer.observe(area)
    for (const child of area.children) observer.observe(child)
    area.addEventListener('scroll', update, { passive: true })
    update()
    return () => {
      observer.disconnect()
      area.removeEventListener('scroll', update)
    }
  })
  function revealContents(section: HTMLElement) {
    // Show the first rows even when there was only room for the totals button.
    const area = scrollArea.current
    if (!area || !section.isConnected) return
    const box = area.getBoundingClientRect(),
      contents = section.getBoundingClientRect()
    if (contents.bottom > box.bottom)
      area.scrollTop += Math.max(0, Math.min(contents.top - box.top - 8, contents.bottom - box.bottom + 8))
  }
  const options = useMemo(() => ({ id: page?.id, rev: page?.rev, ...parts }), [page?.id, page?.rev, parts])
  useEffect(() => {
    if (incoming) return
    let current = true
    ready(undefined)
    fail('')
    request<PackagePreview>('export-preview', options)
      .then((p) => {
        if (current) show({ preview: p, key })
      })
      .catch((e) => {
        if (current) {
          show(undefined)
          fail(e.message)
        }
      })
    return () => {
      current = false
      generation.current++
    }
  }, [incoming, options, key])
  async function create() {
    if (!preview || !page || blocked) return
    const started = generation.current
    work(true)
    fail('')
    try {
      const blob = await request<Blob>('export', { ...options, fingerprint: preview.fingerprint })
      if (generation.current !== started) return
      ready(
        new File([blob], pageFilename(page.title, legacy, 'Folio pages'), {
          type: legacy ? 'application/zip' : 'application/octet-stream',
        }),
      )
      if (scrollArea.current) scrollArea.current.scrollTop = 0
    } catch (e) {
      if (generation.current === started) fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  async function select(f: File) {
    if (blocked) return
    discard()
    fail('')
    label(f.name)
    show(undefined)
    if (f.size > 32 * 1024 * 1024) {
      fail('Use the Mac for files over 32 MB.')
      return
    }
    const started = generation.current
    work(true)
    try {
      const result = await request<{ preview: PackagePreview; ticket: string }>('import-preview', {}, f)
      if (started !== generation.current) {
        void request('cancel-import', { ticket: result.ticket }).catch(() => {})
        return
      }
      ticket.current = result.ticket
      show({ preview: result.preview, key })
    } catch (e) {
      fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  async function confirm() {
    if (!ticket.current || blocked) return
    work(true)
    fail('')
    try {
      const result = await request<{ id: string }>('import', {
        ticket: ticket.current,
        parent: inside && canPlace ? page?.id : null,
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
  const chooseFile = (replace: boolean) => (
    <label className={'transfer-pick ' + (replace ? 'transfer-replace' : 'primary')}>
      {replace ? (
        'Change'
      ) : (
        <>
          <FolderOpen aria-hidden /> {error ? 'Try another file' : 'Choose file'}
        </>
      )}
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
  )
  const filename = incoming
    ? name
    : (native || prepared)?.name || pageFilename(page?.title || '', legacy, 'Folio pages')
  const picking = incoming && !preview
  return (
    <dialog
      className="transfer-sheet"
      ref={dialog}
      aria-label="Folio pages"
      onCancel={(e) => {
        e.preventDefault()
        if (!blocked) close()
      }}
    >
      <header>
        <button aria-label="Close" disabled={blocked} onClick={close}>
          <X aria-hidden />
        </button>
        <strong tabIndex={-1}>{page ? 'Folio pages' : 'Import Folio pages'}</strong>
      </header>
      {page && (
        <div className="filters" role="group" aria-label="File action">
          {['Export', 'Import'].map((name, i) => (
            <button
              key={name}
              disabled={blocked}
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
      <div ref={scrollArea} className={'transfer-body' + (picking ? ' picking' : '')}>
        {picking ? (
          <div className="transfer-empty">
            <FolioFile zip={/\.zip$/i.test(name)} />
            <h2>
              {busy ? 'Checking file…' : error ? 'Folio couldn’t open this file' : 'Bring pages into Folio'}
            </h2>
            {name && <strong dir="auto">{name}</strong>}
            {error ? (
              <p role="alert">{error}</p>
            ) : (
              !busy && (
                <>
                  <p>
                    Select a .folio file or a Folio pages ZIP from Files. You can review it before importing.
                  </p>
                  <small>Up to 32 MB</small>
                </>
              )
            )}
          </div>
        ) : (
          <>
            <div className="transfer-title">
              <FolioFile zip={/\.zip$/i.test(filename)} />
              <div>
                <strong dir="auto">{filename}</strong>
                <span role="status">
                  {prepared ? (
                    <>
                      <Check size={15} aria-hidden /> File ready
                    </>
                  ) : !incoming && !preview ? (
                    'Checking contents…'
                  ) : /\.zip$/i.test(filename) ? (
                    'Compatibility ZIP'
                  ) : (
                    'Editable Folio file'
                  )}
                </span>
              </div>
              {incoming && chooseFile(true)}
            </div>
            {!incoming && (
              <PackageOptionsList
                {...parts}
                legacy={legacy}
                disabled={blocked}
                update={(patch) => {
                  ready(undefined)
                  change((current) => ({ ...current, ...patch }))
                }}
                compatibility={(zip) => {
                  ready(undefined)
                  compatibility(zip)
                }}
              />
            )}
            {checked && (
              <div className="transfer-contents" inert={!preview}>
                <PackageSummary
                  preview={checked.preview}
                  open={
                    incoming
                      ? !matchMedia('(max-height: 620px) and (max-width: 679px)').matches
                      : !matchMedia('(max-height: 674px) and (max-width: 679px)').matches &&
                        checked.preview.items.length + checked.preview.files.length <= 6
                  }
                  onExpand={revealContents}
                />
              </div>
            )}
            {incoming ? (
              <>
                {canPlace && (
                  <div className="folio-options">
                    <label>
                      <FolderOpen aria-hidden />
                      <span>Import under {page.title || 'Untitled'}</span>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={inside}
                        onChange={(e) => place(e.target.checked)}
                      />
                    </label>
                  </div>
                )}
                <p className="transfer-help">
                  New copies will appear{' '}
                  {inside && canPlace ? 'under this page' : 'at the top of your workspace'}. Existing pages
                  stay unchanged.
                </p>
              </>
            ) : prepared ? (
              <p className="transfer-help">
                {native ? (
                  <>
                    {native !== prepared && 'This browser shares the same pages as a ZIP. '}Choose{' '}
                    <b>Save to Files</b> or a sharing app.
                  </>
                ) : (
                  <>
                    {!window.isSecureContext &&
                      'For direct sharing, choose Enable direct sharing under Mobile on the Mac. '}
                    If a preview opens on iPhone, tap <b>Open in… → Save to Files</b>.
                  </>
                )}
              </p>
            ) : (
              checked && (
                <>
                  <PackageNote preview={checked.preview} privacyInFooter />
                  {parts.children && checked.preview.items.some((p) => p.kind === 'database') && (
                    <p className="transfer-help">Use the Mac to include database templates.</p>
                  )}
                </>
              )
            )}
          </>
        )}
      </div>
      <footer>
        {!picking && !error && (
          <small className="transfer-safety">
            {incoming ? (
              <>
                <ShieldAlert aria-hidden />
                Only open attachments you trust.
              </>
            ) : (
              <>
                <LockKeyholeOpen aria-hidden />
                Anyone with the file can read it.
              </>
            )}
          </small>
        )}
        {error && !picking && <div role="alert">{error}</div>}
        {incoming ? (
          picking ? (
            chooseFile(false)
          ) : (
            <button className="primary" disabled={busy} onClick={confirm}>
              <PackageOpen aria-hidden />
              {busy ? 'Importing…' : 'Import copies'}
            </button>
          )
        ) : prepared ? (
          <ReadyFile file={prepared} native={native} sharing={sharing} work={setSharing} />
        ) : error ? (
          <button className="primary" onClick={() => retry((x) => x + 1)}>
            <RefreshCw aria-hidden />
            Refresh preview
          </button>
        ) : (
          <button className="primary" disabled={busy || !preview} onClick={create}>
            <ArrowDownToLine aria-hidden />
            {busy ? 'Creating file…' : 'Create file'}
          </button>
        )}
      </footer>
    </dialog>
  )
}
