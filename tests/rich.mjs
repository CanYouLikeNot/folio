import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
const root = mkdtempSync(join(tmpdir(), 'folio-rich-'))
const client = new Client({ name: 'document-test', version: '1' })
const env = { ...process.env, FOLIO_HOME: root }
if (process.argv[2]) env.FOLIO_RENDER_APP = resolve(process.argv[2])
else if (!process.env.FOLIO_INSTALLED_TEST) {
  env.FOLIO_RENDER_APP = (await import('electron')).default
  env.FOLIO_RENDER_DEV = '1'
}
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [resolve(process.argv[3] || 'dist/folio-mcp.cjs')],
    env,
  }),
)
async function call(name, args = {}, fail = false) {
  const result = await client.callTool({ name, arguments: args })
  assert.equal(!!result.isError, fail, name + ' ' + result.content[0].text.slice(0, 160))
  if (fail) return
  const data = JSON.parse(result.content[0].text)
  if (name === 'review_page_layout') {
    const png = Buffer.from(result.content[1].data, 'base64')
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    assert.ok(png.length > 12000)
    assert.equal(data.missing_images, 0)
    assert.equal(data.overflow, false)
    if (process.env.FOLIO_TEST_OUTPUT)
      writeFileSync(join(process.env.FOLIO_TEST_OUTPUT, data.id + '-' + data.offset + '.png'), png)
    console.log(data)
  }
  return data
}
try {
  const sample = await call('compose_document', {
    title: 'Vehicle maintenance',
    sections: [{ type: 'actions', markdown: '- Inspect the engine' }],
  })
  assert.ok((await call('task_centre', { query: 'Inspect the engine' })).total === 1)
  assert.ok((await call('semantic_search', { query: 'vehicle' })).results.some((r) => r.id === sample.id))
  assert.equal((await call('page_connections', { id: sample.id })).total, 0)
  assert.equal((await call('review_workspace')).total, 0)
  const guide = await call('get_document_guide')
  assert.equal(guide.templates.length, 5)
  for (const { example } of guide.templates) {
    const starter = await call('compose_document', { template: example.template })
    await call('compose_document', example)
    const page = await call('fetch', { id: starter.id, include_blocks: true })
    assert.equal(page.blocks[0].type, 'callout')
  }
  const markdown = '## Next steps\n\n- **Send** a draft\n- [x] Confirm\n\n## Facts\n\n- Yellow'
  const [auto, plain] = await call('create_pages', {
    pages: [
      { title: 'Auto', markdown },
      { title: 'Plain', markdown, auto_checklists: false },
    ],
  })
  const fetch = async (id) => call('fetch', { id, include_blocks: true })
  assert.deepEqual(
    (await fetch(auto.id)).blocks.map((b) => b.type),
    ['heading', 'checkListItem', 'checkListItem', 'heading', 'bulletListItem'],
  )
  assert.equal((await fetch(auto.id)).blocks[2].props.checked, true)
  assert.equal((await fetch(plain.id)).blocks[1].type, 'bulletListItem')
  const p = await call('compose_document', {
    title: 'Harbour trail · Pilot launch',
    template: 'development',
    summary:
      'The walking route is ready for a trial. Check the signs at the west gate before opening the trail to visitors.',
    sections: [
      {
        type: 'columns',
        panels: [
          {
            title: 'Ready for the pilot',
            markdown:
              'The **2 km loop** starts at the boathouse. Blue markers lead visitors back to the quay.',
          },
          {
            title: 'Needs a decision',
            markdown: 'Choose a wet weather route before printing the final map.',
          },
        ],
      },
      {
        type: 'actions',
        heading: 'Opening checks',
        markdown:
          '- [x] Walk the route with the guide\n- Check the west gate signs\n- Print ten copies of the map',
      },
      { type: 'divider' },
      {
        type: 'tabs',
        panels: [
          { title: 'Saturday', markdown: 'Meet by the boathouse at 10 am.' },
          { title: 'Sunday', markdown: 'Meet by the café at 11 am.' },
        ],
      },
      {
        type: 'text',
        heading: 'Volunteer rota',
        markdown:
          '| Station | Team | Start |\n| --- | --- | --- |\n| West gate | Blue | 09:30 |\n| Boathouse | Gold | 10:00 |',
      },
      { type: 'toggle', heading: 'Route notes', markdown: 'Stay on the marked trail.' },
      { type: 'callout', colour: 'green', icon: '🌱', markdown: 'Leave space for wildlife along the shore.' },
    ],
  })
  const page = await fetch(p.url)
  assert.deepEqual(
    page.blocks.map((b) => b.type),
    [
      'callout',
      'columnList',
      'heading',
      'checkListItem',
      'checkListItem',
      'checkListItem',
      'divider',
      'tabGroup',
      'heading',
      'table',
      'toggleListItem',
      'callout',
    ],
  )
  assert.equal(page.blocks[3].props.checked, true)
  const review = await call('review_page_layout', { id: p.id, expected_revision: p.rev })
  assert.ok(review.next_offset > 0)
  await call('review_page_layout', { id: p.id, offset: review.next_offset })
  const t = await call('compose_document', {
    title: 'Reading a trail plan',
    cover: '',
    sections: [
      {
        type: 'text',
        heading: 'Review the checks',
        markdown: 'Read the two columns and tick off the opening checks.',
      },
      { type: 'text', markdown: 'Then review the rota.' },
    ],
  })
  const insert = { id: t.id, expected_revision: t.rev, after_block_id: t.inserted[1].id }
  const input = {
    ...insert,
    source_page: p.id,
    source_revision: p.rev,
    caption: 'The pilot page shows outstanding work below the route summary.',
  }
  await call('capture_screenshot', { ...input, pick_region: true }, true)
  await call('capture_screenshot', { ...input, source_revision: 2 }, true)
  const shot = await call('capture_screenshot', input)
  await call('capture_screenshot', input, true)
  const saved = await fetch(t.id)
  assert.equal(saved.blocks[2].props.caption, input.caption)
  assert.equal(saved.blocks[2].id, shot.block_id)
  assert.equal(saved.blocks[3].type, 'paragraph')
  await call('review_page_layout', { id: t.id, offset: 175 })
  await call('compose_document', { ...insert, summary: 'Stale' }, true)
  await call(
    'compose_document',
    { ...insert, expected_revision: shot.rev, after_block_id: 'missing', summary: 'Bad anchor' },
    true,
  )
  await call('compose_document', {
    ...insert,
    expected_revision: shot.rev,
    sections: [{ type: 'image', file_id: shot.file_id, caption: 'Another view' }],
  })
  assert.equal((await fetch(t.id)).blocks[2].props.caption, 'Another view')
  assert.equal((await fetch(p.id)).rev, p.rev)
  console.log('Templates, native blocks, PNG previews, captions and revision safety passed.')
} finally {
  await client.close()
  rmSync(root, { recursive: true, force: true })
}
