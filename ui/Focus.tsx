import { useEffect, useState } from 'react'
import { Btn, run, useApp } from './common'
import { today, taskState } from '../core/types'
import type { workList, inspect, network, meaning } from '../core/focus'
import { Network, Smartphone, Compass, Search, CheckSquare, ScanEye, ArrowUpRight } from 'lucide-react'
import './focus.css'
import { PhoneAccess } from './PhoneAccess'

type Work = ReturnType<typeof workList>[number]
type Overview = {
  tasks: Work[]
  issues: ReturnType<typeof inspect>
  decisions: { id: string; title: string }[]
  mobile: boolean
}
type Session = { url: string; expires: number; count: number }
const modes = ['Tasks', 'Maintenance', 'Meaning search', 'Connections', 'Design page', 'Mobile']
const icons = [CheckSquare, ScanEye, Search, Network, Compass, Smartphone]
function useOverview(active = true) {
  const { index } = useApp(),
    [data, set] = useState<Overview>(),
    [error, fail] = useState('')
  useEffect(() => {
    if (!active) return
    let alive = true
    const load = () =>
      run('overview')
        .then((d) => {
          if (alive) set(d)
        })
        .catch((e) => {
          if (alive) fail(e.message)
        })
    void load()
    const changed = () => void load()
    window.addEventListener('folio-mobile-change', changed)
    const timer = setInterval(load, 300000)
    return () => {
      alive = false
      window.removeEventListener('folio-mobile-change', changed)
      clearInterval(timer)
    }
  }, [index.serial, active])
  return { data, error }
}
export function TodayPanel() {
  const { overlay, nav } = useApp(),
    { data, error } = useOverview()
  const open = (title: string, detail?: string) => overlay({ type: 'focus', title, detail })
  const rows = data?.tasks.filter((t) => !t.done && !t.parentDone) || []
  const first = rows.filter((t) => !t.blocked).slice(0, 3)
  const [decide, set] = useState(false)
  return (
    <section className="pulse">
      <div className="pulse-top">
        <strong>Daily focus</strong>
        <button onClick={() => set(!decide)}>{decide ? 'Show priorities' : 'Decision pages'} ↗</button>
      </div>
      <div className="pulse-stats">
        {[
          ['Open', data?.tasks.filter((x) => !x.done).length],
          ['Overdue', rows.filter((t) => t.rank === 0).length],
          ['Blocked', rows.filter((t) => t.blocked).length],
          ['Review', data?.issues.length],
        ].map(([label, num], i) => (
          <button key={label} onClick={() => open(i === 3 ? 'Maintenance' : 'Tasks', String(label))}>
            <strong>{num ?? '–'}</strong>
            {label}
          </button>
        ))}
      </div>
      {error && <p>{error}</p>}
      {decide ? (
        data?.decisions.length ? (
          data.decisions.map((d) => (
            <button className="pulse-task" key={d.id} onClick={() => nav(d.id)}>
              {d.title}
              <ArrowUpRight size={15} />
            </button>
          ))
        ) : (
          <p>No pages with decision, approval or sign-off in the title.</p>
        )
      ) : first.length ? (
        first.map((t) => (
          <button className="pulse-task" key={t.url} onClick={() => nav(t.url)}>
            <span className="truncate">{t.title}</span>
            <small>{t.due || t.priority || t.source}</small>
          </button>
        ))
      ) : (
        <p className="muted">{data ? 'No unblocked priorities.' : 'Checking your workspace…'}</p>
      )}
      <div className="pulse-tools">
        {modes.map((title, i) => (
          <Btn key={title} icon={icons[i]} onClick={() => open(title)}>
            {title === 'Tasks' ? 'Task centre' : title}
            {title === 'Mobile' && data?.mobile ? ' • On' : ''}
          </Btn>
        ))}
      </div>
    </section>
  )
}
export function Focus({
  mode,
  id,
  modal,
  initial,
}: {
  mode: string
  id?: string
  modal?: boolean
  initial?: string
}) {
  const { pages, byId, nav, overlay, refresh, toast, update } = useApp()
  const { data, error } = useOverview(['Tasks', 'Maintenance'].includes(mode))
  const [q, query] = useState(''),
    [filter, set] = useState(initial && initial !== 'Review' ? initial : 'Open'),
    [kind, type] = useState('All'),
    [limit, more] = useState(60)
  const [result, show] = useState<Awaited<ReturnType<typeof meaning>>>(),
    [busy, work] = useState(false)
  const [selected, choose] = useState(id || ''),
    [problem, fail] = useState('')
  const go = (url: string) => {
    if (modal) overlay(null)
    void nav(url)
  }
  const search = async () => {
    work(true)
    fail('')
    try {
      show(await run('meaning', { query: q }))
    } catch (e) {
      fail(String(e))
    } finally {
      work(false)
    }
  }
  const matches = (s: string) => s.toLowerCase().includes(q.toLowerCase())
  const toggle = async (t: Work) => {
    try {
      if (t.block) {
        await run('tick', { ...t, checked: !t.done })
        await refresh()
        return
      }
      const page = byId.get(t.page),
        schema = byId.get(page?.parent || '')?.db
      if (!page || page.rev !== t.rev) throw Error('Task changed. Refresh first.')
      const f = taskState(page, schema).field
      if (!f) return go(t.url)
      const next =
        f.type === 'checkbox'
          ? !t.done
          : f.options?.find((o) => taskState({ props: { [f.name]: o } }, schema).done !== t.done)
      if (next === undefined) return go(t.url)
      await update(page.id, { props: { [f.name]: next } })
    } catch (e) {
      toast(String(e))
      await refresh()
    }
  }
  const tasks =
    data?.tasks.filter(
      (t) =>
        matches([t.title, t.source, t.group, t.owner, t.priority].join(' ')) &&
        (kind === 'All' || !!t.block === (kind === 'Checklists')) &&
        (filter === 'All' ||
          (filter === 'Done'
            ? t.done
            : !t.done &&
              (filter === 'Open' ||
                (filter === 'Blocked' && t.blocked && !t.parentDone) ||
                (filter === 'Overdue' && t.rank === 0 && !t.parentDone) ||
                (filter === 'Today' && t.due === today()) ||
                (filter === 'Ready' && !t.blocked && !t.parentDone)))),
    ) || []
  const issues =
    data?.issues.filter((i) => matches(i.title + ' ' + i.detail) && (kind === 'All' || kind === i.issue)) ||
    []
  const count = mode === 'Tasks' ? tasks.length : issues.length
  const pick = mode === 'Connections' || mode === 'Design page'
  const targets = pages.filter(
    (p) => !p.template && (mode !== 'Design page' || (!p.locked && !p.folder && !p.db)),
  )
  return (
    <div className="focus">
      {mode === 'Tasks' && (
        <p>
          Ordered by due date and priority. Checklists inherit task dates. Ready excludes blocked work and
          checks on completed tasks.
        </p>
      )}
      {mode === 'Maintenance' && (
        <p>
          Automatic checks on Home and after edits. Review similar pages, local links and pages untouched for
          90 days. No automatic deletions.
        </p>
      )}
      {mode === 'Meaning search' && (
        <p>Search titles, body text and properties. Related English terms come from your Mac.</p>
      )}
      {mode !== 'Mobile' && (
        <div className="focus-bar">
          <input
            placeholder={pick ? 'Filter pages…' : 'Search…'}
            value={q}
            onChange={(e) => {
              query(e.target.value)
              more(60)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && mode === 'Meaning search' && !busy) void search()
            }}
          />
          {pick && (
            <select aria-label="Choose page" value={selected} onChange={(e) => choose(e.target.value)}>
              <option value="">Choose a page…</option>
              {targets
                .filter((p) => matches(p.title) || p.id === selected)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title || 'Untitled'}
                    {p.parent ? ' · ' + (byId.get(p.parent)?.title || '') : ''}
                  </option>
                ))}
            </select>
          )}
          {mode === 'Tasks' && (
            <select aria-label="Task state" value={filter} onChange={(e) => set(e.target.value)}>
              {['Open', 'Ready', 'Blocked', 'Overdue', 'Today', 'Done', 'All'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          )}
          {data && (
            <>
              <select aria-label="Source or issue" value={kind} onChange={(e) => type(e.target.value)}>
                {[
                  'All',
                  ...(mode === 'Tasks'
                    ? ['Checklists', 'Database tasks']
                    : [...new Set(data.issues.map((i) => i.issue))]),
                ].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <b>{count}</b>
            </>
          )}
          {mode === 'Meaning search' && (
            <Btn className="primary" disabled={busy} onClick={search}>
              {busy ? 'Searching…' : 'Find related pages'}
            </Btn>
          )}
        </div>
      )}
      {(error || problem) && <p role="alert">{error || problem}</p>}
      {mode === 'Tasks' &&
        tasks.slice(0, limit).map((t) => (
          <div className="focus-row" key={t.url}>
            <input
              aria-label={'Complete ' + t.title}
              type="checkbox"
              checked={t.done}
              disabled={t.locked}
              onChange={() => toggle(t)}
            />
            <button onClick={() => go(t.url)}>
              {t.title}
              <small>
                {[
                  t.block ? 'Checklist' : 'Task',
                  t.source,
                  t.owner,
                  t.priority,
                  t.parentDone ? 'Parent complete' : t.blocked ? 'Blocked' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </button>
            <time className={t.rank === 0 ? 'danger' : ''}>{t.due}</time>
          </div>
        ))}
      {mode === 'Maintenance' &&
        issues.slice(0, limit).map((i, n) => (
          <div className="focus-row" key={n}>
            <button onClick={() => go(i.id)}>
              {i.title || 'Untitled'}
              <small>
                {i.issue} · {i.detail}
              </small>
            </button>
            {i.target && <Btn onClick={() => go(i.target!)}>Open match</Btn>}
          </div>
        ))}
      {data && !count && <p>No matching items.</p>}
      {count > limit && <Btn onClick={() => more(limit + 100)}>Show more</Btn>}
      {result && (
        <>
          <p>
            {result.semantic ? 'Local word embeddings' : 'Keyword matches only'} · {result.results.length}{' '}
            results
          </p>
          {result.results.map((r) => (
            <div key={r.id} className="focus-row">
              <button onClick={() => go(r.id)}>
                {r.title || 'Untitled'}
                <small>{r.matches.join(' · ')}</small>
              </button>
            </div>
          ))}
        </>
      )}
      {mode === 'Connections' && selected && <Graph id={selected} choose={choose} go={go} />}
      {mode === 'Design page' && selected && <Designer key={selected} id={selected} />}
      {mode === 'Mobile' && <Mobile />}
    </div>
  )
}
function Graph({ id, choose, go }: { id: string; choose: (s: string) => void; go: (s: string) => void }) {
  const { byId, index } = useApp()
  const [edges, set] = useState<ReturnType<typeof network>>([]),
    [start, move] = useState(0)
  useEffect(() => {
    let alive = true
    move(0)
    run('network', { id }).then((r) => {
      if (alive) set(r)
    })
    return () => {
      alive = false
    }
  }, [id, index.serial])
  const slice = edges.slice(start, start + 10)
  return (
    <>
      <div className="map">
        <svg viewBox="0 0 800 400" preserveAspectRatio="none">
          {slice.map((e, i) => (
            <path
              key={e.id}
              d={
                'M400 200 Q400 ' +
                (40 + 80 * Math.floor(i / 2)) +
                ' ' +
                (i % 2 ? 650 : 150) +
                ' ' +
                (40 + 80 * Math.floor(i / 2))
              }
            />
          ))}
        </svg>
        <button className="hub" onClick={() => go(id)}>
          {byId.get(id)?.title || 'Untitled'}
          <small>Open page ↗</small>
        </button>
        {slice.map((e, i) => (
          <button
            key={e.id}
            title={e.title}
            style={{ left: i % 2 ? '81.25%' : '18.75%', top: 10 + 20 * Math.floor(i / 2) + '%' }}
            onClick={() => choose(e.id)}
          >
            <span className="truncate">{e.title}</span>
            <small>{e.labels.join(' · ')}</small>
          </button>
        ))}
      </div>
      <div className="focus-bar">
        <Btn disabled={!start} onClick={() => move(start - 10)}>
          Previous
        </Btn>
        {edges.length} connections · Select a neighbour to explore
        <Btn disabled={start + 10 >= edges.length} onClick={() => move(start + 10)}>
          Next
        </Btn>
      </div>
    </>
  )
}
function Designer({ id }: { id: string }) {
  const { refresh, reload, flush, doc } = useApp()
  const [options, set] = useState<Record<string, boolean>>({
    tasks: true,
    lead: true,
    outline: true,
    art: true,
    wide: false,
  })
  const [view, show] = useState<any>(),
    [rev, save] = useState<number>(),
    [busy, work] = useState(false),
    [error, fail] = useState('')
  async function act(op: string, offset = 0) {
    work(true)
    fail('')
    try {
      await flush()
      const r = await run(op, { id, options, offset, rev: rev || view?.rev })
      if (op === 'layoutPreview') show(r)
      else {
        save(op === 'layoutApply' ? r : undefined)
        show(undefined)
        await refresh()
        if (doc?.id === id) await reload()
      }
    } catch (e) {
      fail(String(e))
    } finally {
      work(false)
    }
  }
  return (
    <>
      <p>
        Review the saved page and proposed layout. Existing art, tick states and wording stay in place. Linked
        records are excluded from previews.
      </p>
      <div className="focus-bar">
        {Object.entries({
          tasks: 'Action bullets',
          lead: 'Lead callout',
          outline: 'Contents',
          art: 'Missing art',
          wide: 'Full width',
        }).map(([k, v]) => (
          <label key={k}>
            <input
              type="checkbox"
              disabled={busy || !!rev}
              checked={options[k]}
              onChange={() => {
                set({ ...options, [k]: !options[k] })
                show(undefined)
              }}
            />
            {v}
          </label>
        ))}
      </div>
      <div className="focus-bar">
        {rev ? (
          <>
            <strong>Layout saved</strong>
            <Btn disabled={busy} onClick={() => act('layoutUndo')}>
              Undo layout
            </Btn>
          </>
        ) : (
          <>
            <Btn disabled={busy} onClick={() => act('layoutPreview')}>
              Preview layout
            </Btn>
            {view && (
              <Btn
                className="primary"
                disabled={busy || !view.changes.length}
                onClick={() => act('layoutApply')}
              >
                Apply layout
              </Btn>
            )}
            {view && view.after.next != null && (
              <Btn disabled={busy} onClick={() => act('layoutPreview', view.after.next)}>
                Next section
              </Btn>
            )}
          </>
        )}
        {busy && 'Rendering changes…'}
        {error}
      </div>
      {view && (
        <>
          <p>
            {view.changes.length
              ? view.changes.length + ' changes · ' + [...new Set(view.changes)].join(', ')
              : 'No applicable changes.'}
          </p>
          <div className="compare">
            {['before', 'after'].map((s) => (
              <div key={s}>
                {s}
                <img src={view[s].image} alt={s} />
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}
function Mobile() {
  const { pages, flush } = useApp()
  const [session, set] = useState<Session | null>(),
    [chosen, choose] = useState<string[]>([]),
    [q, query] = useState(''),
    [error, fail] = useState('')
  useEffect(() => {
    const check = () => run('mobileState').then(set)
    void check()
    const timer = setInterval(check, 10000)
    return () => {
      clearInterval(timer)
      window.dispatchEvent(new Event('folio-mobile-change'))
    }
  }, [])
  async function share() {
    try {
      await flush()
      fail('')
      set(await run(session ? 'stopMobile' : 'startMobile', { ids: chosen }))
    } catch (e) {
      fail(String(e))
    }
  }
  return (
    <>
      <PhoneAccess />
      <strong>Temporary reader</strong>
      <p>
        Use Tailscale on both devices. Anyone on your private network with the link can read the selected
        pages’ live text and properties for 15 minutes. Attachments and linked pages stay on the Mac. Closing
        this panel keeps the session running.
      </p>
      {session ? (
        <>
          <p>
            Sharing {session.count} pages until {new Date(session.expires).toLocaleTimeString()}. Copy the
            entire link to your phone. Stopping blocks new requests. Already displayed text can remain
            visible.
          </p>
          <input className="reader-link" readOnly value={session.url} onFocus={(e) => e.target.select()} />
        </>
      ) : (
        <>
          <div className="focus-bar">
            <input value={q} onChange={(e) => query(e.target.value)} placeholder="Find pages…" />
            <span>{chosen.length} of 50 selected</span>
          </div>
          <div className="share-pages">
            {pages
              .filter(
                (p) => !p.template && !p.db && !p.folder && p.title.toLowerCase().includes(q.toLowerCase()),
              )
              .slice(0, 100)
              .map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(p.id)}
                    disabled={chosen.length >= 50 && !chosen.includes(p.id)}
                    onChange={() =>
                      choose(chosen.includes(p.id) ? chosen.filter((k) => k !== p.id) : [...chosen, p.id])
                    }
                  />
                  {p.title || 'Untitled'} · {pages.find((v) => v.id === p.parent)?.title || 'Workspace'}
                </label>
              ))}
          </div>
        </>
      )}
      <Btn
        className="primary"
        disabled={session === undefined || (!session && !chosen.length)}
        onClick={share}
      >
        {session ? 'Stop sharing' : 'Start private reader'}
      </Btn>
      {error && <p>{error}</p>}
    </>
  )
}
export function BridgePrefs() {
  const [info, set] = useState<any>(),
    [error, fail] = useState('')
  function read(enabled?: boolean) {
    run('bridgePrefs', { enabled })
      .then(set)
      .catch((e) => fail(String(e)))
  }
  useEffect(() => read(), [])
  return error ? (
    <p>{error}</p>
  ) : info?.installed ? (
    <label>
      <input type="checkbox" checked={info.enabled} onChange={() => read(!info.enabled)} /> Update managed MCP
      tools when Folio starts
    </label>
  ) : (
    <p>Use Help → Save Assistant Tools to set up managed bridge updates.</p>
  )
}
