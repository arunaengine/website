import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// One thing keeps one icon and one kind of highlight one look, on every page and in both themes.
const root = fileURLToPath(new URL('..', import.meta.url))
const files = (readdirSync(root, { recursive: true }) as string[])
  .filter((file) => /\.(vue|ts)$/.test(file) && !file.includes('.test.') && !file.startsWith('test'))
  .map((file) => ({ file, text: readFileSync(join(root, file), 'utf8') }))

const ICONS: Record<string, string> = {
  Bucket: 'Package', Buckets: 'Package', Files: 'Files', Dataset: 'FileJson2', Datasets: 'FileJson2',
  Profile: 'ListChecks', Profiles: 'ListChecks', Runs: 'Workflow', 'Recent runs': 'Workflow', 'Run records': 'Workflow',
  Workflow: 'GitBranch', Workflows: 'GitBranch', 'Tool run': 'Wrench', Notebook: 'NotebookPen', Notebooks: 'NotebookPen',
  Applet: 'AppWindow', Applets: 'AppWindow', 'System jobs': 'ListTodo', Provenance: 'Waypoints', Graph: 'Waypoints',
  Inputs: 'FileInput', Results: 'FileOutput', Storage: 'HardDrive', Group: 'Users', Groups: 'Users', Members: 'Users',
  Repositories: 'BookMarked', Node: 'Server', Nodes: 'Server', Realm: 'Network', Published: 'CalendarDays', Started: 'CalendarDays', Updated: 'CalendarDays',
}

describe('looks', () => {
  it('gives each thing its one icon', () => {
    const wrong: string[] = []
    for (const { file, text } of files) {
      const tags = [...text.matchAll(/<\w+[^>]*?:icon="(\w+)"[^>]*?>(?:([A-Z][a-z ]+)<\/TabsTrigger>)?/g)]
        .map((match) => [/\b(?:title|label)="([^"]+)"/.exec(match[0])?.[1] ?? match[2], match[1]])
      const entries = [...text.matchAll(/\{[^{}]*\b(?:label|title): '([^']+)'[^{}]*\bicon: (\w+)/g)].map((match) => [match[1], match[2]])
      for (const [name, icon] of [...tags, ...entries]) if (name in ICONS && icon !== ICONS[name]) wrong.push(`${file}: ${name} wears ${icon}`)
    }
    expect(wrong).toEqual([])
  })

  it('tints with the shared grounds and edges only', () => {
    const tint = /(?<![\w:-])(?:bg|border|ring)-(?:primary|aruna-royal|destructive|status-\w+)\/(?:\d+|\[[\d.]+\])/g
    expect(files.flatMap(({ file, text }) => (text.match(tint) ?? []).map((found) => `${file}: ${found}`))).toEqual([])
  })

  it('defines the same colors for light and dark', () => {
    const theme = readFileSync(join(root, 'assets/main.css'), 'utf8')
    const names = (block: string) => new Set(block.match(/--(?:tone|status|guide|chosen|raised)[\w-]*(?=:)/g))
    const [light, dark] = [theme.slice(theme.indexOf(':root'), theme.indexOf('\n  .dark {')), theme.slice(theme.indexOf('\n  .dark {'), theme.indexOf('\n  * {'))]
    expect(names(dark)).toEqual(names(light))
    expect(dark).not.toContain('--mark-')
  })
})
