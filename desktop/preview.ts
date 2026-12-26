import { app, type BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Runs only inside the sandboxed Folio UI. No page text becomes JavaScript.
async function measure(id: string, offset: number) {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  for (let i = 0; i < 150; i++) {
    const area = document.querySelector<HTMLElement>('.scroll-area')
    const article = area?.querySelector<HTMLElement>('article.page-sheet')
    if (!area || !article || article.dataset.id !== id || !article.querySelector('.bn-editor')) {
      await wait(60)
      continue
    }
    document.activeElement instanceof HTMLElement && document.activeElement.blur()
    await document.fonts.ready
    const images = Array.from(article.querySelectorAll('img'))
    for (const img of images) img.loading = 'eager'
    await Promise.race([Promise.allSettled(images.map((img) => img.decode())), wait(3000)])
    await wait(220)
    area.scrollTop = offset
    await wait(260)
    const { x, y } = area.getBoundingClientRect()
    const width = area.clientWidth
    let height = area.clientHeight
    // Leave a heading or a short partly visible block for the next frame.
    for (const node of article.querySelectorAll('.bn-block-content')) {
      const bounds = node.getBoundingClientRect()
      const top = bounds.top - y
      if (
        area.scrollTop + area.clientHeight < area.scrollHeight - 1 &&
        top > height - 96 &&
        top < height &&
        (bounds.bottom - y > height || node.getAttribute('data-content-type') === 'heading')
      )
        height = Math.floor(top)
    }
    return {
      rect: { x: Math.ceil(x), y: Math.ceil(y), width, height },
      offset: area.scrollTop,
      next_offset:
        area.scrollTop + area.clientHeight < area.scrollHeight - 1
          ? Math.min(area.scrollHeight - area.clientHeight, Math.floor(area.scrollTop + height - 50))
          : null,
      total_height: area.scrollHeight,
      overflow: area.scrollWidth > width + 1,
      missing_images: images.filter((img) => !img.naturalWidth).length,
      scope:
        'Saved document body and page art in an isolated window. Other pages, row properties and live databases are excluded.',
    }
  }
  throw Error('Page was not ready')
}
export function renderPreview(win: BrowserWindow, id: string, home: string) {
  const offset = Number(process.env.FOLIO_OFFSET) || 0
  setTimeout(() => app.exit(2), 20000).unref()
  win.webContents.once('did-finish-load', async () => {
    try {
      const view = await win.webContents.executeJavaScript(
        '(' + measure.toString() + ')(' + JSON.stringify(id) + ',' + JSON.stringify(offset) + ')',
      )
      await win.capturePage(view.rect, { stayHidden: true, stayAwake: true })
      win.webContents.invalidate()
      await new Promise((resolve) => setTimeout(resolve, 350))
      const image = await win.capturePage(view.rect, { stayHidden: true, stayAwake: true })
      if (image.isEmpty()) throw Error('Empty capture')
      writeFileSync(join(home, 'page.png'), image.toPNG(), { flag: 'wx' })
      writeFileSync(join(home, 'page.json'), JSON.stringify(view), { flag: 'wx' })
      app.exit(0)
    } catch {
      app.exit(1)
    }
  })
}
