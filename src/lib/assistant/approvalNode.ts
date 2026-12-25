// What an approval says for each tool of the node that changes something stored.
import { RUNTIMES } from '@/lib/quickRuntimes'
import { sessionRuntimeById } from '@/lib/notebook/runtimes'
import { stringProp } from '@/lib/dataEntities'
import { formatBytes, formatDuration, stableJson } from '@/lib/utils'
import {
  Call, count, crateParts, filesWords, folderOf, isFields, languageOf, lastPart, PUBLIC_WARNING,
  type ApprovalFact, type ApprovalFile, type Description, type Fields, type Said,
} from './approvalCall'
import { cleanValue } from './untrusted'

const FOREVER = 'This cannot be undone.'

// ---- Datasets and profiles ----

/** A property of a dataset as a label: "datePublished" as "Date published". */
function propertyLabel(name: string): string {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A property as a person reads it: a reference by the name of what it points at. */
function propertyWords(value: unknown, graph: Fields[]): string {
  const one = (entry: unknown) => {
    const id = isFields(entry) && typeof entry['@id'] === 'string' ? entry['@id'] : null
    return id === null ? stringProp(entry) ?? '' : stringProp(graph.find((entity) => entity['@id'] === id)?.name) ?? id
  }
  return cleanValue((Array.isArray(value) ? value : [value]).map(one).filter(Boolean).join(', '), 200)
}

const LEFT_OUT = new Set(['@id', '@type', 'hasPart'])
/** The usual properties of a dataset; any other shows as the field it is, as its name is data too. */
const PROPERTIES = new Set([
  'name', 'description', 'license', 'author', 'creator', 'contributor', 'publisher', 'funder', 'keywords', 'version', 'identifier', 'url',
  'citation', 'conformsTo', 'about', 'isBasedOn', 'mentions', 'mainEntity', 'dateCreated', 'dateModified', 'datePublished',
])

/** What a new version of a dataset changes against the stored one. */
export function crateChanges(before: unknown, after: unknown): ApprovalFact[] {
  const [old, next] = [crateParts(before), crateParts(after)]
  const facts: ApprovalFact[] = []
  for (const name of new Set([...Object.keys(old.root), ...Object.keys(next.root)])) {
    if (LEFT_OUT.has(name)) continue
    const [was, now] = [propertyWords(old.root[name], old.graph), propertyWords(next.root[name], next.graph)]
    if (was !== now) facts.push({ label: PROPERTIES.has(name) ? propertyLabel(name) : cleanValue(name, 40), value: now || 'Removed', was: was || 'Nothing', ...(PROPERTIES.has(name) ? {} : { field: true }) })
  }
  const names = (files: ApprovalFile[]) => files.map((file) => file.name)
  const missing = (from: ApprovalFile[], other: ApprovalFile[]) => names(from).filter((name) => !names(other).includes(name))
  const listed = (label: string, list: string[]) => {
    if (list.length) facts.push({ label, value: `${count(list.length, 'file')}: ${cleanValue(list.join(', '), 200)}` })
  }
  listed('Added', missing(next.files, old.files))
  listed('Taken out', missing(old.files, next.files))
  const entries = (graph: Fields[], root: Fields) => new Map(graph.filter((entity) => entity !== root).map((entity) => [String(entity['@id']), stableJson(entity)]))
  const [left, right] = [entries(old.graph, old.root), entries(next.graph, next.root)]
  const others = [...new Set([...left.keys(), ...right.keys()])].filter((id) => left.get(id) !== right.get(id)).length
  if (others) facts.push({ label: 'Items', value: `${count(others, 'item')} changed` })
  return facts
}

function newDataset(call: Call): Said {
  const { root, graph, files, bytes } = crateParts(call.input.rocrate)
  const open = call.input.public === true
  return {
    facts: [
      ...call.group(),
      ...call.access(open),
      ...call.fact('Description', propertyWords(root.description, graph)),
      ...call.fact('License', propertyWords(root.license, graph)),
      ...call.fact('Files', files.length ? filesWords(files.length, bytes) : 'None'),
    ],
    files,
    ...(open ? { warning: PUBLIC_WARNING } : {}),
  }
}

function newVersion(call: Call): Said {
  const { stored } = call
  const { files, bytes, name } = crateParts(call.input.rocrate)
  const open = call.input.public
  const opened = open === true && stored.dataset?.public !== true
  if (!stored.dataset) {
    return {
      facts: [
        ...call.fact('Stored now', stored.reading ? 'Reading\u2026' : 'Could not be read'),
        ...call.fact('New name', name),
        ...(typeof open === 'boolean' ? call.access(open) : []),
        ...call.fact('Files', filesWords(files.length, bytes)),
      ],
      files,
      ...(opened ? { warning: PUBLIC_WARNING } : {}),
    }
  }
  const changes = crateChanges(stored.dataset.crate, call.input.rocrate)
  const access = typeof open === 'boolean' && open !== stored.dataset.public ? call.access(open, stored.dataset.public) : []
  return {
    facts: [...call.group(stored.dataset.groupId), ...access, ...(changes.length || access.length ? changes : call.fact('Changes', 'None found'))],
    ...(opened ? { warning: PUBLIC_WARNING } : {}),
  }
}

const storedName = (call: Call) => (call.stored.dataset ? crateParts(call.stored.dataset.crate).name : '')

function goneDataset(call: Call): Said {
  const { stored } = call
  const files = stored.dataset ? crateParts(stored.dataset.crate).files : []
  return {
    facts: [
      ...(stored.dataset ? [...call.group(stored.dataset.groupId), ...call.access(stored.dataset.public)] : call.fact('Stored now', stored.reading ? 'Reading\u2026' : 'Could not be read')),
      ...(storedName(call) ? [] : call.id('Id', 'id')),
      ...call.fact('Files', files.length ? count(files.length, 'file') : ''),
    ],
    warning: `${FOREVER} The files stay in their buckets.`,
  }
}

// ---- Files and buckets ----

const isFolder = (call: Call) => call.text('key').endsWith('/') && !call.raw('text')

function writtenFile(call: Call): Said {
  const { stored } = call
  const key = call.text('key', 1024)
  if (isFolder(call)) return { facts: [...call.bucket(), ...call.fact('In the folder', folderOf(key), { mono: true })] }
  const text = call.raw('text')
  const before = stored.file?.text
  const replaced = stored.file ? `The stored file${stored.file.size === undefined ? '' : `, ${formatBytes(stored.file.size)}`}` : ''
  return {
    facts: [
      ...call.bucket(),
      ...call.fact('Folder', folderOf(key), { mono: true }),
      ...(replaced ? call.fact('Replaces', replaced, { hint: 'It stays as a version' })
        : call.fact('Replaces', stored.file === null ? 'Nothing, the file is new' : stored.reading ? 'Reading\u2026' : 'Not known')),
      ...call.fact('Size', formatBytes(new TextEncoder().encode(text).length)),
    ],
    ...(text || before ? { content: { title: before === undefined ? 'Content' : 'Changes', language: languageOf(key), text, ...(before === undefined ? {} : { before }) } } : {}),
  }
}

const moved = (call: Call): Said => ({
  facts: [
    ...call.place('From', call.text('source_bucket'), call.text('source_key')),
    ...call.place('To', call.text('dest_bucket'), call.text('dest_key')),
    ...call.id('Version', 'source_version_id'),
  ],
})

// ---- Runs ----

const RESOURCES = (call: Call): ApprovalFact[] => {
  const [cores, ram, time] = [call.number('cpu_cores'), call.number('ram_bytes'), call.number('max_walltime_ms')]
  return call.fact('Resources', [cores ? count(cores, 'core') : '', ram ? `${formatBytes(ram)} memory` : '', time ? `up to ${formatDuration(time)}` : ''].filter(Boolean).join(', '))
}

const inputFiles = (call: Call): ApprovalFile[] => call.list('inputs').map((entry) => {
  const key = cleanValue(String(entry.key ?? ''), 1024)
  const folder = folderOf(key)
  const bucket = cleanValue(String(entry.bucket ?? ''), 200)
  return { name: lastPart(key) || 'A file', ...(bucket ? { hint: folder ? `${bucket}/${folder}` : bucket } : {}) }
})

function inputs(call: Call): ApprovalFact[] {
  const files = inputFiles(call)
  return call.fact('Inputs', files[0] ? `${count(files.length, 'file')}: ${files[0].name}${files.length > 1 ? ` and ${files.length - 1} more` : ''}` : '')
}

function results(call: Call): ApprovalFact[] {
  const outputs = call.list('outputs')
  const first = outputs[0]
  if (!first) return []
  const key = cleanValue(String(first.dest_key ?? first.key ?? first.container_path ?? ''), 200)
  // A result may go to another bucket than the one the run works in.
  const buckets = [...new Set(outputs.map((entry) => cleanValue(String(entry.bucket ?? ''), 100)).filter(Boolean))].join(', ')
  if (outputs.length === 1) return call.fact('Results', buckets ? `${buckets}/${key}` : key, { mono: true })
  return call.fact('Results', `${count(outputs.length, 'file')}${buckets ? ` in ${buckets}` : ''}, first ${key}`)
}

function script(call: Call): Said {
  const runtime = RUNTIMES.find((entry) => entry.id === call.text('runtime'))
  const packages = Array.isArray(call.input.dependencies) ? call.input.dependencies.map((entry) => cleanValue(String(entry), 60)).join(', ') : ''
  return {
    facts: [
      ...call.fact('Runs with', runtime?.label ?? call.text('runtime')),
      ...call.bucket(undefined, 'Works in'),
      ...inputs(call),
      ...results(call),
      ...call.fact('Packages', cleanValue(packages, 200)),
      ...RESOURCES(call),
      ...call.group(),
    ],
    filesLabel: 'Inputs',
    files: inputFiles(call),
    content: { title: 'Script', language: languageOf(`.${{ python: 'py', javascript: 'ts', bash: 'sh' }[runtime?.language ?? ''] ?? 'txt'}`), text: call.raw('script') },
  }
}

const argument = (value: unknown) => (/^[\w@%+=:,./-]+$/.test(String(value)) ? String(value) : `'${String(value).replace(/'/g, `'\\''`)}'`)

function submitted(outer: Call): Said {
  const call = outer.inner('spec')
  const workspace = call.inner('workspace')
  const words = (name: string) => (Array.isArray(call.input[name]) ? (call.input[name] as unknown[]).map(argument) : [])
  const command = [...words('entrypoint'), ...words('command')].join(' ')
  const variables = isFields(call.input.env) ? Object.keys(call.input.env).length : 0
  return {
    facts: [
      ...call.fact('Image', call.text('image'), { mono: true }),
      ...(workspace.text('bucket') ? workspace.bucket(undefined, 'Works in') : []),
      ...inputs(call),
      ...results(call),
      ...RESOURCES(call),
      ...call.fact('Variables', variables ? count(variables, 'variable') : ''),
      ...call.group(),
    ],
    filesLabel: 'Inputs',
    files: inputFiles(call),
    ...(command ? { content: { title: 'Command', language: 'shell', text: command } } : {}),
  }
}

const stoppedRun = (id: string) => (call: Call): Said => {
  const { run, reading } = call.stored
  return {
    facts: run
      ? [...call.fact('Kind', run.label), ...call.fact('State', run.state), ...call.fact('Sent', run.sent)]
      : [...call.id('Run', id), ...(reading ? call.fact('State', 'Reading\u2026') : [])],
    warning: 'What it has not stored yet is lost.',
  }
}

// ---- Workflows and applets ----

const byId = (label: string, name: string) => (call: Call): Said => ({ facts: call.id(label, name) })
const body = (call: Call) => call.inner('body')

const newAutomation = (call: Call): Said => {
  const spec = call.inner('spec')
  return {
    facts: [
      ...call.group(),
      ...call.fact('Description', call.text('description')),
      ...call.fact('Starts', spec.list('triggers').length ? count(spec.list('triggers').length, 'trigger') : ''),
      ...call.fact('Steps', spec.list('stages').length ? count(spec.list('stages').length, 'step') : ''),
      ...call.fact('Runs', 'After a group admin approves it'),
    ],
  }
}

const committed = (call: Call): Said => {
  const files = isFields(call.input.files) ? Object.entries(call.input.files) : []
  const removed = Array.isArray(call.input.removed) ? call.input.removed.map((path) => cleanValue(String(path), 200)) : []
  const [path, text] = files[0] ?? []
  return {
    facts: [
      ...call.id('Applet', 'applet_id'),
      ...call.fact('Note', call.text('message')),
      ...(files.length === 1 ? call.fact('File', cleanValue(path!, 200), { mono: true }) : call.fact('Files', files.length ? `${count(files.length, 'file')} written` : '')),
      ...call.fact('Taken out', removed.join(', ')),
    ],
    filesLabel: 'Files',
    files: files.map(([name, value]) => ({ name: cleanValue(name, 200), size: formatBytes(String(value).length) })),
    ...(files.length === 1 ? { content: { title: 'Content', language: languageOf(path!), text: new Call({ text }, call.portal, call.stored).raw('text') } } : {}),
  }
}

const WHO: Record<string, string> = { private: 'Only its makers', group_members: 'Members of the group', public: 'Anyone with the address' }

export const NODE_TOOLS: Record<string, Description> = {
  create_dataset: { about: (call) => ['dataset', 'Create dataset', crateParts(call.input.rocrate).name], say: newDataset },
  replace_dataset: { about: (call) => ['dataset', 'Change dataset', storedName(call) || crateParts(call.input.rocrate).name], say: newVersion },
  delete_dataset: { about: (call) => ['dataset', 'Delete dataset', storedName(call)], say: goneDataset, danger: true },
  create_profile: { about: (call) => ['profile', 'Create profile', crateParts(call.input.rocrate).name || call.text('slug')], say: (call) => ({ ...newDataset(call), files: [] }) },
  update_profile: { about: (call) => ['profile', 'Change profile', storedName(call) || crateParts(call.input.rocrate).name], say: (call) => ({ ...newVersion(call), files: [] }) },

  write_object: {
    about: (call) => (isFolder(call) ? ['folder', 'Create folder', lastPart(call.text('key', 1024))] : ['file', 'Write file', lastPart(call.text('key', 1024))]),
    say: writtenFile,
  },
  copy_object: { about: (call) => ['file', 'Copy file', lastPart(call.text('source_key', 1024))], say: moved },
  move_object: { about: (call) => ['file', 'Move file', lastPart(call.text('source_key', 1024))], say: moved },
  delete_object: {
    about: (call) => ['file', 'Delete file', lastPart(call.text('key', 1024))],
    danger: true,
    say: (call) => ({
      facts: [...call.bucket(), ...call.fact('Folder', folderOf(call.text('key', 1024)), { mono: true }), ...call.fact('Size', call.stored.file?.size === undefined ? '' : formatBytes(call.stored.file.size))],
      warning: 'It leaves the bucket. Its earlier versions stay until the bucket clears them.',
    }),
  },
  create_bucket: { about: (call) => ['bucket', 'Create bucket', call.text('name')], say: (call) => ({ facts: [...call.group(), ...call.fact('Node', call.portal.node(call.text('node_id')) ?? '')] }) },
  describe_bucket: {
    about: (call) => ['bucket', 'Describe bucket', call.text('bucket')],
    say: (call) => ({
      facts: [...call.fields({ title: 'Title', description: 'Description', license: 'License', version: 'Version' }), ...call.access(call.input.public === true)],
      ...(call.input.public === true ? { warning: PUBLIC_WARNING } : {}),
    }),
  },
  query_sql: {
    about: (call) => ['query', 'Run query', call.text('bucket')],
    say: (call) => ({ facts: [...call.bucket(), ...(call.input.output ? call.fact('Stored as', `${call.inner('output').text('bucket')}/${call.inner('output').text('key') || '_query_results/'}`, { mono: true }) : call.fact('Answer', 'Shown here'))], content: { title: 'Query', language: 'sql', text: call.raw('sql') } }),
  },

  run_script: { about: (call) => ['run', 'Start run', call.text('name')], say: script },
  submit_job: { about: (call) => ['run', 'Start run', call.inner('spec').text('name')], say: submitted },
  cancel_job: { about: () => ['run', 'Cancel run'], say: stoppedRun('id'), danger: true },

  start_session: {
    about: (call) => ['notebook', 'Start notebook', call.text('name')],
    say: (call) => ({ facts: [...call.group(), ...call.fact('Runs with', sessionRuntimeById(call.text('runtime'))?.label ?? call.text('runtime')), ...call.bucket(undefined, 'Works in'), ...RESOURCES(call)] }),
  },
  run_cell: { about: () => ['notebook', 'Run code'], say: (call) => ({ content: { title: 'Code', language: '', text: call.raw('code') } }) },
  interrupt_session: { about: () => ['notebook', 'Stop the running cell'], say: byId('Notebook', 'id') },
  end_session: { about: () => ['notebook', 'End notebook'], danger: true, say: (call) => ({ ...byId('Notebook', 'id')(call), warning: 'Its variables are lost. Stored files stay.' }) },

  start_workflow_run: { about: (call) => ['workflow', 'Start workflow', body(call).text('name')], say: (call) => ({ facts: [...body(call).id('Workflow', 'workflow_id'), ...body(call).fact('Version', body(call).text('version')), ...body(call).group()] }) },
  cancel_workflow_run: { about: () => ['workflow', 'Cancel workflow run'], danger: true, say: (call) => ({ ...byId('Run', 'run_id')(call), warning: 'Its running steps stop. You can resume it later.' }) },
  resume_workflow_run: { about: () => ['workflow', 'Resume workflow run'], say: byId('Run', 'run_id') },
  repeat_workflow_run: { about: () => ['workflow', 'Repeat workflow run'], say: byId('Run', 'run_id') },
  create_workflow: { about: (call) => ['workflow', 'Create workflow', body(call).text('name')], say: (call) => ({ facts: [...body(call).group(), ...body(call).fact('Description', body(call).text('description'))] }) },
  publish_workflow_version: { about: () => ['workflow', 'Publish workflow version'], say: (call) => ({ facts: [...call.id('Workflow', 'workflow_id'), ...body(call).fact('Note', body(call).text('message'))] }) },

  automation_create: { about: (call) => ['workflow', 'Create workflow', call.text('name')], say: newAutomation },
  automation_update: { about: (call) => ['workflow', 'Change workflow', call.text('name')], say: (call) => ({ ...newAutomation(call), facts: [...call.id('Workflow', 'automation_id'), ...newAutomation(call).facts!] }) },
  automation_request_approval: { about: () => ['workflow', 'Ask for approval of a workflow'], say: byId('Workflow', 'automation_id') },
  automation_pause: { about: () => ['workflow', 'Pause workflow'], say: byId('Workflow', 'automation_id') },
  automation_resume: { about: () => ['workflow', 'Resume workflow'], say: byId('Workflow', 'automation_id') },
  automation_start: { about: () => ['workflow', 'Start workflow'], say: byId('Workflow', 'automation_id') },
  automation_delete: { about: () => ['workflow', 'Delete workflow'], danger: true, say: (call) => ({ ...byId('Workflow', 'automation_id')(call), warning: `${FOREVER} Runs it started go on.` }) },

  applet_create: { about: (call) => ['applet', 'Create applet', call.text('name')], say: (call) => ({ facts: [...call.group(), ...call.fact('Address', call.text('slug'), { mono: true })] }) },
  applet_commit: { about: () => ['applet', 'Save files of an applet'], say: committed },
  applet_build: { about: () => ['applet', 'Build applet'], say: byId('Applet', 'applet_id') },
  applet_drafts: {
    about: () => ['applet', 'Capture finished drafts of an applet'],
    say: (call) => ({ facts: [...call.id('Applet', 'applet_id'), ...call.fact('Effect', 'Lists drafts and captures any finished build')] }),
  },
  applet_release: { about: () => ['applet', 'Release applet'], say: byId('Applet', 'applet_id') },
  applet_keep_draft: { about: () => ['applet', 'Keep draft of an applet'], say: byId('Applet', 'applet_id') },
  applet_delete_draft: { about: () => ['applet', 'Delete draft of an applet'], danger: true, say: (call) => ({ facts: [...call.id('Applet', 'applet_id'), ...call.id('Draft', 'build_id')], warning: FOREVER }) },
  applet_request_approval: {
    about: () => ['applet', 'Ask for approval of an applet'],
    say: (call) => ({ facts: [...call.id('Applet', 'applet_id'), ...call.fact('Version', call.text('version')), ...call.fact('Who may open it', WHO[call.text('access')] ?? call.text('access'))] }),
  },
  applet_pause: { about: () => ['applet', 'Pause applet'], say: byId('Applet', 'applet_id') },
  applet_resume: { about: () => ['applet', 'Resume applet'], say: byId('Applet', 'applet_id') },
}
