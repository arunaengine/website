import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { describe, expect, it } from 'vitest'
import ObjectIcon from './ObjectIcon.vue'

const render = (name: string, folder = false) => renderToString(createSSRApp(ObjectIcon, { name, folder }))

describe('object icon', () => {
  it('names the kind in the tooltip and gives every file the color of data', async () => {
    const html = await render('genome.faa')
    expect(html).toContain('title="protein sequences"')
    expect(html).toContain('lucide-dna')
    expect(html).toContain('text-tone-royal')
    expect(await render('genome.gff3')).toContain('title="GFF3 annotation"')
    expect(await render('notes.txt')).toContain('text-tone-royal')
    expect(await render('analysis.ipynb')).toContain('text-tone-indigo')
    expect(await render('genome.tsv')).toContain('lucide-file-spreadsheet')
  })

  it('keeps the kind of a compressed sequence', async () => {
    expect(await render('reads.fastq.gz')).toContain('title="compressed sequencing reads"')
    expect(await render('bundle.tar.gz')).toContain('title="archive"')
  })

  it('shows folders in the same blue', async () => {
    const html = await render('plots', true)
    expect(html).toContain('title="folder"')
    expect(html).toContain('text-tone-royal')
  })
})
