import { useState, useEffect, useRef, useId, type ReactNode } from 'react'
import { Download, PackageOpen, X, Layers, RefreshCw, Search, Plus, Copy, ShieldCheck } from 'lucide-react'
import { pageFilename } from '../core/pageFilename'
import type { PackagePreview, PackageOptions } from '../core/pagePackage'
import type { Summary } from '../core/types'
import { useApp, Btn, Modal, IconOf, pathFor, run, type Overlay } from './common'
import { FolioFile, PackageSummary, PackageNote, PackageOptionsList, countLabel } from './PackageSummary'
import './pageFiles.css'

function Choices({
  ids,
  change,
  destination = false,
}: {
  ids: string[]
  change: (ids: string[]) => void
  destination?: boolean
}) {
  const { pages, byId } = useApp()
  const [query, search] = useState('')
  const [position, highlight] = useState(-1)
  const listId = useId()
  const entry = useRef<HTMLInputElement>(null)
  const path = (p: Summary) =>
    pathFor(p, byId)
      .map((x) => x.title || 'Untitled')
      .join(' / ')
  const matches = query.trim()
    ? pages
        .filter(
          (p) =>
            !ids.includes(p.id) &&
            !p.trashed &&
            (!destination || (!p.db && !p.locked && !p.template && !p.folder)) &&
            (p.title || 'Untitled').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
        )
        .slice(0, 40)
    : []
  const hint = destination
    ? 'Search for a destination page'
    : ids.length
      ? 'Add another page or database'
      : 'Find a page or database'
  function filter(value: string) {
    search(value)
    highlight(-1)
  }
  function move(direction: number) {
    const at =
      position < 0
        ? direction > 0
          ? 0
          : matches.length - 1
        : (position + direction + matches.length) % matches.length
    highlight(at)
    document.getElementById(listId + '-' + at)?.scrollIntoView({ block: 'nearest' })
  }
  function select(id: string) {
    change(destination ? [id] : [...ids, id])
    filter('')
    entry.current?.focus()
  }
  return (
    <div className="folio-selection">
      <h3>{destination ? 'Import into' : 'Selected pages'}</h3>
      {(destination || ids.length > 0) && (
        <div className="folio-choices">
          {destination && !ids.length && (
            <button type="button" onClick={() => entry.current?.focus()}>
              <Layers size={16} />
              Workspace · top level
            </button>
          )}
          {ids.map((id) => {
            const item = byId.get(id),
              title = item?.title || 'Untitled'
            return (
              <button
                key={id}
                title={item ? [path(item), title].filter(Boolean).join(' / ') : title}
                aria-label={'Remove ' + title}
                type="button"
                onClick={() => {
                  change(ids.filter((x) => x !== id))
                  entry.current?.focus()
                }}
              >
                <IconOf p={item} size={15} />
                <span dir="auto">{title}</span>
                <X size={13} aria-hidden />
              </button>
            )
          })}
        </div>
      )}
      <div className="folio-pick">
        <div className="folio-query">
          {ids.length && !destination ? <Plus size={16} aria-hidden /> : <Search size={15} aria-hidden />}
          <input
            ref={entry}
            type="search"
            value={query}
            onChange={(e) => filter(e.target.value)}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={!!query.trim()}
            aria-controls={query.trim() ? listId : undefined}
            aria-activedescendant={matches[position] ? listId + '-' + position : undefined}
            onBlur={() => filter('')}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape' && query) {
                e.preventDefault()
                e.stopPropagation()
                filter('')
                return
              }
              if (!matches.length) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                move(e.key === 'ArrowDown' ? 1 : -1)
              }
              if (e.key === 'Enter' && (matches.length === 1 || matches[position])) {
                e.preventDefault()
                select(matches[Math.max(position, 0)].id)
              }
            }}
            placeholder={hint + '…'}
            aria-label={hint}
          />
        </div>
        {query.trim() && (
          <section
            id={listId}
            role="listbox"
            aria-label="Matching pages"
            onMouseDown={(e) => e.preventDefault()}
          >
            {matches.map((p, i) => (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={position === i}
                tabIndex={-1}
                id={listId + '-' + i}
                onClick={() => select(p.id)}
              >
                <IconOf p={p} />
                <span dir="auto">
                  {p.title || 'Untitled'}
                  <small>
                    {path(p) || 'Workspace'} · {p.kind}
                  </small>
                </span>
              </button>
            ))}
            {!matches.length && (
              <small role="option" aria-disabled>
                No matching pages
              </small>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

function FileHeading({ name, zip }: { name: string; zip: boolean }) {
  return (
    <div className="folio-file-heading">
      <FolioFile zip={zip} />
      <div>
        <strong dir="auto" title={name}>
          {name}
        </strong>
        <span>{zip ? 'Compatibility ZIP' : 'Editable Folio file'}</span>
      </div>
    </div>
  )
}

export function ExportPages({ page, selector }: { page?: Summary; selector: ReactNode }) {
  const { overlay, toast, flush, byId } = useApp()
  const [selection, choose] = useState<PackageOptions>({
    ids: page ? [page.id] : [],
    children: !!page?.db,
    files: true,
  })
  const [legacy, compat] = useState(false),
    [busy, work] = useState(false),
    [error, fail] = useState('')
  const [checked, show] = useState<{ preview: PackagePreview; options: PackageOptions }>()
  const preview = selection === checked?.options ? checked.preview : undefined
  const update = (patch: Partial<PackageOptions>) => {
    fail('')
    choose((current) => ({ ...current, ...patch }))
  }
  useEffect(() => {
    if (!selection.ids.length) {
      show(undefined)
      return
    }
    let cancelled = false
    run<PackagePreview>('previewExport', selection)
      .then((result) => {
        if (!cancelled) show({ preview: result, options: selection })
      })
      .catch((e) => {
        if (!cancelled) {
          show(undefined)
          fail(e.message)
        }
      })
    return () => {
      cancelled = true
    }
  }, [selection])
  const save = async () => {
    if (!preview || busy || error) return
    work(true)
    try {
      await flush()
      const result = await run('exportPages', { selection, legacy, fingerprint: preview.fingerprint })
      if (result) {
        overlay(null)
        toast('Saved ' + result.name + ' · ' + countLabel(preview.items.length, 'page'))
      }
    } catch (e) {
      fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  const name = pageFilename(
    selection.ids.length === 1 ? byId.get(selection.ids[0])?.title || '' : 'Folio pages',
    legacy,
  )
  return (
    <Modal
      title="Export"
      className="folio-transfer"
      width={820}
      busy={busy}
      close={() => overlay(null)}
      footer={
        <>
          <Btn disabled={busy} onClick={() => overlay(null)}>
            Cancel
          </Btn>
          <Btn className="primary" disabled={!preview || busy || !!error} icon={Download} onClick={save}>
            {busy ? 'Saving…' : 'Export'}
          </Btn>
        </>
      }
    >
      <div className="folio-columns">
        <fieldset disabled={busy} className="folio-settings">
          {selector}
          <Choices ids={selection.ids} change={(ids) => update({ ids })} />
          <PackageOptionsList
            {...selection}
            legacy={legacy}
            update={update}
            compatibility={compat}
            disabled={busy}
          />
          <p className="folio-hint">
            {legacy
              ? 'Send the ZIP intact. Choose Import on the older Mac.'
              : 'In Folio, choose Import to review the .folio file and bring in a copy.'}
          </p>
        </fieldset>
        <div className="folio-review" aria-busy={!preview && !!selection.ids.length && !error}>
          <FileHeading name={name} zip={legacy} />
          {error ? (
            <div role="alert" className="folio-error">
              <p>{error}</p>
              <Btn icon={RefreshCw} onClick={() => update({})}>
                Refresh preview
              </Btn>
            </div>
          ) : checked && selection.ids.length ? (
            <div className="folio-manifest" inert={!preview}>
              <PackageSummary preview={checked.preview} open />
              <PackageNote preview={checked.preview} />
            </div>
          ) : (
            <p role="status" className="folio-empty">
              {selection.ids.length ? 'Checking contents…' : 'Choose a page to see what will be included.'}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function ImportPages({ m }: { m: Overlay }) {
  const { overlay, flush, refresh, nav, toast } = useApp()
  const [target, change] = useState<string[]>([])
  const [busy, work] = useState(false),
    [error, fail] = useState('')
  const { name, preview, ticket } = m.detail as { name: string; preview: PackagePreview; ticket: string }
  useEffect(
    () => () => {
      void run('discardPages', { ticket }).catch(() => {})
    },
    [ticket],
  )
  const accept = async () => {
    if (busy) return
    work(true)
    fail('')
    try {
      await flush()
      const r = await run('acceptPages', { ticket, parent: target[0] || null })
      overlay(null)
      await refresh()
      await nav(r.id)
      toast('Imported ' + countLabel(r.count, 'page') + ' and ' + countLabel(r.files, 'file'))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  return (
    <Modal
      title="Import Folio pages"
      className="folio-transfer"
      width={820}
      busy={busy}
      close={() => overlay(null)}
      footer={
        <>
          <Btn disabled={busy} onClick={() => overlay(null)}>
            Cancel
          </Btn>
          <Btn icon={PackageOpen} className="primary" disabled={busy} onClick={accept}>
            {busy ? 'Importing…' : 'Import copies'}
          </Btn>
        </>
      }
    >
      <div className="folio-columns folio-import">
        <div className="folio-review">
          <FileHeading name={name} zip={/\.zip$/i.test(name)} />
          <PackageSummary preview={preview} open />
        </div>
        <fieldset disabled={busy} className="folio-settings">
          <Choices
            ids={target}
            change={(ids) => {
              fail('')
              change(ids)
            }}
            destination
          />
          <div className="folio-guidance">
            <Copy size={17} aria-hidden />
            <div>
              <h3>New, editable copies</h3>
              <p>
                Existing pages stay unchanged, even if they have the same name. Importing again creates
                duplicates.
              </p>
            </div>
          </div>
          <div className="folio-guidance">
            <ShieldCheck size={17} aria-hidden />
            <div>
              <h3>Check the sender</h3>
              <p>Only open attachments you trust.</p>
            </div>
          </div>
          {error && (
            <p className="folio-error" role="alert">
              {error}
            </p>
          )}
        </fieldset>
      </div>
    </Modal>
  )
}
