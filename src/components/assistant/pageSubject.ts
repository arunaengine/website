// What the open page is about, as the message box names it and as the ways to begin a chat follow it.
// A person can take the page out of the message; another page brings its own name back.
import { computed, ref, type Component } from 'vue'
import { CircleX, ChartLine, FileJson2, HardDrive, Package, Workflow } from '@lucide/vue'
import { usePageContext } from '@/composables/usePageContext'
import type { PageContext } from '@/lib/assistant/prompt'
import { truncateMiddle } from '@/lib/utils'

export interface PageSubject {
  /** The same page has the same key, also after a reload of its content. */
  key: string
  /** What kind of thing it is, empty where the name says it. */
  label: string
  name: string
}

export interface Start {
  text: string
  icon: Component
  /** A start that only asks is sent at once; one that begins longer work fills the message box. */
  asks: boolean
}

const LABELS: Record<string, string> = {
  dataset: 'Dataset',
  'data manager': 'Bucket',
  group: 'Group',
  run: 'Run',
  'workflow run': 'Workflow run',
  'system job': 'System job',
  'workflow studio': 'Workflow',
  'applet builder': 'Applet',
  'user profile': 'Person',
}
const RUNS = new Set(['run', 'workflow run'])
/** An empty chat shows this many ways to begin. */
const SHOWN = 4

const ask = (text: string, icon: Component): Start => ({ text, icon, asks: true })
const ANYWHERE: Start[] = [
  ask('Show the largest buckets', Package),
  ask('What ran lately?', Workflow),
  ask('Chart the storage per group', HardDrive),
  { text: 'Describe a dataset', icon: FileJson2, asks: false },
]
const ON_BUCKET: Start[] = [ask('What is in this bucket?', Package), ask('Chart the files per month', ChartLine)]
const ON_DATASET: Start[] = [ask('Summarize this dataset', FileJson2)]
const ON_RUN: Start[] = [ask('Explain this run', Workflow), ask('Why did my last run fail?', CircleX)]

/** The thing a page shows, or null where it has nothing to name, such as a list without an open entry. */
export function subjectOf(page: PageContext | null): PageSubject | null {
  if (!page) return null
  const { kind, details } = page
  if (kind === 'data manager') {
    const name = details.bucket ? `${details.bucket}/${details.prefix ?? ''}`.replace(/\/+$/, '') : ''
    return name ? { key: `${kind}:${name}`, label: LABELS[kind]!, name } : null
  }
  const id = details['document id'] || details.id || details['job id'] || details['run id'] || details.workflow || ''
  const name = page.title || (id ? truncateMiddle(id) : '')
  return name ? { key: `${kind}:${id || name}`, label: LABELS[kind] ?? '', name } : null
}

/** The ways to begin on this page: first those about what it shows, then the general ones. */
export function startsOf(page: PageContext | null): Start[] {
  let own: Start[] = []
  if (page?.kind === 'data manager' && page.details.bucket) own = ON_BUCKET
  else if (page?.kind === 'dataset') own = ON_DATASET
  else if (page && RUNS.has(page.kind)) own = ON_RUN
  return [...own, ...ANYWHERE].slice(0, SHOWN)
}

const takenOut = ref('')

export function usePageSubject() {
  const { currentPage } = usePageContext()
  const subject = computed(() => subjectOf(currentPage()))
  const included = computed(() => takenOut.value !== subject.value?.key)
  /** The page that goes with the next message; null once it was taken out. */
  const page = computed(() => (included.value ? currentPage() : null))
  const starts = computed(() => startsOf(page.value))

  function toggle() {
    takenOut.value = included.value ? subject.value?.key ?? '' : ''
  }

  return { subject, included, page, starts, toggle }
}
