// What an approval says for the tools of a form, a builder or an editor that is open. Nothing of these
// is stored before the person saves; what stands in the form now is shown beside what it would become.
import { sessionRuntimeById } from '@/lib/notebook/runtimes'
import { RUNTIMES } from '@/lib/quickRuntimes'
import { gbToGib } from '@/lib/utils'
import { Call, count, isFields, plainText, type ApprovalFact, type Description, type Said } from './approvalCall'
import { cleanValue } from './untrusted'

const fixed = (thing: ReturnType<Description['about']>[0], action: string): Description => ({ about: () => [thing, action] })

// ---- The run form ----

const gib = (value: string) => (value && Number.isFinite(Number(value)) ? `${gbToGib(Number(value))}\u00a0GiB` : value)
const runGib = (value: string) => (value && Number.isFinite(Number(value)) ? `${value}\u00a0GiB` : value)

function runRoom(call: Call): Said {
  const now = call.portal.runForm()?.resources
  const facts = [
    ...call.fields({ cpu_cores: 'Cores' }, { cpu_cores: now?.cpuCores }),
    ...call.fields({ ram_gb: 'Memory', disk_gb: 'Disk' }, { ram_gb: now?.ramGb, disk_gb: now?.diskGb })
      .map((fact) => ({ ...fact, value: runGib(fact.value), ...(fact.was ? { was: runGib(fact.was) } : {}) })),
  ]
  return { facts: facts.map((fact) => (fact.value === 'Nothing' ? { ...fact, value: 'The node decides' } : fact)) }
}

function runPlace(call: Call): Said {
  const now = call.portal.runForm()?.placement
  const place = (target: string) => (target === 'local' ? 'This computer' : target === 'realm' ? 'The realm' : target)
  const node = (id: string) => call.portal.node(id) ?? id
  const labels = call.list('constraints').map((entry) => `${cleanValue(String(entry.key), 60)} = ${cleanValue(String(entry.value), 60)}`)
  return {
    facts: [
      ...call.fact('Runs on', place(call.text('target')), now && now.target !== call.text('target') ? { was: place(now.target) } : {}),
      ...call.fact('Node', call.input.node === undefined ? '' : node(call.text('node')) || 'Any', now?.node ? { was: node(now.node) } : {}),
      ...call.fields({ executor_kind: 'Runs with' }, { executor_kind: now?.executorKind }),
      ...call.fact('Labels', labels.join(', ')),
    ],
  }
}

const runtimeName = (id: string) => RUNTIMES.find((entry) => entry.id === id)?.label ?? id

const RUN_FORM: Record<string, Description> = {
  set_run_field: {
    about: (call) => ['run', { name: 'Set the name of the run', description: 'Set the description of the run', group: 'Set the group of the run' }[call.text('field')] ?? 'Change the run'],
    say: (call) => {
      const [field, form] = [call.text('field'), call.portal.runForm()]
      const was = field === 'name' ? form?.name : field === 'description' ? form?.description : form?.group
      const value = field === 'group' ? call.portal.group(call.text('value')) ?? call.text('value') : call.text('value')
      const old = field === 'group' ? call.portal.group(was ?? '') ?? was : was
      return { facts: call.fact({ name: 'Name', description: 'Description', group: 'Group' }[field] ?? 'Value', value || 'Nothing', old && old !== value ? { was: cleanValue(old) } : {}) }
    },
  },
  set_run_executor: {
    about: () => ['run', 'Set what runs'],
    say: (call) => {
      const now = call.portal.runForm()?.executor
      const facts = call.fields({ runtime: 'Runs with', image: 'Image', command: 'Command', workdir: 'Folder' }, { runtime: now?.runtime, image: now?.image, command: now?.command, workdir: now?.workdir })
      return { facts: facts.map((fact) => (fact.label === 'Runs with' ? { ...fact, value: runtimeName(fact.value), ...(fact.was ? { was: runtimeName(fact.was) } : {}) } : { ...fact, mono: true })) }
    },
  },
  set_run_script: { about: () => ['run', 'Write the script of the run'], say: (call) => ({ content: { title: 'Script', language: runLanguage(call), text: call.raw('text') } }) },
  add_run_input: { about: (call) => ['run', 'Add an input to the run', call.text('key').split('/').at(-1)], say: (call) => ({ facts: [...call.place('File', call.text('bucket'), call.text('key')), ...call.fact('Read at', call.text('path'), { mono: true })] }) },
  capture_run_output: {
    about: () => ['run', 'Keep a result of the run'],
    say: (call) => ({ facts: [...call.fact('Written at', call.text('path'), { mono: true }), ...(call.text('bucket') ? call.place('Kept as', call.text('bucket'), call.text('key') || '/') : call.fact('Kept in', 'The folder of the run'))] }),
  },
  set_run_resources: { about: () => ['run', 'Set the resources of the run'], say: runRoom },
  set_run_placement: { about: () => ['run', 'Set where the run goes'], say: runPlace },
}

function runLanguage(call: Call): string {
  const named = call.portal.runForm()?.executor.runtime ?? ''
  return { python: 'python', javascript: 'typescript', bash: 'shell' }[RUNTIMES.find((entry) => entry.id === named)?.language ?? ''] ?? ''
}

// ---- The profile form and the dataset editor ----

const STRENGTH: Record<string, string> = { MUST: 'Required', SHOULD: 'Recommended', MAY: 'Optional' }

const PROFILE_FORM: Record<string, Description> = {
  set_profile_basics: {
    about: () => ['profile', 'Change the profile'],
    say: (call) => {
      const now = call.portal.profileForm()
      const open = call.text('visibility')
      return {
        facts: [
          ...call.fields({ name: 'Name', description: 'Description', version: 'Version', license: 'License' }, { name: now?.name, description: now?.description, version: now?.version, license: now?.license }),
          ...(call.text('group') ? call.group(call.text('group')) : []),
          ...(open ? call.access(open === 'public', now ? now.visibility === 'public' : undefined) : []),
        ],
      }
    },
  },
  add_profile_entity: { about: (call) => ['profile', 'Add an entity to the profile', call.text('label') || shortTerm(call.text('type'))], say: (call) => ({ facts: call.fact('Type', call.text('type'), { mono: true }) }) },
  add_profile_property: {
    about: (call) => ['profile', 'Add a rule to the profile', call.text('label') || shortTerm(call.text('name'))],
    say: (call) => ({
      facts: [
        ...call.fact('On', shortTerm(call.text('entity'))),
        ...call.fact('Needed', STRENGTH[call.text('obligation')] ?? call.text('obligation')),
        ...call.fact('Holds', [call.text('kind'), shortTerm(call.text('target_type'))].filter(Boolean).join(', ')),
        ...call.fact('Description', call.text('description')),
      ],
    }),
  },
  remove_profile_property: { about: (call) => ['profile', 'Remove a rule from the profile', shortTerm(call.text('name'))], say: (call) => ({ facts: call.fact('On', shortTerm(call.text('entity'))) }) },
  remove_profile_entity: {
    about: (call) => ['profile', 'Remove an entity from the profile', shortTerm(call.text('type'))],
    say: (call) => {
      const rules = call.portal.profileForm()?.entities.find((entity) => entity.type === call.text('type'))?.properties.length
      return { facts: call.fact('With it', rules ? count(rules, 'rule') : '') }
    },
  },
}

function shortTerm(value: string): string {
  return value.replace(/^.*[/#]/, '') || value
}

const EDITOR: Record<string, Description> = {
  delete_entity: {
    about: (call) => ['entity', 'Delete dataset item', call.portal.entity(call.text('id', 1024))?.name || call.text('id')],
    danger: true,
    say: (call) => {
      const entity = call.portal.entity(call.text('id', 1024))
      return {
        facts: [
          ...call.fact('Kind', entity?.type ?? ''),
          ...call.fact('Id', call.text('id'), { mono: true }),
          ...call.fact('Used in', entity ? (entity.links ? `${count(entity.links, 'place')}, which lose it` : 'No other place') : ''),
        ],
        warning: 'This cannot be undone here. The stored dataset changes only when you save.',
      }
    },
  },
  edit_entity: { about: (call) => ['entity', 'Change dataset item', call.portal.entity(call.text('id', 1024))?.name] },
  create_entity: { about: (call) => ['entity', 'Add dataset item', call.inner('properties').text('name')] },
  rename_entity: { about: (call) => ['entity', 'Rename dataset item', call.text('new_id')] },
  apply_profile: fixed('profile', 'Set the profile of the dataset'),
  set_dataset_location: fixed('dataset', 'Set the place of the dataset'),
  import_person_orcid: { about: (call) => ['entity', 'Add a person from ORCID', call.text('orcid')] },
  import_organization_ror: { about: (call) => ['entity', 'Add an organization from ROR', call.text('ror')] },
}

// ---- The notebook and the query ----

const cellOf = (call: Call) => call.portal.notebook()?.cells.find((cell) => cell.cell_id === call.text('cell_id'))

/** The number a person sees beside a cell counts from the top; the id is nothing to read. */
function cellFact(call: Call): ApprovalFact[] {
  const at = call.portal.notebook()?.cells.findIndex((cell) => cell.cell_id === call.text('cell_id')) ?? -1
  return at < 0 ? call.id('Cell', 'cell_id') : call.fact('Cell', `${at + 1} of ${call.portal.notebook()!.cells.length}`)
}

function cellLanguage(call: Call, kind = cellOf(call)?.kind ?? ''): string {
  if (kind === 'markdown') return 'markdown'
  if (kind === 'bash') return 'shell'
  return sessionRuntimeById(call.portal.notebook()?.runtime ?? '')?.lang === 'deno' ? 'typescript' : 'python'
}

const cellSource = (call: Call): Said => {
  const cell = cellOf(call)
  return { facts: cellFact(call), ...(cell?.source ? { content: { title: 'Cell', language: cellLanguage(call), text: plainText(cell.source) } } : {}) }
}

const NOTEBOOK: Record<string, Description> = {
  add_notebook_cell: {
    about: () => ['notebook', 'Add a cell to the notebook'],
    say: (call) => ({ facts: call.fact('Kind', { code: 'Code', markdown: 'Markdown', bash: 'Bash', pipeline: 'Pipeline' }[call.text('kind')] ?? call.text('kind')), ...(call.raw('source') ? { content: { title: 'Cell', language: cellLanguage(call, call.text('kind')), text: call.raw('source') } } : {}) }),
  },
  edit_notebook_cell: {
    about: () => ['notebook', 'Change a cell of the notebook'],
    say: (call) => ({ facts: cellFact(call), content: { title: 'Changes', language: cellLanguage(call), text: call.raw('source'), ...(cellOf(call) && !cellOf(call)!.truncated ? { before: plainText(cellOf(call)!.source) } : {}) } }),
  },
  remove_notebook_cell: { about: () => ['notebook', 'Delete a cell of the notebook'], danger: true, say: (call) => ({ ...cellSource(call), warning: 'This cannot be undone. Its results go too.' }) },
  move_notebook_cell: { about: () => ['notebook', 'Move a cell of the notebook'], say: (call) => ({ facts: [...cellFact(call), ...call.fact('By', call.number('offset') ? `${count(Math.abs(call.number('offset')!), 'place')} ${call.number('offset')! < 0 ? 'up' : 'down'}` : '')] }) },
  set_notebook_cell_type: { about: () => ['notebook', 'Change the kind of a cell'], say: (call) => ({ facts: [...cellFact(call), ...call.fact('Kind', call.text('kind'), { was: cellOf(call)?.kind })] }) },
  save_notebook: { about: (call) => ['notebook', 'Save the notebook', call.portal.notebook()?.name], say: (call) => ({ facts: call.place('Place', call.portal.notebook()?.bucket ?? '', call.portal.notebook()?.key ?? '') }) },
  capture_notebook: { about: (call) => ['dataset', 'Create a dataset of the notebook', call.portal.notebook()?.name], say: (call) => ({ facts: [...call.fact('Access', 'Group only'), ...call.fact('Cells', call.portal.notebook() ? count(call.portal.notebook()!.cells.length, 'cell') : '')] }) },
  set_notebook_kernel: {
    about: () => ['notebook', 'Set what the notebook runs on'],
    say: (call) => ({
      facts: [
        ...call.fact('Runs with', call.text('runtime') ? sessionRuntimeById(call.text('runtime'))?.label ?? call.text('runtime') : ''),
        ...call.fact('Cores', call.text('cpu_cores')),
        ...call.fact('Memory', call.text('ram_gb') ? gib(call.text('ram_gb')) : ''),
        ...call.fact('From', 'The next start'),
      ],
      ...(call.raw('dependencies') ? { content: { title: 'Packages', language: call.text('dependency_kind') === 'conda' ? 'yaml' : '', text: call.raw('dependencies') } } : {}),
    }),
  },
  start_notebook_kernel: {
    about: (call) => ['notebook', call.input.restart === true ? 'Restart the notebook session' : 'Start the notebook session'],
    danger: (call) => call.input.restart === true,
    say: (call) => (call.input.restart === true ? { warning: 'Its variables are lost. The notebook and its files stay.' } : {}),
  },
  stop_notebook_kernel: { about: () => ['notebook', 'Stop the notebook session'], danger: true, say: () => ({ warning: 'Its variables are lost. The notebook and its files stay.' }) },
  run_notebook_cell: { about: () => ['notebook', 'Run a cell of the notebook'], say: cellSource },
  run_all_cells: { about: () => ['notebook', 'Run all cells of the notebook'], say: (call) => ({ facts: call.fact('Cells', call.portal.notebook() ? count(call.portal.notebook()!.cells.filter((cell) => cell.kind !== 'markdown').length, 'cell') : '') }) },
  clear_notebook_outputs: { about: (call) => ['notebook', call.text('cell_id') ? 'Clear the results of a cell' : 'Clear all results of the notebook'], danger: true, say: (call) => ({ facts: call.text('cell_id') ? cellFact(call) : [], warning: 'Running the cells again makes new ones.' }) },
}

const QUERY: Record<string, Description> = {
  set_sql_query: {
    about: () => ['query', 'Write the query'],
    say: (call) => {
      const before = call.portal.query()
      return { content: { title: before ? 'Changes' : 'Query', language: 'sql', text: call.raw('sql'), ...(before ? { before: plainText(before) } : {}) } }
    },
  },
  add_sql_source: { about: (call) => ['query', 'Add a table to the query', call.text('alias')], say: (call) => ({ facts: [...call.fact('Reads', { table: 'A table', key: 'A file', prefix: 'All files of a folder' }[call.text('kind')] ?? call.text('kind')), ...call.fact('Place', call.text('location'), { mono: true }), ...call.fact('Format', call.text('format'))] }) },
}

// ---- Builders that word their changes themselves ----

const BUILDERS: Record<string, Description> = {
  set_workflow_trigger: fixed('workflow', 'Set what starts the workflow'),
  set_workflow_condition: fixed('workflow', 'Set a condition of the workflow'),
  add_workflow_tool: fixed('workflow', 'Add a tool step'),
  set_workflow_step: fixed('workflow', 'Set a step after the tools'),
  set_workflow_limits: fixed('workflow', 'Set the limits of the workflow'),
  set_workflow_results: fixed('workflow', 'Set where the results go'),
  set_workflow_name: fixed('workflow', 'Name the workflow'),
  remove_workflow_part: fixed('workflow', 'Remove a part of the workflow'),
  wire_workflow_ports: fixed('workflow', 'Connect two steps'),
  bind_workflow_secret: fixed('workflow', 'Choose a secret for a step'),
  undo_workflow_change: fixed('workflow', 'Take back the last change'),
  set_workflow_launch_values: fixed('workflow', 'Fill the launch form'),
  set_applet_data: fixed('applet', 'Set what the applet shows'),
  set_applet_files: fixed('applet', 'Write files of the applet'),
  set_applet_look: fixed('applet', 'Set how the applet looks'),
  set_applet_access: fixed('applet', 'Set who may open the applet'),
  set_applet_name: fixed('applet', 'Name the applet'),
  undo_applet_change: fixed('applet', 'Take back the last change'),
  create_notebook: { about: (call) => ['notebook', 'Create notebook', call.text('name')] },
}

/** The Desk names each change itself, such as "Add a Number to the Desk". */
export const DESK_TOOLS = new Set(['propose_desk_element', 'propose_desk_change', 'propose_desk_removal', 'manage_desk_layout', 'undo_desk_change'])

export const FORM_TOOLS: Record<string, Description> = { ...RUN_FORM, ...PROFILE_FORM, ...EDITOR, ...NOTEBOOK, ...QUERY, ...BUILDERS }

/** The fields of an unknown call as they are: the field name, and its value as one short line. */
export function plainFields(call: Call, most: number): ApprovalFact[] {
  const words = (value: unknown): string => {
    if (typeof value === 'boolean') return value ? 'Yes' : 'No'
    if (value === null || value === '') return 'Nothing'
    if (Array.isArray(value)) return value.length && value.every((entry) => typeof entry === 'string' || typeof entry === 'number') ? cleanValue(value.join(', ')) : count(value.length, 'entry', 'entries')
    if (isFields(value)) return count(Object.keys(value).length, 'field')
    return cleanValue(String(value))
  }
  const entries = Object.entries(call.input)
  const facts = entries.slice(0, most).map(([name, value]) => ({ label: cleanValue(name, 40), value: words(value), field: true }))
  return entries.length > most ? [...facts, { label: 'More', value: `${count(entries.length - most, 'field')} under Details` }] : facts
}
