import { PageFiles } from './PageFiles'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft,
  CheckSquare,
  ChevronRight,
  Files,
  House,
  Plus,
  RefreshCw,
  Search,
  Star,
} from 'lucide-react'
import type { Change, PhoneHome, PhoneItem, PhonePage, PhoneTask } from '../../desktop/phone/pages'
import { Editor, request, type Draft, type Photo } from './editor'
import { Page, Rows } from './Page'
import './style.css'

const route = () => location.hash.slice(1) || 'home'
type Data = { route: string; home?: PhoneHome; page?: PhonePage; tasks?: PhoneTask[] }
function App() {
  const [view, show] = useState(route),
    [data, set] = useState<Data>()
  const [draft, edit] = useState<Draft>(),
    [busy, work] = useState(false)
  const [message, tell] = useState(''),
    [error, fail] = useState(''),
    [draftError, warn] = useState('')
  const [filter, choose] = useState('Open'),
    [limit, more] = useState(60)
  const [q, query] = useState(''),
    [matches, found] = useState<PhoneItem[]>([]),
    [next, offset] = useState(0),
    [hasMore, extend] = useState(false)
  const [loading, wait] = useState(false),
    [version, reload] = useState(0)
  const pending = useRef(false)
  const stack = useRef<string[]>([])
  useEffect(() => {
    if (!draft) return
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [draft])
  const find = view === 'search',
    tasks = view === 'tasks',
    page = view.startsWith('page/')
  const active = data?.route === view ? data : undefined
  const home = active?.home
  const focus = active?.tasks?.filter((t) =>
    filter === 'Done' ? t.done : filter === 'Overdue' ? t.overdue : !t.done,
  )
  useEffect(() => {
    const move = () => {
      const path = route()
      const history = stack.current
      if (history.at(-1) === path) history.pop()
      else history.push(view)
      show(path)
      fail('')
      offset(0)
      found([])
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', move)
    return () => window.removeEventListener('hashchange', move)
  }, [view])
  useEffect(() => {
    const refresh = () => {
      if (!draft && !pending.current && document.visibilityState === 'visible' && !find) reload((n) => n + 1)
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    const timer = setInterval(refresh, 30000)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
      clearInterval(timer)
    }
  }, [draft, find])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => tell(''), 2200)
    return () => clearTimeout(timer)
  }, [message])
  useEffect(() => {
    let cancelled = false
    wait(true)
    const read = async () => {
      try {
        if (find) {
          const results = q.trim()
            ? await request<(PhoneItem | null)[]>('find', { text: q.trim(), offset: next })
            : []
          if (cancelled) return
          extend(results.length > 40)
          const chunk = results.slice(0, 40).filter((x): x is PhoneItem => !!x)
          found((old) => (next ? [...old, ...chunk] : chunk))
        } else {
          const result: Data = { route: view }
          if (page) result.page = await request('page', { id: view.slice(5) })
          else if (tasks) result.tasks = await request('tasks')
          else result.home = await request('home')
          if (cancelled) return
          set(result)
        }
        fail('')
      } catch (e) {
        if (!cancelled) {
          if ((e as Error).message.startsWith('Access unavailable')) {
            set(undefined)
            found([])
            extend(false)
          }
          fail((e as Error).message)
        }
      } finally {
        if (!cancelled) wait(false)
      }
    }
    const timer = setTimeout(read, find && q && next === 0 ? 240 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [view, version, find ? q : '', next])
  async function save(a: Change | Photo) {
    if (pending.current) return
    pending.current = true
    work(true)
    fail('')
    warn('')
    tell('')
    try {
      const result = await (a.op === 'photo'
        ? request<{ id: string }>('photo', { id: a.id, rev: a.rev, caption: a.caption }, a.file)
        : request<{ id: string }>('change', a))
      edit(undefined)
      tell('Saved on Mac')
      if (a.op === 'new') location.hash = 'page/' + result.id
      else reload((n) => n + 1)
    } catch (e) {
      if (draft) warn((e as Error).message)
      else fail((e as Error).message)
    } finally {
      pending.current = false
      work(false)
    }
  }
  function refresh() {
    offset(0)
    reload((n) => n + 1)
  }
  function start(d: Draft) {
    warn('')
    tell('')
    edit(d)
  }
  return (
    <>
      <header className="top">
        {page ? (
          <button
            onClick={() => {
              location.hash = stack.current.at(-1) || 'home'
            }}
          >
            <ArrowLeft /> Back
          </button>
        ) : (
          <a className="brand" href="#home">
            <img src="/icon.png" alt="" />
            Folio
          </a>
        )}
        <span role="status">{busy ? 'Saving…' : message || (loading ? 'Updating…' : '')}</span>
        <button aria-label="Refresh" disabled={busy || loading} onClick={refresh}>
          <RefreshCw />
        </button>
        <button
          aria-label="New page"
          disabled={busy}
          className="primary"
          onClick={() => start({ mode: 'new' })}
        >
          <Plus />
        </button>
      </header>
      <main>
        {error && (
          <div role="alert">
            {error}{' '}
            <button onClick={refresh} disabled={busy}>
              Refresh
            </button>
          </div>
        )}
        {find ? (
          <>
            <h1>Search</h1>
            <input
              autoFocus
              type="search"
              aria-label="Search workspace"
              placeholder="Pages, notes and properties…"
              value={q}
              maxLength={500}
              onChange={(e) => {
                offset(0)
                found([])
                extend(false)
                query(e.target.value)
              }}
            />
            <Rows
              items={matches}
              empty={q.trim() ? (loading ? 'Searching…' : 'No matches.') : 'Search across your workspace.'}
            />
            {hasMore && (
              <button className="more" disabled={loading} onClick={() => offset(next + 40)}>
                More results
              </button>
            )}
          </>
        ) : tasks ? (
          <>
            <h1>Tasks</h1>
            <div className="filters">
              {['Open', 'Overdue', 'Done'].map((k) => (
                <button
                  key={k}
                  aria-pressed={filter === k}
                  onClick={() => {
                    choose(k)
                    more(60)
                  }}
                >
                  {k}
                </button>
              ))}
            </div>
            {focus && (
              <div className="list">
                {focus.slice(0, limit).map((t) => (
                  <div key={t.id + ':' + (t.block || '')} className="task">
                    <input
                      type="checkbox"
                      checked={t.done}
                      disabled={busy || loading || t.locked}
                      aria-label={t.title}
                      onChange={() =>
                        save(
                          t.block
                            ? { op: 'check', id: t.id, rev: t.rev, block: t.block, checked: !t.done }
                            : { op: 'task', id: t.id, rev: t.rev, dbRev: t.dbRev!, checked: !t.done },
                        )
                      }
                    />
                    <a href={'#page/' + t.id} className="row">
                      <span>
                        {t.title}
                        <small>{t.source}</small>
                        <small className={t.overdue ? 'danger' : ''}>
                          {[
                            t.due,
                            t.blocked ? 'Blocked' : '',
                            t.parentDone ? 'Parent complete' : '',
                            t.priority,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </span>
                      <ChevronRight />
                    </a>
                  </div>
                ))}
                {!focus.length && <p className="empty">No {filter.toLowerCase()} tasks.</p>}
                {focus.length > limit && (
                  <button className="more" onClick={() => more(limit + 100)}>
                    Show more
                  </button>
                )}
              </div>
            )}
          </>
        ) : page ? (
          active?.page && (
            <Page key={active.page.id} page={active.page} busy={busy || loading} save={save} edit={start} />
          )
        ) : (
          home &&
          (view === 'pages' ? (
            <>
              <div className="transfer-heading">
                <h1>Workspace</h1>
                <PageFiles disabled={busy} />
              </div>
              <Rows items={home.roots} />
            </>
          ) : (
            <>
              <section className="hero">
                <small>
                  {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
                </small>
                <h1>My workspace</h1>
                <a href="#search">
                  <Search /> Find a page…
                </a>
              </section>
              {home.favourites.length > 0 && (
                <>
                  <h2>
                    <Star className="gold" /> Favourites
                  </h2>
                  <Rows items={home.favourites} />
                </>
              )}
              <h2>Recently edited</h2>
              <Rows items={home.recent} empty="Tap + to create your first page." />
            </>
          ))
        )}
      </main>
      <nav aria-label="Workspace">
        {(
          [
            ['home', House, 'Home'],
            ['pages', Files, 'Pages'],
            ['tasks', CheckSquare, 'Tasks'],
            ['search', Search, 'Search'],
          ] as const
        ).map(([key, Icon, name]) => (
          <a
            key={key}
            href={'#' + key}
            aria-current={view === key || (key === 'pages' && page) ? 'page' : undefined}
          >
            <Icon />
            {name}
          </a>
        ))}
      </nav>
      {draft && (
        <Editor draft={draft} save={save} close={() => edit(undefined)} busy={busy} error={draftError} />
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
