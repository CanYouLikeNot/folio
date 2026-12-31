import { PageFiles } from './PageFiles'
import { useState, type ReactNode } from 'react'
import {
  Camera,
  CheckCheck,
  CheckSquare,
  ChevronRight,
  Database,
  Download,
  FileText,
  Folder,
  Lock,
  Pencil,
  Plus,
  Star,
  Text,
} from 'lucide-react'
import type { PhoneBlock, PhonePage, PhoneItem, Change } from '../../desktop/phone/pages'
import type { Draft } from './editor'

export function Glyph({ item }: { item: { kind: string; icon: string } }) {
  return (
    <span className="glyph" aria-hidden="true">
      {item.icon?.startsWith('data:image/') ? (
        <img src={item.icon} alt="" />
      ) : (
        item.icon ||
        (item.kind === 'database' ? <Database /> : item.kind === 'folder' ? <Folder /> : <FileText />)
      )}
    </span>
  )
}
// Only literal word tokens enter the expression. Titles and snippets remain plain React text.
function excerpt(text: string, words: RegExp | undefined, compact = false) {
  if (compact) text = text.replace(/\s+/g, ' ').trim()
  if (!words) return text
  const at = text.search(words)
  if (at < 0) return text
  if (compact && at > 24) {
    const space = text.indexOf(' ', at - 24)
    text = '…' + text.slice(space < 0 || space >= at ? at : space + 1)
  }
  return text.split(words).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}

export function Rows({
  items,
  empty = 'No pages yet.',
  query = '',
}: {
  items: PhoneItem[]
  empty?: string
  query?: string
}) {
  const tokens = query
    .match(/[\p{L}\p{N}]+/gu)
    ?.slice(0, 12)
    .sort((a, b) => b.length - a.length)
  const words = tokens?.length ? new RegExp('(' + tokens.join('|') + ')', 'iu') : undefined
  const [limit, more] = useState(50)
  return items.length ? (
    <div className={query ? 'list search-list' : 'list'}>
      {items.slice(0, limit).map((p) => (
        <a key={p.id} className="row" href={'#page/' + p.id}>
          <Glyph item={p} />
          <span>
            <span className="item-title">{excerpt(p.title, words)}</span>
            {p.detail && <small>{excerpt(p.detail, words, !!query)}</small>}
          </span>
          <ChevronRight />
        </a>
      ))}
      {items.length > limit && (
        <button className="more" onClick={() => more(limit + 100)}>
          Show more
        </button>
      )}
    </div>
  ) : (
    <p className="empty">{empty}</p>
  )
}
function inline(b: PhoneBlock) {
  if (!b.runs?.length) return b.text
  return b.runs.map((s, i) => {
    let body: ReactNode = s.text
    if (s.bold) body = <b>{body}</b>
    if (s.italic) body = <i>{body}</i>
    if (s.strike) body = <s>{body}</s>
    if (s.code) body = <code>{body}</code>
    return s.page ? (
      <a key={i} href={'#page/' + s.page}>
        {body}
      </a>
    ) : s.href ? (
      <a key={i} href={s.href} target="_blank" rel="noopener noreferrer">
        {body}
      </a>
    ) : (
      <span key={i}>{body}</span>
    )
  })
}
function Picture({ src, caption }: { src: string; caption: string }) {
  const [failed, fail] = useState(false)
  return failed ? (
    <small>Preview unavailable · {caption}</small>
  ) : (
    <figure>
      <a href={src} target="_blank" rel="noopener">
        <img src={src} alt={caption || 'Photo'} loading="lazy" onError={() => fail(true)} />
      </a>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}
type PageProps = { page: PhonePage; busy: boolean; save: (c: Change) => void; edit: (d: Draft) => void }
export function Page({ page: p, busy, save, edit }: PageProps) {
  const [editing, set] = useState(false)
  const [filter, query] = useState('')
  const { id, rev } = p
  const write = !p.locked && !p.folder
  function renderBlocks(blocks: PhoneBlock[], depth = 0): ReactNode {
    let count = 0
    return blocks.map((b) => {
      count = b.type === 'numberedListItem' ? count + 1 : 0
      const line = inline(b)
      const sub = b.children.length ? (
        <div
          className={
            depth < 3 && !['columnList', 'column', 'tabPanel', 'tabGroup'].includes(b.type) ? 'indent' : ''
          }
        >
          {renderBlocks(b.children, depth + 1)}
        </div>
      ) : null
      const pen =
        editing && write && b.runs ? (
          <button
            className="pen"
            aria-label={'Edit ' + (b.text.slice(0, 50) || 'empty block')}
            disabled={busy}
            onClick={() => edit({ mode: 'edit', page: p, block: b })}
          >
            <Pencil />
          </button>
        ) : null
      if (b.type === 'toggleListItem')
        return (
          <details key={b.id}>
            <summary>{line}</summary>
            {pen}
            {sub}
          </details>
        )
      let body: ReactNode = line
      if (b.type === 'checkListItem')
        body = (
          <div className="check">
            <input
              type="checkbox"
              aria-label={b.text || 'Checklist item'}
              checked={b.checked}
              disabled={!write || busy}
              onChange={() => save({ op: 'check', id, rev, block: b.id, checked: !b.checked })}
            />
            <span className={b.checked ? 'done' : ''}>{line}</span>
          </div>
        )
      else if (b.type === 'heading' || b.type === 'tabPanel')
        body = b.level === 1 ? <h2>{line}</h2> : <h3>{line}</h3>
      else if (b.type === 'quote' || b.type === 'callout') body = <aside className={b.type}>{line}</aside>
      else if (b.type === 'divider') body = <hr />
      else if (b.type === 'bulletListItem' || count)
        body = (
          <div className="bullet">
            <span>{count ? count + '.' : '•'}</span>
            <span>{line}</span>
          </div>
        )
      else if (b.type === 'image' && b.file)
        body = <Picture src={'/image/' + id + '/' + b.file} caption={b.caption || ''} />
      else if (b.file)
        body = (
          <a href={'/download/' + id + '/' + b.file} download>
            {b.name || b.text}
          </a>
        )
      else if (b.page) body = <a href={'#page/' + b.page}>{b.text || 'Open linked page'} ↗</a>
      else if (b.type === 'table' && b.rows)
        body = (
          <div className="table" tabIndex={0}>
            <table>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((s, i) =>
                      r < (b.headerRows || 0) ? <th key={i}>{s}</th> : <td key={i}>{s}</td>,
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      else if (b.type === 'codeBlock' || b.type === 'table') body = <pre>{b.text}</pre>
      else if (b.type === 'toc') body = null
      else if (['button', 'starterAction'].includes(b.type)) body = <small>{b.text} · Use on Mac</small>
      return (
        <div key={b.id}>
          {body || pen ? (
            <div className="block">
              <div>{body}</div>
              {pen}
            </div>
          ) : null}
          {sub}
        </div>
      )
    })
  }
  return (
    <article>
      <div className="page-scroll">
        {(p.cover || p.coverFile) && (
          <img
            className="cover"
            src={p.cover ? '/' + p.cover + '.svg' : '/image/' + p.id + '/' + p.coverFile}
            alt=""
          />
        )}
        <div className="page-top">
          <a className="crumb" href={p.parent ? '#page/' + p.parent.id : '#pages'}>
            {p.parent?.title || 'Workspace'}
          </a>
          <PageFiles page={p} disabled={busy} />
          {p.locked ? (
            <small>
              <Lock /> Locked
            </small>
          ) : (
            <>
              <button
                disabled={busy}
                aria-pressed={p.favourite}
                aria-label="Favourite"
                onClick={() => save({ op: 'favourite', id, rev, value: !p.favourite })}
              >
                <Star className={p.favourite ? 'gold' : ''} />
              </button>
              <button
                className={editing ? 'primary' : ''}
                aria-pressed={editing}
                disabled={busy}
                onClick={() => set(!editing)}
              >
                {editing ? <CheckCheck /> : <Pencil />}
                {editing ? 'Done' : 'Edit'}
              </button>
            </>
          )}
        </div>
        <h1>
          <Glyph item={p} />
          <span dir="auto">{p.title || 'Untitled'}</span>
        </h1>
        {editing && !p.locked && (
          <button className="secondary" disabled={busy} onClick={() => edit({ mode: 'title', page: p })}>
            Rename page
          </button>
        )}
        {p.props.length > 0 && (
          <div className="properties">
            {p.props.map((f) => {
              const value = f.links.length
                ? f.links.map((l) => (
                    <a key={l.id} href={'#page/' + l.id}>
                      {l.title} ↗{' '}
                    </a>
                  ))
                : f.value || 'Empty'
              return (
                <div key={f.name}>
                  <small>{f.name}</small>
                  {f.editable ? (
                    f.type === 'checkbox' ? (
                      <input
                        type="checkbox"
                        aria-label={f.name}
                        checked={f.value === 'true'}
                        disabled={busy}
                        onChange={(e) =>
                          save({
                            op: 'field',
                            id,
                            rev,
                            dbRev: p.dbRev!,
                            name: f.name,
                            value: e.target.checked,
                          })
                        }
                      />
                    ) : (
                      <button
                        aria-label={'Edit ' + f.name}
                        disabled={busy}
                        onClick={() => edit({ mode: 'property', page: p, field: f })}
                      >
                        {value}
                        <Pencil />
                      </button>
                    )
                  ) : (
                    <span>{value}</span>
                  )}
                </div>
              )
            })}
          </div>
        )}
        <div className="body">{renderBlocks(p.blocks)}</div>
        {p.files.length > 0 && (
          <details className="files">
            <summary>Attachments · {p.files.length}</summary>
            {p.files.map((f) => (
              <a className="row" key={f.id} href={'/download/' + p.id + '/' + f.id} download>
                <Download />
                <span>
                  {f.name}
                  <small>{(f.size / 1024 / 1024).toFixed(2)} MB</small>
                </span>
              </a>
            ))}
          </details>
        )}
        {(p.children.length > 0 || p.kind === 'database') && (
          <>
            <h2>
              {p.kind === 'database' ? 'Rows' : 'Inside this page'} <small>{p.children.length}</small>
            </h2>
            {p.children.length > 8 && (
              <input
                type="search"
                placeholder="Filter by title…"
                value={filter}
                onChange={(e) => query(e.target.value)}
              />
            )}
            <Rows
              items={p.children.filter((c) => c.title.toLowerCase().includes(filter.toLowerCase()))}
              empty={filter ? 'No matches.' : 'No rows yet.'}
            />
          </>
        )}
      </div>
      {!p.locked && (
        <div className="actions" role="group" aria-label="Add to page">
          {write && (
            <>
              <button disabled={busy} onClick={() => edit({ mode: 'append', page: p, kind: 'paragraph' })}>
                <Text /> Text
              </button>
              <button
                disabled={busy}
                onClick={() => edit({ mode: 'append', page: p, kind: 'checkListItem' })}
              >
                <CheckSquare /> Checklist
              </button>
            </>
          )}
          <button disabled={busy} onClick={() => edit({ mode: 'photo', page: p })}>
            <Camera /> Photo
          </button>
          {write && (
            <button disabled={busy} onClick={() => edit({ mode: 'new', parent: p })}>
              <Plus /> {p.kind === 'database' ? 'Row' : 'Page'}
            </button>
          )}
        </div>
      )}
    </article>
  )
}
