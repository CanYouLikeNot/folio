import { useState, useEffect, type ReactNode } from 'react'
import { Download, PackageOpen, X, Layers, RefreshCw } from 'lucide-react'
import type { PackagePreview, PackageOptions } from '../core/pagePackage'
import type { Summary } from '../core/types'
import { useApp, Btn, Modal, IconOf, pathFor, run, type Overlay } from './common'
import { PackageSummary, PackageNote, countLabel } from './PackageSummary'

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
            (p.title || 'Untitled').toLowerCase().includes(query.trim().toLowerCase()),
        )
        .slice(0, 40)
    : []
  const hint = destination
    ? 'Search for a destination page'
    : ids.length
      ? 'Add another page or database'
      : 'Find a page or database'
  return (
    <>
      <div className="folio-choices">
        {destination && !ids.length && (
          <button
            type="button"
            onClick={(e) =>
              e.currentTarget.parentElement?.nextElementSibling?.querySelector('input')?.focus()
            }
          >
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
              onClick={() => change(ids.filter((x) => x !== id))}
            >
              <IconOf p={item} size={15} />
              <span>{title}</span>
              <X size={13} />
            </button>
          )
        })}
      </div>
      <div className="folio-pick">
        <input
          type="search"
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder={hint + '…'}
          aria-label={hint}
        />
        {query.trim() && (
          <section aria-label="Matching pages">
            {matches.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  change(destination ? [p.id] : [...ids, p.id])
                  search('')
                }}
              >
                <IconOf p={p} />
                <span>
                  {p.title || 'Untitled'}
                  <small>
                    {path(p) || 'Workspace'} · {p.kind}
                  </small>
                </span>
              </button>
            ))}
            {!matches.length && <small>No matching pages</small>}
          </section>
        )}
      </div>
    </>
  )
}
export function ExportPages({ page, selector }: { page?: Summary; selector: ReactNode }) {
  const { overlay, toast, flush } = useApp()
  const [selection, choose] = useState<PackageOptions>({
    ids: page ? [page.id] : [],
    children: !!page?.db,
    files: true,
  })
  const [legacy, compat] = useState(false),
    [busy, work] = useState(false),
    [error, fail] = useState('')
  const [preview, show] = useState<PackagePreview>()
  const update = (patch: Partial<PackageOptions>) => {
    show(undefined)
    fail('')
    choose({ ...selection, ...patch })
  }
  useEffect(() => {
    if (!selection.ids.length) return
    let cancelled = false
    run<PackagePreview>('previewExport', selection)
      .then((result) => {
        if (!cancelled) show(result)
      })
      .catch((e) => {
        if (!cancelled) fail(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [selection])
  const save = async () => {
    if (!preview || busy) return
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
  return (
    <Modal
      title="Export"
      width={555}
      close={() => overlay(null)}
      footer={
        <>
          <Btn onClick={() => overlay(null)}>Cancel</Btn>
          <Btn className="primary" disabled={!preview || busy} icon={Download} onClick={save}>
            {busy ? 'Saving…' : 'Export'}
          </Btn>
        </>
      }
    >
      {selector}
      <Choices ids={selection.ids} change={(ids) => update({ ids })} />
      <div className="folio-options">
        <label>
          <input
            type="checkbox"
            checked={selection.children}
            onChange={(e) => update({ children: e.target.checked })}
          />
          Include subpages and rows
        </label>
        <label>
          <input
            type="checkbox"
            checked={selection.files}
            onChange={(e) => update({ files: e.target.checked })}
          />
          Include files
        </label>
      </div>
      {preview && (
        <>
          <PackageSummary preview={preview} open={preview.items.length + preview.files.length <= 6} />
          <PackageNote preview={preview} />
        </>
      )}
      {error && (
        <p role="alert" className="folio-error">
          {error}{' '}
          <Btn icon={RefreshCw} onClick={() => update({})}>
            Refresh preview
          </Btn>
        </p>
      )}
      {!preview && !error && (
        <p className="folio-hint">
          {selection.ids.length ? 'Checking contents…' : 'Choose at least one page.'}
        </p>
      )}
      <div className="folio-options">
        <label>
          <input type="checkbox" checked={legacy} onChange={(e) => compat(e.target.checked)} />
          Save as ZIP for older Folio versions
        </label>
      </div>
      <p className="folio-hint">
        {legacy
          ? 'Send the ZIP intact. The recipient chooses Import in Folio.'
          : 'Send the .folio file. The recipient can double-click it to review and import an editable copy.'}
      </p>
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
      width={535}
      close={() => overlay(null)}
      footer={
        <>
          <Btn onClick={() => overlay(null)}>Cancel</Btn>
          <Btn icon={PackageOpen} className="primary" disabled={busy} onClick={accept}>
            {busy ? 'Importing…' : 'Import copies'}
          </Btn>
        </>
      }
    >
      <p className="folio-filename">{name}</p>
      <PackageSummary preview={preview} open />
      <h3>Import into</h3>
      <Choices ids={target} change={change} destination />
      <p>
        Each page becomes a new, editable copy. Existing pages, including those with the same name, stay
        unchanged. Only open attachments you trust.
      </p>
      {error && (
        <p className="folio-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}
