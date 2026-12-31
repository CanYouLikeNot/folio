import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ImagePlus, X } from 'lucide-react'
import type { Change, PhoneBlock, PhonePage } from '../../desktop/phone/pages'

export type Draft =
  | { mode: 'new'; parent?: PhonePage }
  | { mode: 'title'; page: PhonePage }
  | { mode: 'edit'; page: PhonePage; block: PhoneBlock }
  | { mode: 'append'; page: PhonePage; kind: 'paragraph' | 'checkListItem' }
  | { mode: 'property'; page: PhonePage; field: PhonePage['props'][number] }
  | { mode: 'photo'; page: PhonePage }

export type Photo = { op: 'photo'; id: string; rev: number; caption: string; file: File }
export async function request<T>(route: string, data: unknown = {}, file?: File): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), file ? 100000 : 30000)
  try {
    const response = await fetch('/api/' + route, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        'X-Folio': 'workspace',
        'Content-Type': file ? 'application/octet-stream' : 'application/json',
        ...(file && route === 'photo' ? { 'X-Folio-Photo': encodeURIComponent(JSON.stringify(data)) } : {}),
      },
      body: file || JSON.stringify(data),
      signal: ctrl.signal,
    })
    if (response.status === 403) throw Error('Access unavailable. Check Mobile in Folio on your Mac.')
    if (response.ok && route === 'export') return (await response.blob()) as T
    const result = await response.json()
    if (!response.ok) throw Error(result.error || 'Check your connection.')
    return result
  } catch (error) {
    if (error instanceof TypeError || ctrl.signal.aborted)
      throw Error(
        'Can’t reach your Mac. Check Tailscale and keep Folio open. Refresh to check whether changes were saved.',
      )
    throw error
  } finally {
    clearTimeout(timer)
  }
}
export function Editor({
  draft: d,
  save,
  close,
  busy,
  error,
}: {
  draft: Draft
  save: (c: Change | Photo) => void
  close: () => void
  busy: boolean
  error: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, set] = useState(d.mode === 'title' ? d.page.title : d.mode === 'property' ? d.field.value : '')
  const [note, write] = useState('')
  const [values, edit] = useState(
    d.mode === 'edit' && d.block.runs?.length ? d.block.runs.map((s) => s.text) : [''],
  )
  const [kind, type] = useState<Extract<Change, { op: 'append' }>['kind']>(
    d.mode === 'append' ? d.kind : 'paragraph',
  )
  const [file, select] = useState<File>(),
    [preview, show] = useState('')
  const prop = d.mode === 'property' ? d.field : null
  const title =
    d.mode === 'new'
      ? d.parent?.kind === 'database'
        ? 'New row'
        : 'New page'
      : d.mode === 'title'
        ? 'Rename page'
        : d.mode === 'edit'
          ? 'Edit text'
          : d.mode === 'append'
            ? 'Add to page'
            : d.mode === 'photo'
              ? 'Add photo'
              : d.field.name
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    if (d.mode !== 'photo')
      el.querySelector<HTMLElement>('input:not([type=file]),textarea')?.focus({ preventScroll: true })
    return () => {
      el.close()
    }
  }, [])
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    show(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  function submit() {
    if (busy) return
    if (d.mode === 'new') {
      save({ op: 'new', title: text, note, parent: d.parent && { id: d.parent.id, rev: d.parent.rev } })
      return
    }
    const { id, rev } = d.page
    switch (d.mode) {
      case 'title':
        return save({ op: 'title', id, rev, title: text })
      case 'append':
        return save({ op: 'append', id, rev, kind, text })
      case 'edit':
        return save({ op: 'edit', id, rev, block: d.block.id, runs: values })
      case 'property':
        return save({ op: 'field', id, rev, dbRev: d.page.dbRev!, name: d.field.name, value: text })
      case 'photo':
        if (file) save({ op: 'photo', id, rev, file, caption: text })
    }
  }
  return (
    <dialog
      ref={dialog}
      className="edit-sheet"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <header>
          <button type="button" aria-label="Cancel" disabled={busy} onClick={close}>
            <X />
          </button>
          <strong>{title}</strong>
          <button
            className="primary"
            disabled={busy || (d.mode === 'photo' && (!file || file.size > 24 * 1024 * 1024))}
          >
            <Check />
            {busy ? 'Saving…' : 'Save'}
          </button>
        </header>
        <div className="editor-fields">
          <fieldset disabled={busy}>
            {error && <p role="alert">{error}</p>}
            {d.mode === 'new' && <small>In {d.parent?.title || 'Workspace'}</small>}
            {(d.mode === 'new' || d.mode === 'title') && (
              <input
                aria-label="Title"
                required
                maxLength={20000}
                value={text}
                onChange={(e) => set(e.target.value)}
                placeholder="Title"
              />
            )}
            {d.mode === 'new' && (
              <textarea
                aria-label="Note"
                maxLength={100000}
                value={note}
                onChange={(e) => write(e.target.value)}
                placeholder="Write a note…"
              />
            )}
            {d.mode === 'append' && (
              <>
                <select
                  aria-label="Block type"
                  value={kind}
                  onChange={(e) => type(e.target.value as typeof kind)}
                >
                  <option value="paragraph">Text</option>
                  <option value="checkListItem">Checklist</option>
                  <option value="heading">Heading</option>
                  <option value="bulletListItem">Bullet list</option>
                  <option value="callout">Callout</option>
                </select>
                <textarea
                  aria-label="New text"
                  required
                  maxLength={100000}
                  value={text}
                  onChange={(e) => set(e.target.value)}
                  placeholder={kind.endsWith('ListItem') ? 'One item per line…' : 'Start writing…'}
                />
              </>
            )}
            {d.mode === 'edit' && (
              <>
                {values.length > 1 && <small>Each section keeps its own formatting and links.</small>}
                {values.map((v, i) => (
                  <label key={i}>
                    {values.length > 1 &&
                      (d.block.runs?.[i]?.href || d.block.runs?.[i]?.page
                        ? 'Linked text'
                        : 'Text ' + (i + 1))}
                    <textarea
                      rows={values.length === 1 ? 6 : 2}
                      aria-label={'Text ' + (i + 1)}
                      value={v}
                      maxLength={100000}
                      onChange={(e) => edit(values.map((old, n) => (n === i ? e.target.value : old)))}
                    />
                  </label>
                ))}
              </>
            )}
            {prop &&
              (prop.options?.length ? (
                <select aria-label="Value" value={text} onChange={(e) => set(e.target.value)}>
                  <option value="">No value</option>
                  {text && !prop.options.includes(text) && <option>{text}</option>}
                  {prop.options.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              ) : (
                <input
                  type={
                    prop.type === 'date' && (!prop.value || /^\d{4}-\d\d-\d\d$/.test(prop.value))
                      ? 'date'
                      : prop.type === 'number'
                        ? 'number'
                        : 'text'
                  }
                  step="any"
                  aria-label="Value"
                  value={text}
                  maxLength={100000}
                  onChange={(e) => set(e.target.value)}
                />
              ))}
            {d.mode === 'photo' && (
              <>
                <label className="picker">
                  <ImagePlus /> Choose a photo
                  <input
                    aria-label="Photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/tiff,.heic,.heif"
                    onChange={(e) => select(e.target.files?.[0])}
                  />
                </label>
                {file && (
                  <small>
                    {file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB
                  </small>
                )}
                {file && file.size > 24 * 1024 * 1024 ? (
                  <p role="alert">Choose a photo under 24 MB.</p>
                ) : (
                  file &&
                  preview && <img className="preview" src={preview} alt="Preview" onError={() => show('')} />
                )}
                {!d.page.folder && (
                  <input
                    aria-label="Caption"
                    placeholder="Caption (optional)"
                    maxLength={1000}
                    value={text}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
                <small>
                  Folio saves a JPEG copy up to 3,200 pixels on the longest side. Your original stays on your
                  phone.
                </small>
              </>
            )}
          </fieldset>
        </div>
      </form>
    </dialog>
  )
}
