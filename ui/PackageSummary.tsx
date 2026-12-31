import { useId, useRef, useState } from 'react'
import {
  Archive,
  ChevronRight,
  CornerDownRight,
  Database,
  File,
  FileText,
  Files,
  Folder,
  Image,
  Info,
  ListTree,
  LockKeyholeOpen,
  Paperclip,
  Search,
  Table2,
} from 'lucide-react'
import type { PackagePreview } from '../core/pagePackage'
import './package.css'

export const countLabel = (n: number, kind: string) =>
  n.toLocaleString('en-GB') + ' ' + kind + (n === 1 ? '' : 's')
// Match the decimal units in Finder and the iOS share sheet.
export const byteLabel = (n: number) =>
  n < 1000 ? n + ' B' : n < 999500 ? Math.round(n / 1000) + ' KB' : (n / 1000000).toFixed(1) + ' MB'

// A folded sheet and the coastline from Folio's cover art. It never previews untrusted file bytes.
export function FolioFile({ zip = false }: { zip?: boolean }) {
  return (
    <svg className="folio-file-art" aria-hidden="true" viewBox="0 0 50 58" fill="none" stroke="none">
      <path
        d="M12 7h19l12 13v29a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6V13a6 6 0 0 1 7-6Z"
        fill="#124C47"
        opacity=".17"
      />
      <path
        d="M11 3.5h19.4L44 17v30a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6V9.5a6 6 0 0 1 6-6Z"
        fill="#FCFCF4"
        stroke="#B5D2C9"
        strokeWidth="1.2"
      />
      <path d="M30 4v8a6 6 0 0 0 6 6h7.5" fill="#D3E9E3" stroke="#ABCFC6" strokeWidth="1.2" />
      <circle cx="17" cy="23" r="5" fill="#E7975B" />
      <path d="M5 27c10-3 13 3 24 2s11-3 15-4v20H5Z" fill="#A4D4CF" />
      <path d="M5 30c7-1 14 3 21 4 9 1 11-2 18-3v13H5Z" fill="#528F91" />
      <path d="M5 37c7 0 12-1 20-1 10 0 14 2 19 1v10a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6Z" fill="#156359" />
      <path d="M5 30c9 1 14 7 21 7 7 1 12-2 18-2v12a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6Z" fill="#154744" />
      <path
        d="M9 42q8-3 16-1t14 0M11 46q8-2 14-1t12 0"
        stroke="#B6DED1"
        opacity=".7"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      {zip ? (
        <path
          d="M24 4v5m0 4v5m0 4v5m0 4v5m0 4v5m0 4v4M20 9v4m0 5v4m0 5v4m0 5v4m0 5v4"
          stroke="#AC6B2F"
          strokeWidth="3.5"
        />
      ) : (
        <path d="M31 23v10h-6ZM32 26v7h4Zm-8 8h13l-3 2h-8Z" fill="#FFFCED" />
      )}
    </svg>
  )
}

export function PackageOptionsList({
  children,
  files,
  legacy,
  disabled,
  update,
  compatibility,
}: {
  children: boolean
  files: boolean
  legacy: boolean
  disabled: boolean
  update: (option: { children?: boolean; files?: boolean }) => void
  compatibility: (zip: boolean) => void
}) {
  return (
    <div className="folio-options" role="group" aria-label="Export options">
      {(
        [
          ['Include subpages and rows', ListTree, children, (on: boolean) => update({ children: on })],
          ['Include files', Paperclip, files, (on: boolean) => update({ files: on })],
          ['Save as ZIP for older Folio versions', Archive, legacy, compatibility],
        ] as const
      ).map(([label, Icon, checked, toggle]) => (
        <label key={label}>
          <Icon aria-hidden size={17} />
          <span>{label}</span>
          <input
            type="checkbox"
            disabled={disabled}
            checked={checked}
            onChange={(e) => toggle(e.target.checked)}
          />
        </label>
      ))}
    </div>
  )
}

export function PackageSummary({
  preview: p,
  open = false,
  onExpand,
}: {
  preview: PackagePreview
  open?: boolean
  onExpand?: (section: HTMLElement) => void
}) {
  const [expanded, set] = useState(open)
  const [filter, search] = useState('')
  const [limit, show] = useState(50)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  // A selection change can remove the search field. Never hide rows with an invisible filter.
  const searchable = p.items.length + p.files.length > 10
  const query = searchable ? filter.trim().toLocaleLowerCase() : ''
  const visible = (s: string) => s.toLocaleLowerCase().includes(query)
  const pages = p.items.filter((i) => visible(i.title)),
    files = p.files.filter((f) => visible(f.name))
  return (
    <div className="folio-contents">
      <button
        type="button"
        className="folio-totals"
        aria-controls={id}
        aria-expanded={expanded}
        onClick={(e) => {
          const group = e.currentTarget.parentElement
          set(!expanded)
          if (!expanded && onExpand && group) requestAnimationFrame(() => onExpand(group))
        }}
      >
        <Files size={16} aria-hidden />
        <strong>
          {countLabel(p.items.length, 'page')} · {countLabel(p.files.length, 'file')}
        </strong>
        <span title={p.bytes.toLocaleString('en-GB') + ' bytes'}>{byteLabel(p.bytes)}</span>
        <ChevronRight size={15} className="folio-disclosure" aria-hidden />
      </button>
      <div id={id} hidden={!expanded}>
        {expanded && (
          <>
            {searchable && (
              <div className="folio-filter">
                <Search size={15} aria-hidden />
                <input
                  type="search"
                  placeholder="Filter pages and files"
                  aria-label="Filter pages and files"
                  value={filter}
                  onChange={(e) => {
                    search(e.target.value)
                    show(50)
                    if (list.current) list.current.scrollTop = 0
                  }}
                />
              </div>
            )}
            <div
              ref={list}
              className="folio-contents-list"
              role="region"
              tabIndex={0}
              aria-label="File contents"
            >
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
                  <div key={i} className={'indent-' + Math.min(item.depth, 4)}>
                    {item.depth > 0 && <CornerDownRight className="folio-branch" size={12} aria-hidden />}
                    <Icon size={15} aria-hidden />
                    <span title={item.title} dir="auto">
                      {item.title}
                    </span>
                    {item.kind !== 'page' && <small>{item.kind}</small>}
                  </div>
                )
              })}
              {files.slice(0, limit).map((file, i) => {
                const Icon = /\.(png|jpeg|jpg|heic|gif|webp|tiff)$/i.test(file.name) ? Image : File
                return (
                  <div
                    key={'f' + i}
                    className={'folio-asset-line' + (i === 0 && pages.length ? ' first' : '')}
                  >
                    <Icon size={15} aria-hidden />
                    <span title={file.name} dir="auto">
                      {file.name}
                    </span>
                    <small title={file.size.toLocaleString('en-GB') + ' bytes'}>{byteLabel(file.size)}</small>
                  </div>
                )
              })}
              {!pages.length && !files.length && <small role="status">No matches</small>}
              {(pages.length > limit || files.length > limit) && (
                <button type="button" onClick={() => show(limit + 100)}>
                  Show more
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export function PackageNote({
  preview: p,
  privacyInFooter = false,
}: {
  preview: PackagePreview
  privacyInFooter?: boolean
}) {
  const PrivacyIcon = privacyInFooter ? Info : LockKeyholeOpen
  const hasDatabase = p.items.some((i) => i.kind === 'database')
  return (
    <div className="folio-notes">
      {(hasDatabase || p.detached > 0 || p.inactive > 0) && (
        <div className="folio-caution">
          <Info size={16} aria-hidden />
          <div>
            {hasDatabase && (
              <p>Databases include hidden properties. Subpages include rows hidden by filters.</p>
            )}
            {p.detached > 0 && (
              <p>Links to unselected pages will stop working. Include those pages to keep the links.</p>
            )}
            {p.inactive > 0 && <p>Button actions, autofill instructions and automation rules stay here.</p>}
          </div>
        </div>
      )}
      <div className="folio-privacy">
        <PrivacyIcon size={15} aria-hidden />
        <p>
          {!privacyInFooter && (
            <>
              <strong>Anyone with the file can read it.</strong>{' '}
            </>
          )}
          Comments, history, reminders, settings and the Bin stay here.
        </p>
      </div>
    </div>
  )
}
