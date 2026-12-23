import { effectScope, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { providePageContext } from '@/composables/usePageContext'
import { startsOf, subjectOf, usePageSubject } from './pageSubject'

const bucket = (name: string, prefix = '') => ({ kind: 'data manager', title: `${name}/${prefix}`, details: { bucket: name, prefix } })
const dataset = { kind: 'dataset', title: 'Leaf reads', details: { 'document id': '01HZXK8Q4M2N7P5R3S9T6V1W0Y' } }

describe('the thing a page is about', () => {
  it('is named with its kind', () => {
    expect(subjectOf(dataset)).toMatchObject({ label: 'Dataset', name: 'Leaf reads' })
    expect(subjectOf(bucket('raw', 'reads/2026/'))).toMatchObject({ label: 'Bucket', name: 'raw/reads/2026' })
    expect(subjectOf({ kind: 'workbench desk', title: 'Workbench', details: { tab: 'desk' } })).toMatchObject({ label: '', name: 'Workbench' })
  })

  it('falls back to a short id where the page knows no name', () => {
    const named = subjectOf({ kind: 'run', title: '', details: { 'job id': '01HZXK8Q4M2N7P5R3S9T6V1W0Y' } })
    expect(named?.label).toBe('Run')
    expect(named?.name.length).toBeLessThan(26)
  })

  it('is nothing on a page without an open thing', () => {
    expect(subjectOf(null)).toBeNull()
    expect(subjectOf({ kind: 'data manager', title: 'No bucket open', details: { bucket: '', prefix: '' } })).toBeNull()
  })
})

describe('the ways to begin', () => {
  const texts = (page: Parameters<typeof startsOf>[0]) => startsOf(page).map((start) => start.text)

  it('are the general ones where the page shows nothing special', () => {
    expect(texts(null)).toEqual(['Show the largest buckets', 'What ran lately?', 'Chart the storage per group', 'Describe a dataset'])
  })

  it('begin with what the page shows', () => {
    expect(texts(bucket('raw')).slice(0, 2)).toEqual(['What is in this bucket?', 'Chart the files per month'])
    expect(texts(dataset)[0]).toBe('Summarize this dataset')
    expect(texts({ kind: 'run', title: '', details: { 'job id': 'j-1' } }).slice(0, 2)).toEqual(['Explain this run', 'Why did my last run fail?'])
    expect(texts(bucket('raw'))).toHaveLength(4)
  })

  it('send themselves only when they ask', () => {
    expect(startsOf(null).filter((start) => !start.asks).map((start) => start.text)).toEqual(['Describe a dataset'])
  })
})

describe('usePageSubject', () => {
  it('leaves out a page a person took out, until another page opens', () => {
    const open = ref(bucket('raw'))
    const scope = effectScope()
    scope.run(() => providePageContext(() => open.value))
    const { subject, included, page, starts, toggle } = usePageSubject()
    expect(page.value?.details.bucket).toBe('raw')

    toggle()
    expect(included.value).toBe(false)
    expect(page.value).toBeNull()
    expect(subject.value?.name).toBe('raw')
    expect(starts.value[0]?.text).toBe('Show the largest buckets')

    open.value = bucket('results')
    expect(page.value?.details.bucket).toBe('results')
    open.value = bucket('raw')
    toggle()
    expect(page.value?.details.bucket).toBe('raw')
    scope.stop()
  })
})
