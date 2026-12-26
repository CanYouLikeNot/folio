import type { Workspace } from './store'
import {
  dateValue,
  isTaskDb,
  linkedUrl,
  taskState,
  stringValue,
  today,
  type Page,
  type Summary,
} from './types'
import { taskPlan } from './projects'
import { block, describeBlock } from './blocks'
import { reviewDue } from './wiki'
import { execFile } from 'node:child_process'
import { join, basename } from 'node:path'

export function workList(db: Workspace) {
  const pages = db.list(),
    map = new Map(pages.map((p) => [p.id, p])),
    plan = taskPlan(pages)
  function item(p: Summary, check?: ReturnType<Workspace['checklists']>[number]) {
    const parent = map.get(p.parent || ''),
      task = p.kind === 'row' && isTaskDb(parent)
    const state = task ? taskState(p, parent?.db) : null
    const due = task ? dateValue(p, parent?.db).slice(0, 10) : ''
    const priority = stringValue(p.props.Priority)
    const owner = stringValue(
      p.props[parent?.db?.fields.find((f) => /owner|assignee|responsible/i.test(f.name))?.name || 'Owner'],
    )
    const blocked = task && plan.info(p.id).state === 'blocked'
    const done = check ? check.checked : !!state?.done
    const rank = done
      ? 10
      : due && due < today()
        ? 0
        : due === today()
          ? 1
          : /^(urgent|critical|high|p[01])$/i.test(priority)
            ? 2
            : blocked
              ? 3
              : due
                ? 4
                : 5
    return {
      page: p.id,
      block: check?.block,
      rev: p.rev,
      url: linkedUrl(p.id, undefined, check?.block),
      title: check?.text || p.title || 'Untitled',
      source: check ? p.title : parent?.title || '',
      group: parent?.title || p.title,
      owner,
      priority,
      due,
      blocked,
      done,
      rank,
      locked: p.locked,
      parentDone: !!check && !!state?.done,
    }
  }
  return [
    ...pages
      .filter((p) => p.kind === 'row' && !p.template && isTaskDb(map.get(p.parent || '')))
      .map((p) => item(p)),
    ...db
      .checklists()
      .filter((c) => map.has(c.page))
      .map((c) => item(map.get(c.page)!, c)),
  ].sort(
    (a, b) =>
      a.rank - b.rank || (a.due || 'zzz').localeCompare(b.due || 'zzz') || a.title.localeCompare(b.title),
  )
}
export function inspect(db: Workspace, days = 90) {
  const pages = db.list().filter((p) => !p.template),
    known = new Set(db.list().map((p) => p.id))
  const issues: { id: string; title: string; issue: string; detail: string; target?: string }[] = []
  const titles = new Map<string, string>(),
    bodies = new Map<string, string>()
  const map = new Map(pages.map((p) => [p.id, p]))
  function report(p: Summary, issue: string, detail: string, target?: string) {
    issues.push({ id: p.id, title: p.title, issue, detail, target })
  }
  for (const p of pages) {
    if (reviewDue(p)) report(p, 'Review', 'Verification needs attention')
    if (Date.parse(p.updated) < Date.now() - days * 86400000)
      report(p, 'Stale', 'Last edited ' + p.updated.slice(0, 10))
    const title = p.title.trim().toLowerCase()
    const key = JSON.stringify([p.parent, title])
    if (title && titles.has(key)) report(p, 'Duplicate title', 'Same title in this location', titles.get(key))
    titles.set(key, p.id)
  }
  for (const { id, body } of db.all('SELECT id,body FROM search')) {
    const p = map.get(id)
    if (!p || p.kind === 'row' || !body || body.trim().length < 120) continue
    const text = body.trim().replace(/\s+/g, ' ')
    if (bodies.has(text)) report(p, 'Matching text', 'Same indexed body', bodies.get(text))
    bodies.set(text, id)
  }
  for (const { src, dest } of db.all('SELECT src,dest FROM links'))
    if (map.has(src) && !known.has(dest))
      report(map.get(src)!, 'Broken link', 'Missing or binned page · ' + dest)
  return issues
}
export function network(db: Workspace, id: string) {
  const p = db.get(id),
    map = new Map(db.list().map((v) => [v.id, v]))
  const edges = new Map<string, Set<string>>()
  function add(k: string, label: string) {
    if (!map.has(k) || k === p.id) return
    if (!edges.has(k)) edges.set(k, new Set())
    edges.get(k)!.add(label)
  }
  for (const r of db.all('SELECT src,dest FROM links WHERE src=? OR dest=?', p.id, p.id))
    r.src === p.id ? add(r.dest, 'Links to') : add(r.src, 'Linked from')
  if (p.parent) add(p.parent, 'Parent')
  for (const v of map.values()) if (v.parent === p.id) add(v.id, 'Child')
  return [...edges].map(([key, labels]) => ({
    id: key,
    title: map.get(key)!.title || 'Untitled',
    labels: [...labels],
    url: linkedUrl(key),
  }))
}
export function design(
  p: Page,
  options: { tasks?: boolean; lead?: boolean; outline?: boolean; art?: boolean; wide?: boolean },
) {
  if (p.db || p.folder || p.locked || p.template) throw Error('Choose an unlocked document.')
  const blocks = structuredClone(p.blocks)
  let action = false,
    lead = true
  const changes: string[] = []
  for (const b of blocks) {
    if (b.type === 'heading')
      action = /^(?:next steps|actions?|action items|tasks|to[ -]?do|checklist):?$/i.test(
        describeBlock(b).trim(),
      )
    else if (b.type === 'bulletListItem' && action && options.tasks) {
      b.type = 'checkListItem'
      b.props = { ...b.props, checked: false }
      changes.push('Tick box')
    } else if (b.type !== 'checkListItem') action = false
    if (lead && b.type === 'paragraph' && describeBlock(b).trim() && options.lead) {
      b.type = 'callout'
      b.props = { ...b.props, backgroundColor: 'blue', icon: '💡' }
      changes.push('Opening callout')
    }
    if (b.type !== 'heading') lead = false
  }
  if (
    options.outline &&
    !blocks.some((b) => b.type === 'toc') &&
    blocks.filter((b) => b.type === 'heading').length >= 3
  ) {
    blocks.splice(blocks[0]?.type === 'callout' ? 1 : 0, 0, block('toc'))
    changes.push('Contents')
  }
  const patch: Partial<Page> = { blocks }
  if (options.art && !p.cover) {
    patch.cover = 'coast'
    changes.push('Cover')
  }
  if (options.art && !p.icon) {
    patch.icon = '📘'
    changes.push('Icon')
  }
  if (options.wide && !p.wide) {
    patch.wide = true
    changes.push('Full width')
  }
  return { patch, changes }
}
export async function meaning(db: Workspace, query: string) {
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])]
    .filter(
      (s) =>
        ![
          'a',
          'the',
          'is',
          'in',
          'and',
          'of',
          'for',
          'my',
          'to',
          'on',
          'how',
          'i',
          'do',
          'where',
          'about',
        ].includes(s),
    )
    .slice(0, 10)
  if (!terms.length) throw Error('Enter a topic.')
  const exe =
    basename(__dirname) === 'Bridge'
      ? join(__dirname, 'folio-meaning')
      : __dirname.includes('/app.asar/')
        ? join(process.resourcesPath, 'folio-meaning')
        : join(__dirname, '../build/folio-meaning')
  const related = await new Promise<Record<string, string[]>>((resolve) => {
    const child = execFile(exe, [], { timeout: 8000 }, (e, out) => {
      try {
        resolve(e ? {} : JSON.parse(out))
      } catch {
        resolve({})
      }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(terms))
  })
  const weights = new Map<string, number>()
  for (const term of terms)
    for (const [i, w] of [term, ...(related[term] || [])].entries())
      weights.set(w, Math.max(weights.get(w) || 0, i ? 1.8 / (1 + i / 6) : 6))
  const hits = []
  const pages = new Map(
    db
      .list()
      .filter((p) => !p.template)
      .map((p) => [p.id, p]),
  )
  for (const { id, body } of db.all('SELECT id,body FROM search')) {
    const p = pages.get(id)
    if (!p) continue
    const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    const title = words(p.title),
      text = words((body || '') + ' ' + Object.values(p.props).join(' '))
    let score = 0
    const matches = []
    for (const [w, v] of weights)
      if (title.has(w) || text.has(w)) {
        score += v * (title.has(w) ? 3 : 1)
        matches.push(w)
      }
    if (score) hits.push({ id, title: p.title, url: linkedUrl(id), score, matches: matches.slice(0, 8) })
  }
  return {
    semantic: Object.values(related).some((x) => x.length),
    results: hits.sort((a, b) => b.score - a.score).slice(0, 80),
  }
}
