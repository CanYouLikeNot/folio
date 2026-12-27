import { useState } from 'react'
import { ChevronRight, Database, File, FileText, Folder, Table2 } from 'lucide-react'
import type { PackagePreview } from '../core/pagePackage'
import './package.css'

export const countLabel = (n: number, kind: string) =>
  n.toLocaleString('en-GB') + ' ' + kind + (n === 1 ? '' : 's')
export const byteLabel = (n: number) =>
  n < 1024 ? n + ' B' : n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB'

export function PackageSummary({ preview: p, open = false }: { preview: PackagePreview; open?: boolean }) {
  const [expanded, set] = useState(open)
  const [filter, search] = useState('')
  const [limit, show] = useState(50)
  const visible = (s: string) => s.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())
  const pages = p.items.filter((i) => visible(i.title)),
    files = p.files.filter((f) => visible(f.name))
  return (
    <div className="folio-contents">
      <button type="button" className="folio-totals" aria-expanded={expanded} onClick={() => set(!expanded)}>
        <ChevronRight size={16} />
        <strong>
          {countLabel(p.items.length, 'page')} · {countLabel(p.files.length, 'file')}
        </strong>
        <span>{byteLabel(p.bytes)}</span>
      </button>
      {expanded && (
        <>
          {p.items.length + p.files.length > 10 && (
            <input
              type="search"
              placeholder="Filter pages and files"
              aria-label="Filter pages and files"
              value={filter}
              onChange={(e) => {
                search(e.target.value)
                show(50)
              }}
            />
          )}
          <div className="folio-contents-list" tabIndex={0} aria-label="File contents">
            {pages.slice(0, limit).map((item, i) => {
              const Icon =
                item.kind === 'database'
                  ? Database
                  : item.kind === 'folder'
                    ? Folder
                    : item.kind === 'row'
                      ? Table2
                      : FileText
              return (
                <div key={i}>
                  <i className={'indent-' + Math.min(item.depth, 4)} />
                  <Icon size={15} />
                  <span title={item.title}>{item.title}</span>
                  {item.kind !== 'page' && <small>{item.kind}</small>}
                </div>
              )
            })}
            {files.slice(0, limit).map((file, i) => (
              <div key={'f' + i}>
                <File size={15} />
                <span title={file.name}>{file.name}</span>
                <small>{byteLabel(file.size)}</small>
              </div>
            ))}
            {!pages.length && !files.length && <small>No matches</small>}
            {(pages.length > limit || files.length > limit) && (
              <button type="button" onClick={() => show(limit + 100)}>
                Show more
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
export function PackageNote({ preview: p }: { preview: PackagePreview }) {
  return (
    <div className="folio-notes">
      {p.items.some((i) => i.kind === 'database') && (
        <p>Databases include hidden properties. Including subpages also includes rows hidden by filters.</p>
      )}
      {p.detached > 0 && (
        <p>Links to pages outside this selection will be disconnected. Add those pages to keep the links.</p>
      )}
      {p.inactive > 0 && <p>Button actions, autofill instructions and automation rules are left out.</p>}
      <p>
        Only the current content is copied. Comments, history, reminders, settings and the Bin stay here.
        Anyone with the file can read it.
      </p>
    </div>
  )
}
