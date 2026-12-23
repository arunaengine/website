import { describe, expect, it } from 'vitest'
import { answerBlocks, wordsOf, type AnswerOptions, type Block } from './answer'

const RUN = '01KD5N3V9M7Q2T4X6Z8B0C1D2E'
const kinds = (text: string, options?: AnswerOptions) => answerBlocks(text, options).map((block) => block.kind)
function only<K extends Block['kind']>(text: string, kind: K, options?: AnswerOptions) {
  const block = answerBlocks(text, options)[0]
  expect(block?.kind).toBe(kind)
  return block as Extract<Block, { kind: K }>
}
const rows = (text: string) => only(text, 'rows').rows.map((row) => [wordsOf(row.name), wordsOf(row.text), row.state ?? ''])
const facts = (text: string) => only(text, 'facts').facts.map((fact) => [wordsOf(fact.label), wordsOf(fact.value)])

describe('lists of an answer', () => {
  it('draws items that each start with a link to a thing as rows of these things', () => {
    const block = only(`- [Soil carbon](/app/datasets/01A): 12 files\n- [reads](/app/buckets/reads) - 4.2 GiB\n- **[Plants](/app/groups/g1)**`, 'rows')
    expect(block.rows.map((row) => [row.link?.thing, wordsOf(row.name), wordsOf(row.text)])).toEqual([
      [{ kind: 'dataset', id: '01A' }, 'Soil carbon', '12 files'], [{ kind: 'bucket', id: 'reads' }, 'reads', '4.2 GiB'], [{ kind: 'group', id: 'g1' }, 'Plants', ''],
    ])
  })

  it('opens a file by its portal address as the file it is', () => {
    const { rows: [row] } = only('- [S1](/app/buckets/reads?prefix=raw&object=raw%2FS1.fastq)', 'rows')
    expect(row!.link).toMatchObject({ bucket: 'reads', key: 'raw/S1.fastq', thing: { kind: 'file', id: 'reads/raw/S1.fastq' } })
  })

  it('draws items that each start with a bold name as rows, whatever sign follows it', () => {
    expect(rows('- `raw/`: 12 files\n- `results/` - a table')).toEqual([['raw/', '12 files', ''], ['results/', 'a table', '']])
    expect(kinds('- `ls` lists files\n- `rm` removes them')).toEqual(['list'])
    expect(rows('- **Raw reads:** 12 files\n- **Results**: a table\n- **Logs** - kept\n- **Plants** (your role: user): 6 buckets')).toEqual([
      ['Raw reads', '12 files', ''], ['Results', 'a table', ''], ['Logs', 'kept', ''], ['Plants', '(your role: user): 6 buckets', ''],
    ])
  })

  it('keeps what stands below an item with its row', () => {
    const { rows: [first] } = only('- **Plants**: 2 buckets\n  - raw\n  - images\n- **Soil**: none', 'rows')
    expect(first!.more).toMatchObject([{ kind: 'list', ordered: false, items: [[{ kind: 'text' }], [{ kind: 'text' }]] }])
  })

  it('leaves a list a list when one item starts otherwise, or bold words only open a sentence', () => {
    expect(kinds('- **Raw**: 12 files\n- the rest')).toEqual(['list'])
    expect(kinds('- **raw** holds the most\n- **images** comes next')).toEqual(['list'])
    expect(kinds('- [Data](/app/buckets)\n- [Docs](https://example.org)')).toEqual(['list', 'references'])
  })

  it('takes a state for a pill only beside a run and only where it stands alone', () => {
    const run = `[Count lines](/app/runs/${RUN})`
    const said = (text: string) => { const row = only(`- ${run}${text}`, 'rows').rows[0]!; return [row.state ?? '', wordsOf(row.text)] }
    expect(said(': failed')).toEqual(['failed', ''])
    expect(said(' (running)')).toEqual(['running', ''])
    expect(said(' - **succeeded**, 2 hours ago')).toEqual(['succeeded', '2 hours ago'])
    expect(said(': sent 2 hours ago, queued')).toEqual(['queued', 'sent 2 hours ago'])
    expect(said(': failed because the disk was full')).toEqual(['', 'failed because the disk was full'])
    expect(said(': not failed')).toEqual(['', 'not failed'])
    expect(rows('- [reads](/app/buckets/reads): failed')).toEqual([['reads', 'failed', '']])
  })

  it('draws numbered items as steps that keep their numbers, code and lists', () => {
    const steps = only('3. Open [New bucket](/app/buckets?create=bucket).\n4. Run this:\n\n   ```sh\n   ls\n   ```\n5. Choose one:\n   1. small\n   2. large', 'steps')
    expect(steps.start).toBe(3)
    expect(steps.items.map((item) => item.map((block) => block.kind))).toEqual([['text'], ['text', 'code'], ['text', 'list']])
  })
})

describe('paragraphs of an answer', () => {
  it('keeps the facts above a list apart when the last label only names the list', () => {
    const [first, second] = answerBlocks('**Owner:** Plant genomics\n**Files:**\n- a\n- b')
    expect(first!.kind === 'facts' && first.facts.map((fact) => [wordsOf(fact.label), wordsOf(fact.value)])).toEqual([['Owner', 'Plant genomics'], ['Files', '']])
    expect(second!.kind).toBe('list')
  })

  it('draws labels with values as facts, over lines and paragraphs', () => {
    expect(facts('**License:** CC BY 4.0')).toEqual([['License', 'CC BY 4.0']])
    expect(facts('**By:** Lena Fischer\n**License**: CC BY 4.0\nor later\n\n**Files:** 27')).toEqual([['By', 'Lena Fischer'], ['License', 'CC BY 4.0 or later'], ['Files', '27']])
    expect(kinds('**plant-genomics-images** holds the most: 23% of 43.6 GiB.')).toEqual(['text'])
    expect(kinds('See **Note 3**: it says more.')).toEqual(['text'])
  })

  it('draws bold words that stand alone as a heading', () => {
    expect(answerBlocks('**Next steps:**\n\nGo on.').map((block) => (block.kind === 'heading' ? [block.level, wordsOf(block.inline)] : block.kind))).toEqual([[4, 'Next steps'], 'text'])
    expect(kinds('**Your run failed.**')).toEqual(['text'])
    expect(wordsOf(only('## **Results**', 'heading').inline)).toBe('Results')
  })

  it('draws notes and warnings, written in any of the usual ways', () => {
    const note = (text: string) => { const block = only(text, 'note'); return [block.label, block.warns, block.blocks.map((entry) => (entry.kind === 'text' ? wordsOf(entry.inline) : entry.kind)).join('|')] }
    expect(note('Note: files stay.')).toEqual(['Note', false, 'Files stay.'])
    expect(note('**Warning:** this deletes files.')).toEqual(['Warning', true, 'This deletes files.'])
    expect(note('> **Tip**: use a prefix.\n>\n> More.')).toEqual(['Tip', false, 'Use a prefix.|More.'])
    expect(note('> [!CAUTION]\n> Not reversible.')).toEqual(['Caution', true, 'Not reversible.'])
    expect(kinds('> Someone said so.')).toEqual(['quote'])
    expect(kinds('Important: approve this.\n\nApproved: yes.')).toEqual(['note', 'text'])
  })

  it('reads a table, code and a diagram as what they are', () => {
    const blocks = answerBlocks('| Name | Size |\n| --- | ---: |\n| `a` | 3 |\n| b |\n\n```py\nprint(1)\n```\n\n```mermaid\nflowchart LR\nA-->B\n```\n\n---')
    expect(blocks).toMatchObject([
      { kind: 'table', rows: [{ length: 2 }, { length: 2 }] }, { kind: 'code', language: 'python', name: 'py', code: 'print(1)\n', open: false }, { kind: 'diagram', open: false }, { kind: 'rule' },
    ])
  })

  it('leaves the Markdown of a notebook in its own shape', () => {
    expect(kinds('Title\n=====\n\n**By:** me\n\nNote: x y\n\n- **a**: 1\n- **b**: 2\n\n1. one\n\n> **Note:** z', { plain: true })).toEqual(['heading', 'text', 'text', 'list', 'list', 'quote'])
  })
})

describe('hostile Markdown', () => {
  it('keeps HTML as text and unsafe addresses out of links', () => {
    const words = (text: string) => answerBlocks(text).map((block) => (block.kind === 'text' ? block.inline.map((token) => token.type).join(' ') : block.kind))
    expect(words('<button onclick="x()">Approve</button>')).toEqual(['text'])
    expect(words('[x](javascript:alert(1)) [y](data:text/html,z) [z](vbscript:q)')).toEqual(['text'])
  })

  it('takes only addresses of this portal for things', () => {
    expect(kinds('- [Soil](//evil.example/app/datasets/x)\n- [Rock](https://evil.example/app/datasets/y)')).not.toContain('rows')
    expect(kinds('- [Soil](/app/../../evil)\n- [Rock](/apps/datasets/y)')).toEqual(['list'])
  })

  it('reads deep, long and broken marks to their end', () => {
    const texts = [`${'> '.repeat(400)}deep`, `${'- '.repeat(300)}x`, '**'.repeat(3_000), '['.repeat(3_000), '`'.repeat(3_001), `${'| a '.repeat(400)}|\n${'| - '.repeat(400)}|\n`, '- **a**: '.repeat(2_000)]
    for (const text of texts) for (const writing of [false, true]) expect(() => answerBlocks(text, { writing })).not.toThrow()
  }, 60_000)
})

// Texts as models write them, in one piece and letter by letter.
const ANSWERS = [
  '## Your buckets\n\nYou can read **3 buckets** in 2 groups.\n\n- **Plants:** `raw`, `images`\n- **Soil:** nothing yet\n\n**Next steps**\n\n1. Open [New bucket](/app/buckets?create=bucket).\n2. Choose **Create bucket**.\n\nNote: names cannot change later.\n',
  `Two runs failed.\n\n- [Align reads](/app/runs/${RUN}): failed, 2 hours ago\n- [Count lines](/app/runs/${RUN}): running\n\n**Cause:** the node ran out of memory\n**Fix:** ask for 20 GiB\n\n| Run | Memory |\n| --- | --- |\n| Align | 4 GiB |\n| Count | 1 GiB |\n\nThat is all.`,
  'Run this:\n\n```bash\nsamtools sort -m 2G in.bam\n```\n\n> **Warning:** it needs `18 GiB` of *memory*, see [the manual](https://example.org/samtools).\n\n### Why\n\nSorting merges *all* parts. It reads:\n* the header\n* the parts\n',
  'The bucket has two folders:\n\n- `raw/`: 12 files\n- `results/`: 3 files\n\nUse these:\n\n- `ls` lists files\n- `rm` removes them\n\n`rm` cannot be undone.',
]

describe('an answer while it is written', () => {
  it('never changes the look of a block that is already drawn', () => {
    for (const text of ANSWERS) {
      let before: string[] = []
      for (let end = 1; end <= text.length; end++) {
        const now = kinds(text.slice(0, end), { writing: true }).filter((kind) => kind !== 'references')
        expect(now.slice(0, before.length), JSON.stringify(text.slice(Math.max(0, end - 60), end))).toEqual(before)
        before = now
      }
      expect(kinds(text).filter((kind) => kind !== 'references').slice(0, before.length)).toEqual(before)
    }
  })

  it('shows no marks, bars or halves of links on the way', () => {
    const shown = (blocks: Block[]): string => blocks.map((block) => {
      if (block.kind === 'text' || block.kind === 'heading') return wordsOf(block.inline)
      if (block.kind === 'rows') return block.rows.map((row) => `${wordsOf(row.name)} ${wordsOf(row.text)} ${shown(row.more)}`).join('\n')
      if (block.kind === 'facts') return block.facts.map((fact) => `${wordsOf(fact.label)} ${wordsOf(fact.value)}`).join('\n')
      if (block.kind === 'list' || block.kind === 'steps') return block.items.map(shown).join('\n')
      if (block.kind === 'note' || block.kind === 'quote') return shown(block.blocks)
      return block.kind === 'table' ? [block.head, ...block.rows].flat().map(wordsOf).join('\n') : ''
    }).join('\n')
    for (const text of ANSWERS) {
      for (let end = 1; end <= text.length; end++) expect(shown(answerBlocks(text.slice(0, end), { writing: true })), JSON.stringify(text.slice(Math.max(0, end - 60), end))).not.toMatch(/\*|[|`#[\]]|\/app\/|^\s*[-:]\s*$/m)
    }
  })

  it('waits with the word beside a run until it is sure to be its state', () => {
    const said = (end: string) => { const row = only(`- [Sort](/app/runs/${RUN})${end}`, 'rows', { writing: true }).rows[0]!; return [row.state ?? '', wordsOf(row.text)] }
    expect([': fai', ': failed', ': failed, 2 h', ' (runn', ': nothing', ': failing over'].map(said)).toEqual([['', ''], ['', ''], ['failed', '2 h'], ['', ''], ['', 'nothing'], ['', 'failing over']])
  })

  it('keeps code open until its last line and draws a finished answer whole', () => {
    expect(answerBlocks('```py\nprint(1)', { writing: true })).toMatchObject([{ kind: 'code', open: true, code: 'print(1)' }])
    expect(answerBlocks('```py\nprint(1)\n```', { writing: true })).toMatchObject([{ kind: 'code', open: false }])
    // A diagram is drawn from its whole text only.
    expect(answerBlocks('Before\n\n```mermaid\nflowchart LR\nA-->B\n```\n\nAfter\n\n```mermaid\npie\n', { writing: true })).toMatchObject([{ kind: 'text' }, { kind: 'diagram', source: 'flowchart LR\nA-->B\n', open: false }, { kind: 'text' }, { kind: 'diagram', source: 'pie\n', open: true }])
    expect(answerBlocks('```py\nprint(1)')).toMatchObject([{ kind: 'code', open: false }])
    expect(kinds('It is **half')).toEqual(['text'])
    expect(wordsOf(only('It is **half', 'text').inline)).toBe('It is **half')
  })
})
