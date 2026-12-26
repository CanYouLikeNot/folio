import { block, describeBlock, parseMarkdown } from './blocks'
import type { Block } from './types'

export const styles = ['handover', 'research', 'guide', 'development', 'meeting'] as const
export type Style = (typeof styles)[number]
export type Section = {
  type: 'text' | 'callout' | 'actions' | 'columns' | 'tabs' | 'toggle' | 'divider' | 'image'
  heading?: string
  markdown?: string
  panels?: { title: string; markdown: string }[]
  colour?: string
  icon?: string
  file_id?: string
  caption?: string
}
type Recipe = {
  title: string
  icon: string
  cover: string
  description: string
  summary: string
  sections: Section[]
}
export const recipes: Record<Style, Recipe> = {
  handover: {
    title: 'Handover',
    icon: '🤝',
    cover: 'forest',
    description: 'Capture progress, blockers, decisions and links.',
    summary: 'What does the next person need to know first?',
    sections: [
      {
        type: 'columns',
        panels: [
          { title: 'Current position', markdown: 'What is working today?' },
          { title: 'Open questions', markdown: 'What needs a decision, and from whom?' },
        ],
      },
      {
        type: 'actions',
        heading: 'Next actions',
        markdown: '- Confirm who owns the next step\n- Agree a review date',
      },
      {
        type: 'toggle',
        heading: 'Evidence and links',
        markdown: 'Add verified results, dates and source links.',
      },
    ],
  },
  research: {
    title: 'Research report',
    icon: '🔎',
    cover: 'coast',
    description: 'Compare findings, evidence and limitations.',
    summary: 'What did you learn, and how confident are you?',
    sections: [
      { type: 'text', heading: 'Research question', markdown: 'What decision will the evidence inform?' },
      {
        type: 'text',
        heading: 'Findings',
        markdown: '| Finding | Evidence | Confidence |\n| --- | --- | --- |\n| | | |',
      },
      {
        type: 'tabs',
        panels: [
          { title: 'Method', markdown: 'How did you collect the evidence?' },
          { title: 'Limitations', markdown: 'Which questions remain unanswered?' },
          { title: 'Sources', markdown: 'Add references with dates.' },
        ],
      },
    ],
  },
  guide: {
    title: 'Technical guide',
    icon: '🛠️',
    cover: 'studio',
    description: 'Walk through setup, checks and troubleshooting.',
    summary: 'What will the reader be able to do?',
    sections: [
      {
        type: 'actions',
        heading: 'Before you start',
        markdown: '- Check the required versions\n- Confirm access',
      },
      {
        type: 'text',
        heading: 'Step 1 · Set up',
        markdown: 'Describe the first step. Add a screenshot where it helps.',
      },
      {
        type: 'callout',
        icon: '✅',
        colour: 'green',
        markdown: 'Describe the expected result and how to verify it.',
      },
      {
        type: 'toggle',
        heading: 'Troubleshooting',
        markdown: 'Describe a common symptom and how to resolve it.',
      },
    ],
  },
  development: {
    title: 'Development plan',
    icon: '🧭',
    cover: 'summit',
    description: 'Set scope, plan milestones and define acceptance checks.',
    summary: 'Which user problem will this solve?',
    sections: [
      {
        type: 'columns',
        panels: [
          { title: 'In scope', markdown: 'What will ship?' },
          { title: 'Out of scope', markdown: 'What can wait?' },
        ],
      },
      {
        type: 'text',
        heading: 'Milestones',
        markdown: '| Milestone | Owner | Target date |\n| --- | --- | --- |\n| | | |',
      },
      {
        type: 'actions',
        heading: 'Before release',
        markdown: '- Verify acceptance criteria\n- Test recovery and rollback',
      },
    ],
  },
  meeting: {
    title: 'Meeting notes',
    icon: '📝',
    cover: 'studio',
    description: 'An agenda, key decisions and actions with owners.',
    summary: 'What was the main outcome?',
    sections: [
      { type: 'text', heading: 'Agenda', markdown: 'What needs to be decided?' },
      { type: 'text', heading: 'Notes', markdown: 'Capture the key points here.' },
      {
        type: 'text',
        heading: 'Decisions',
        markdown: '| Decision | Reason | Owner |\n| --- | --- | --- |\n| | | |',
      },
      { type: 'actions', heading: 'Actions', markdown: '- Confirm owners and due dates' },
    ],
  },
}

const actionHeading =
  /^(?:next (?:steps|actions)|action (?:items|points)|actions|to[ -]?do(?: list)?|tasks|follow[ -]?ups?|checklist):?$/i
export function authorMarkdown(markdown: string, automatic = true, heading = '') {
  const blocks = parseMarkdown(markdown)
  if (!automatic) return blocks
  let actions = actionHeading.test(heading.trim())
  for (const b of blocks) {
    if (b.type === 'heading') actions = actionHeading.test(describeBlock(b).trim())
    else if (actions && b.type === 'bulletListItem') {
      b.type = 'checkListItem'
      b.props = { ...b.props, checked: false }
    } else if (b.type !== 'checkListItem') actions = false
  }
  return blocks
}
export function compose(
  sections: Section[],
  summary?: string,
  automatic = true,
  image?: (file: string, caption: string) => Block,
) {
  const out: Block[] = []
  if (summary) out.push(block('callout', summary, { icon: '💡', backgroundColor: 'blue' }))
  for (const s of sections) {
    if (s.heading && s.type !== 'toggle') out.push(block('heading', s.heading, { level: 2 }))
    switch (s.type) {
      case 'divider':
        out.push(block('divider'))
        break
      case 'image':
        if (!image || !s.file_id || !s.caption) throw Error('Images need a local file_id and caption.')
        out.push(image(s.file_id, s.caption))
        break
      case 'tabs':
      case 'columns': {
        const cols = s.type === 'columns'
        if (!s.panels || s.panels.length < 2 || s.panels.length > (cols ? 3 : 8))
          throw Error('Use 2–3 columns or 2–8 tabs.')
        out.push(
          block(
            cols ? 'columnList' : 'tabGroup',
            undefined,
            {},
            s.panels.map((p) => {
              const body = authorMarkdown(p.markdown, automatic, p.title)
              if (!body.length) throw Error('Include content in every panel.')
              return cols
                ? block('column', undefined, { width: 1 }, [block('heading', p.title, { level: 3 }), ...body])
                : block('tabPanel', p.title, {}, body)
            }),
          ),
        )
        break
      }
      default: {
        const body = authorMarkdown(s.markdown || '', automatic, s.heading)
        if (!body.length) throw Error('Include Markdown for ' + s.type + '.')
        if (s.type === 'text') out.push(...body)
        else if (s.type === 'actions') {
          for (const b of body) {
            if (b.type === 'checkListItem') out.push(b)
            else if (['bulletListItem', 'numberedListItem', 'paragraph'].includes(b.type))
              out.push({ ...b, type: 'checkListItem', props: { ...b.props, checked: false } })
            else throw Error('Use a Markdown list for actions.')
          }
        } else if (s.type === 'toggle') {
          if (!s.heading) throw Error('Give the toggle a heading.')
          out.push(block('toggleListItem', s.heading, {}, body))
        } else {
          const first = body.shift()!
          if (first.type !== 'paragraph') throw Error('Start a callout with a paragraph.')
          out.push(
            block(
              'callout',
              first.content,
              { icon: s.icon || '💡', backgroundColor: s.colour || 'blue' },
              body,
            ),
          )
        }
      }
    }
  }
  if (!out.length) throw Error('Add document content or select a template.')
  return out
}
export function starter(style: Style) {
  const { title, icon, cover, sections, summary } = recipes[style]
  return {
    title,
    icon,
    cover,
    blocks: compose(sections, summary),
    wide: sections.some((s) => s.type === 'columns'),
  }
}
export function insertBlocks(blocks: Block[], insert: Block[], after?: string) {
  if (!after) return [...blocks, ...insert]
  const at = blocks.findIndex((b) => b.id === after)
  if (at < 0) throw Error('Choose an existing top-level block on the destination page.')
  return [...blocks.slice(0, at + 1), ...insert, ...blocks.slice(at + 1)]
}
