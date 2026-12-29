// Draft state and the derived TES task of the one run page: run details, the
// executor (script runtime or custom image), the script, the container
// filesystem, resources and placement. The view keeps the sections and the
// submission.
import {
  computed,
  inject,
  nextTick,
  onMounted,
  onScopeDispose,
  provide,
  ref,
  watch,
  type ComputedRef,
  type InjectionKey,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  TES_EXECUTOR_TAG,
  TES_GROUP_TAG,
  captureContainerPath,
  captureOutput,
  expandDataRefEntry,
  parseS3Url,
  answerEntries,
  nativeInput,
  pickedEntries,
  badReference,
  atOrBelow,
  resultsKey,
  tesPlacementTags,
  validContainerDir,
  validContainerFilePath,
  type TesDataRefEntry,
  type TesExecutor,
  type TesInput,
  type TesOutput,
  type TesResources,
  type TesTask,
} from '@/lib/tes'
import { buildRunTask, runExecutor, runResources } from '@/lib/runTask'
import {
  RUNTIMES,
  SCRIPT_LANGUAGES,
  detectQuickRun,
  languageById,
  runtimeById,
  type Runtime,
  type ScriptLanguage,
} from '@/lib/quickRuntimes'
import {
  checkPaths,
  isUnassigned,
  type RunPathCheck,
  type RunPathTargets,
} from '@/lib/runPaths'
import {
  checkDependency,
  denoImportMap,
  dependenciesFromDenoConfig,
  dependencyError as dependencyRefusal,
  extractInlineDependencies,
  hasInlineBlock,
  hasInlinePackages,
  inlineDependencies,
  type DependencyVerificationResult,
} from '@/lib/quickDependencies'
import { bucketNameProblem, objectKeyProblem } from '@/lib/bucketName'
import { nodesByBucket } from '@/composables/useBucketCount'
import { isHiddenBucket, pickDefaultBucket } from '@/lib/workspaces'
import { quoteCommand, tokenizeCommand } from '@/lib/shellwords'
import { errorMessage, gbToGib, gibToGb } from '@/lib/utils'
import { askableInputs, isSecretName, type SavedRun } from '@/lib/savedRuns'
import { useSavedRuns } from '@/composables/useSavedRuns'
import { readDefaults, rememberDefaults } from '@/composables/useInputDefaults'
import { activeGroupId } from '@/composables/useGroupSelection'
import { targetProblems as collectTargetProblems } from '@/lib/runTarget'
import type { useAruna } from '@/composables/useAruna'
import type { useComputeDataView } from '@/composables/useComputeDataView'
import type { useDatabases } from '@/composables/useDatabases'
import type { useRealmNodes } from '@/composables/useRealmNodes'
import type { useRunTarget } from '@/composables/useRunTarget'
import { s3ErrorMessage, type useS3 } from '@/composables/useS3'
import type { useTes } from '@/composables/useTes'

export interface CustomRunDeps {
  runTarget: ReturnType<typeof useRunTarget>
  s3: ReturnType<typeof useS3>
  myGroups: ReturnType<typeof useAruna>['myGroups']
  currentUser: ReturnType<typeof useAruna>['currentUser']
  searchBuckets: ReturnType<typeof useAruna>['searchBuckets']
  nodes: ReturnType<typeof useRealmNodes>['nodes']
  isTarget: ReturnType<typeof useRealmNodes>['isTarget']
  isLocalNode: ReturnType<typeof useRealmNodes>['isLocalNode']
  getTask: ReturnType<typeof useTes>['getTask']
  dataView: ReturnType<typeof useComputeDataView>
  realmName: ComputedRef<string>
  /** The realm's databases; results never default to one. */
  databases?: Pick<ReturnType<typeof useDatabases>, 'rows' | 'state' | 'ensure'>
  /** Lists a database of another node, so the Bakta template can pin its files. */
  listBucketObjects?: ReturnType<typeof useAruna>['listBucketObjects']
  realmId?: ComputedRef<string | undefined>
}

export const U32_MAX = 4_294_967_295
export const MIN_RESOURCE_GB = 0.000000001
// TES converts decimal GB to bytes and accepts 1..=i64::MAX; this is the
// largest f64 GB value whose conversion does not round up past that limit.
export const MAX_RESOURCE_GB = 9_223_372_036.854_774

// The realm advertises limits, not defaults, so a fresh run starts here. RAM and disk are in GiB.
export const DEFAULT_RESOURCES = { cpuCores: '1', ramGb: '2', diskGb: '10' }

// A remembered entry is read back from browser storage, so its shape is checked first.
function isDataRefEntry(value: unknown): value is TesDataRefEntry {
  const entry = value as Record<string, unknown> | null
  if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string') return false
  if (entry.kind === 'file') return typeof entry.url === 'string' && typeof entry.path === 'string'
  return entry.kind === 'folder' && typeof entry.bucket === 'string' && typeof entry.prefix === 'string'
    && typeof entry.basePath === 'string' && Array.isArray(entry.files)
}

export const NODE_LABEL_KEY = 'aruna-engine.org/node'
// The Bakta template reads the database folder at /work/in/db; the genome path is edited to match.
const BAKTA_IMAGE = 'harbor.computational.bio.uni-giessen.de/aruna/bakta-rs@sha256:2bf286e66203f8cd5dac0e5b08a7f75156f986330d437d6eef937a3b900f32cc'
const BAKTA_COMMAND = '/bakta --db /work/in/db/ --output /work/out/ --force --prefix genome --threads 4 --skip-plot /work/in/genome.fna.gz'
const BAKTA_DB_PATH = '/work/in/db/'
const BAKTA_DB_FOLDER = 'db/'
const SYSTEM_LABEL_PREFIX = 'aruna-engine.org/'
export const MAX_LABEL_CONSTRAINTS = 8

// The Tree|Table choice persists per browser.
export const DATA_VIEWS = [
  { value: 'tree', label: 'Tree' },
  { value: 'table', label: 'Table' },
]

export type ExecutorMode = 'runtime' | 'custom'

export interface OutputRow {
  path: string
  bucket: string
  key: string
  /** Set once the key is edited by hand; it stops tracking the path. */
  keyTouched?: boolean
}

/** One thing the run still needs, with the field the footer jumps to. */
export interface RunProblem {
  section: string
  field: string
  text: string
}

// A container path ending in '/' is a folder capture, mapped to a wildcard
// output: only the files written directly in that folder are uploaded.
export function isDirCapture(path: string): boolean {
  return path.trim().endsWith('/')
}
export function normalizedOutputKey(key: string): string {
  return key.trim().replace(/^\/+/, '')
}
export function outputDestination(row: { bucket: string; key: string }): string {
  return `s3://${row.bucket.trim() || '<bucket>'}/${normalizedOutputKey(row.key) || '<key>'}`
}
/** The bucket folder a capture's files land in, as `bucket/folder/`. */
export function outputFolder(row: OutputRow): string {
  const key = normalizedOutputKey(row.key)
  const folder = isDirCapture(row.path) ? key : key.slice(0, key.lastIndexOf('/') + 1)
  return `${row.bucket.trim() || '<bucket>'}/${folder}`
}
/** The run name as a key segment; an unnamed run is "run". */
export function runSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'run'
}
// type="number" inputs emit numbers; normalize before any string handling.
function text(value: string | number): string {
  return String(value).trim()
}

// A typed GiB amount as the decimal GB the TES resources take; an unreadable one stays as typed.
function inGb(value: string | number): string | number {
  const gib = Number(text(value))
  return text(value) && Number.isFinite(gib) ? gibToGb(gib) : value
}
function baseNameOf(path: string): string {
  return normalizedOutputKey(path).split('/').filter(Boolean).pop() ?? ''
}
function createStore(deps: CustomRunDeps) {
  const { runTarget, s3, myGroups, currentUser, getTask, dataView, realmName } = deps
  // A realm run never executes on a device; this computer has its own local run.
  const nodes = computed(() => deps.nodes.value.filter((node) => node.kind !== 'user'))
  const savedRuns = useSavedRuns()
  const router = useRouter()
  const route = useRoute()

  // ── Run ────────────────────────────────────────────────────────────────────
  const name = ref('')
  const description = ref('')
  const groupId = ref('')
  const groupOptions = computed(() => myGroups.value.map((g) => ({ value: g.id, label: g.name })))
  // A fresh id per draft keys the idempotency tag.
  const runId = ref(crypto.randomUUID())

  // ── Assistant marks ────────────────────────────────────────────────────────
  // Fields the assistant filled; the mark clears the moment the user edits one.
  const aiMarks = ref<Set<string>>(new Set())
  function markAi(field: string) {
    aiMarks.value = new Set(aiMarks.value).add(field)
  }
  function clearAi(field: string) {
    if (!aiMarks.value.has(field)) return
    const next = new Set(aiMarks.value)
    next.delete(field)
    aiMarks.value = next
  }
  function hasAi(field: string): boolean {
    return aiMarks.value.has(field)
  }
  // Container paths the assistant added; the tree marks those rows.
  const aiPaths = ref<Set<string>>(new Set())
  function markAiPath(path: string) {
    aiPaths.value = new Set(aiPaths.value).add(path)
  }
  function clearAiPath(path: string) {
    if (!aiPaths.value.has(path)) return
    const next = new Set(aiPaths.value)
    next.delete(path)
    aiPaths.value = next
  }

  // ── Executor ───────────────────────────────────────────────────────────────
  const executorMode = ref<ExecutorMode>('custom')
  const runtimeId = ref<Runtime['id']>('python-uv')
  const runtime = computed(() => runtimeById(runtimeId.value))
  const image = ref('')
  const commandLine = ref('')
  const envRows = ref<{ key: string; value: string }[]>([])
  // Fields the user changed by hand; a runtime never overwrites them again.
  const touched = ref(new Set<string>())
  function markTouched(field: string) {
    touched.value = new Set(touched.value).add(field)
  }

  // ── Working directory ──────────────────────────────────────────────────────
  // One directory anchors the whole run: executor workdir, script path, default
  // input mount and default output capture. `workdir` is the raw input text;
  // `activeWorkdir` the last valid normalized value everything derives from.
  const workdir = ref('/work')
  const activeWorkdir = ref('/work')
  const workdirNotice = ref<string | null>(null)
  const workdirValid = computed(() => {
    const value = workdir.value.trim()
    return value !== '/' && validContainerDir(value)
  })
  function normWorkdir(value: string): string {
    return value.trim().replace(/\/+$/, '')
  }
  // Editing the workdir moves existing container paths with it.
  function rewriteWorkdirPaths(previous: string, next: string) {
    const prefix = `${previous}/`
    let kept = 0
    const map = (path: string): string | null =>
      path === previous || path.startsWith(prefix) ? `${next}${path.slice(previous.length)}` : null
    for (const entry of inputs.value) {
      const mapped = map(entry.kind === 'folder' ? entry.basePath : entry.path)
      if (mapped === null) kept++
      else if (entry.kind === 'folder') entry.basePath = mapped
      else entry.path = mapped
    }
    for (const row of outputRows.value) {
      const mapped = map(row.path)
      if (mapped === null) kept++
      else setOutputPath(row, mapped)
    }
    const mappedScript = map(scriptPath.value)
    if (mappedScript !== null) scriptPath.value = mappedScript
    workdirNotice.value = kept
      ? `${kept} path${kept === 1 ? ' was' : 's were'} not under ${previous} and stayed unchanged.`
      : null
  }
  function setWorkdir(value: string) {
    workdir.value = value
    markTouched('workdir')
    const trimmed = value.trim()
    if (trimmed === '/' || !validContainerDir(trimmed)) return
    const next = normWorkdir(trimmed)
    const previous = activeWorkdir.value
    if (next === previous) return
    activeWorkdir.value = next
    rewriteWorkdirPaths(previous, next)
  }

  // ── Script ─────────────────────────────────────────────────────────────────
  // A runtime always carries a script; a custom image may add one.
  const customScript = ref(false)
  const hasScript = computed(() => executorMode.value === 'runtime' || customScript.value)
  const languageId = ref<ScriptLanguage['id']>('python')
  const language = computed(() =>
    executorMode.value === 'runtime' ? languageById(runtime.value.language) : languageById(languageId.value),
  )
  const script = ref(RUNTIMES[0].template)
  const scriptPath = ref('/work/script.py')
/** `ref` keeps the exact versioned reference a stored run named, so a rerun reads the same bytes. */
  // `nodeId` is the node a pick was listed on, null for the connected one; a restored script has none.
  const selectedScript = ref<{ bucket: string; key: string; content: string; ref?: string; nodeId?: string | null } | null>(null)
  const editorTab = ref('script')
  const dependencies = ref<string[]>([])
  const dependencyDraft = ref('')
  const stagingBucket = ref('')

  const defaultScriptPath = computed(() => `${activeWorkdir.value}/${language.value.file}`)
  watch(defaultScriptPath, (next) => {
    if (executorMode.value === 'runtime' || !touched.value.has('scriptPath')) scriptPath.value = next
  })
  function setScriptPath(value: string) {
    scriptPath.value = value
    markTouched('scriptPath')
  }

  // A folder per run, so two runs of one name never save their scripts over each other.
  const defaultScriptKey = computed(() => `.aruna/scripts/${runId.value}/${language.value.file}`)
  const scriptKey = ref(defaultScriptKey.value)
  const scriptKeyTouched = ref(false)
  function setScriptKey(value: string) {
    scriptKey.value = value
    scriptKeyTouched.value = true
  }
  watch(defaultScriptKey, (next) => {
    if (!scriptKeyTouched.value) scriptKey.value = next
  })

  // Swap the template only while the script is still the previous default.
  watch(runtimeId, (next, prev) => {
    const previous = RUNTIMES.find((r) => r.id === prev)
    if (previous && script.value === previous.template) script.value = runtimeById(next).template
    dependencies.value = []
    dependencyDraft.value = ''
    dependencyVerification.value = {}
    if (!runtimeById(next).dependencies) editorTab.value = 'script'
  })

  const normalizedScriptKey = computed(() => scriptKey.value.trim())
  const scriptKeyProblem = computed(() => objectKeyProblem(normalizedScriptKey.value))
  const scriptKeyValid = computed(() => !scriptKeyProblem.value)
  const stagingScriptUrl = computed(() => `s3://${stagingBucket.value.trim()}/${normalizedScriptKey.value}`)
  const dependencyConfigPath = computed(() => `${activeWorkdir.value}/deno.json`)
  // The generated deno.json sits next to the script object.
  const dependencyConfigKey = computed(() => {
    const key = normalizedScriptKey.value
    return `${key.slice(0, key.lastIndexOf('/') + 1)}deno.json`
  })
  const dependencyConfigUrl = computed(() =>
    restoredConfig.value && !newDependencyConfig.value ? restoredConfig.value.url : `s3://${stagingBucket.value.trim()}/${dependencyConfigKey.value}`,
  )
  const dependencyConfig = computed(() =>
    executorMode.value !== 'runtime' || runtimeId.value !== 'deno' || !dependencies.value.length
      ? null
      : denoImportMap(dependencies.value),
  )
  /** The exact deno.json a stored run named; it is read again while the dependencies stay the same. */
  const restoredConfig = ref<{ url: string; content: string | null } | null>(null)
  const newDependencyConfig = computed(() => (dependencyConfig.value === restoredConfig.value?.content ? null : dependencyConfig.value))
  const stagedScript = computed(() =>
    executorMode.value !== 'runtime' || runtimeId.value !== 'python-uv' || !dependencies.value.length
      ? script.value
      : inlineDependencies(script.value, dependencies.value),
  )
  const reuseSelectedScript = computed(() => {
    const selected = selectedScript.value
    return selected !== null && stagedScript.value === selected.content
  })
  const scriptUrl = computed(() => {
    const selected = selectedScript.value
    return reuseSelectedScript.value && selected
      ? selected.ref ?? `s3://${selected.bucket}/${selected.key}`
      : stagingScriptUrl.value
  })
  const needsStagingLocation = computed(
    () => hasScript.value && (!reuseSelectedScript.value || newDependencyConfig.value !== null),
  )
  const stagedFileUrl = computed(() =>
    reuseSelectedScript.value && dependencyConfig.value ? dependencyConfigUrl.value : stagingScriptUrl.value,
  )

  // ── Runtime prefill ────────────────────────────────────────────────────────
  const defaultCommandLine = computed(() => {
    const argv = [...runtime.value.command]
    if (dependencyConfig.value) argv.push(`--config=${dependencyConfigPath.value}`)
    argv.push(scriptPath.value)
    return quoteCommand(argv)
  })
  function runtimeEnv(): { key: string; value: string }[] {
    return Object.entries(runtime.value.env ?? {}).map(([key, value]) => ({
      key,
      value: `${activeWorkdir.value}/${value}`,
    }))
  }
  /** Fills the executor fields from the runtime; `force` overwrites edits too. */
  function applyRuntimeDefaults(force = false) {
    if (force) touched.value = new Set()
    if (force || !touched.value.has('image')) image.value = runtime.value.image
    if (force || !touched.value.has('command')) commandLine.value = defaultCommandLine.value
    if (force || !touched.value.has('workdir')) {
      workdir.value = activeWorkdir.value
    }
    if (force || !touched.value.has('env')) envRows.value = runtimeEnv()
  }
  watch([defaultCommandLine, runtimeId], () => {
    if (executorMode.value === 'runtime' && !touched.value.has('command')) {
      commandLine.value = defaultCommandLine.value
    }
  })
  const runtimeEdited = computed(
    () => executorMode.value === 'runtime' && touched.value.size > 0,
  )
  function chooseRuntime(id: Runtime['id']) {
    runtimeId.value = id
    executorMode.value = 'runtime'
    customScript.value = false
    applyRuntimeDefaults(true)
  }
  function useCustomImage() {
    executorMode.value = 'custom'
    if (!touched.value.size) {
      image.value = ''
      commandLine.value = ''
      envRows.value = []
    }
  }
  function addCustomScript() {
    customScript.value = true
  }
  /** Removes the script; a runtime run becomes a custom image without one. */
  function removeScript() {
    if (executorMode.value === 'runtime') {
      executorMode.value = 'custom'
      markTouched('image')
      markTouched('command')
    }
    customScript.value = false
  }
  /**
   * Undoes "Use as script": a stored script object goes back to being a plain
   * input at the same path, and the script section closes.
   */
  function unmarkScript() {
    const stored = selectedScript.value
    const path = scriptPath.value
    removeScript()
    if (!stored) return
    addInputEntry({
      kind: 'file',
      url: stored.ref ?? `s3://${stored.bucket}/${stored.key}`,
      path,
      name: baseNameOf(path) || 'script',
      ...(stored.nodeId ? { nodeId: stored.nodeId } : {}),
    })
    selectedScript.value = null
  }

  // ── Container filesystem ───────────────────────────────────────────────────
  const inputs = ref<TesDataRefEntry[]>([])
  const outputRows = ref<OutputRow[]>([])
  const inputDialogOpen = ref(false)
  const inputMountDefault = ref('/work/in/')

  /** The folder of this run's results: its name to read and its id, so no two runs share one. */
  const runFolder = computed(() => `${runSlug(name.value)}~${runId.value.slice(0, 8)}`)
  const runKey = computed(() => `quickruns/${runFolder.value}`)
  function outputTail(containerPath: string): string {
    const relative = containerPath.startsWith(`${activeWorkdir.value}/`)
      ? containerPath.slice(activeWorkdir.value.length + 1)
      : normalizedOutputKey(containerPath)
    return relative.replace(/^out\//, '') || baseNameOf(containerPath)
  }
  function defaultOutputKey(containerPath: string): string {
    const key = `${runKey.value}/${outputTail(containerPath)}`
    return isDirCapture(containerPath) && !key.endsWith('/') ? `${key}/` : key
  }
  function lastBucket(): string {
    return outputRows.value.at(-1)?.bucket || stagingBucket.value.trim()
  }
  function addCapture(containerPath: string) {
    outputRows.value.push({
      path: containerPath,
      bucket: lastBucket(),
      key: defaultOutputKey(containerPath),
      keyTouched: false,
    })
  }
  // A destination nobody edited follows the run name.
  watch(runKey, () => {
    for (const row of outputRows.value) if (!row.keyTouched) row.key = defaultOutputKey(row.path)
  })
  function addOutputRow() {
    addCapture(`${activeWorkdir.value}/out/result.txt`)
  }
  function removeOutputRow(index: number) {
    outputRows.value.splice(index, 1)
  }
  // The destination key tracks the captured path until the key is edited.
  function setOutputPath(row: OutputRow, value: string) {
    row.path = value
    if (row.keyTouched) return
    row.key = defaultOutputKey(value)
  }
  function setOutputKey(row: OutputRow, value: string) {
    row.key = value
    row.keyTouched = true
  }
  // Folder captures write to a key prefix; append the missing slash on blur.
  function onOutputKeyBlur(row: OutputRow) {
    const key = row.key.trim()
    if (isDirCapture(row.path) && key && !key.endsWith('/')) row.key = `${key}/`
  }
  function setOutputDestination(index: number, bucket: string, key: string) {
    const row = outputRows.value[index]
    if (!row) return
    clearAiPath(row.path)
    row.bucket = bucket
    setOutputKey(row, key)
    onOutputKeyBlur(row)
  }

  /** Sends every capture below a bucket folder, such as the realm side of a linked folder. */
  function sendOutputsTo(bucket: string, prefix: string) {
    outputRows.value.forEach((row, index) =>
      setOutputDestination(index, bucket, resultsKey(prefix, runFolder.value, outputTail(row.path))),
    )
  }

  const treeOutputs = computed(() =>
    outputRows.value.map((row) => ({
      containerPath: row.path,
      destination: outputDestination(row),
      bucket: row.bucket,
      key: row.key,
    })),
  )
  function addInputEntry(entry: TesDataRefEntry) {
    inputs.value = [...inputs.value, entry]
  }
  function removeInputEntry(index: number) {
    inputs.value = inputs.value.filter((_, i) => i !== index)
  }
  function onTreeInputPath(index: number, path: string) {
    const previous = inputs.value[index]
    if (previous) clearAiPath(previous.kind === 'folder' ? previous.basePath : previous.path)
    inputs.value = inputs.value.map((entry, i) =>
      i === index ? (entry.kind === 'folder' ? { ...entry, basePath: path } : { ...entry, path }) : entry,
    )
  }
  function onTreeOutputPath(index: number, path: string) {
    const row = outputRows.value[index]
    if (!row) return
    clearAiPath(row.path)
    setOutputPath(row, path)
  }
  function onTreeAddOutput(containerDir: string) {
    addCapture(containerDir)
  }
  function onTreeAddFile(containerDir: string, fileName: string) {
    const dir = containerDir.endsWith('/') ? containerDir : `${containerDir}/`
    addCapture(`${dir}${fileName.replace(/^\/+/, '')}`)
  }
  function onTreeAddInput(containerDir: string) {
    inputMountDefault.value = containerDir
    inputDialogOpen.value = true
  }
  function openInputDialog(containerDir?: string) {
    inputMountDefault.value = containerDir ?? `${activeWorkdir.value}/in/`
    inputDialogOpen.value = true
  }
  /**
   * Turns a staged file into the run's script: it keeps its container path and
   * stops being a plain input. The only way back for an object added as an
   * input by mistake.
   */
  function useInputAsScript(index: number) {
    const entry = inputs.value[index]
    if (!entry || entry.kind !== 'file') return
    // A file of another node can name its node and version in its address.
    const native = nativeInput({ url: entry.url, path: entry.path })
    const parsed = parseS3Url(native.url ?? '')
    if (!parsed) return
    const nodeId = native.source_node_id ?? entry.nodeId
    // A pick that would replace edited content asks in the picker dialog first.
    if (editorHasCustomContent.value) loadScriptOpen.value = true
    onScriptPick({ bucket: parsed.bucket, key: parsed.key, name: entry.name, nodeId: nodeId && !deps.isLocalNode(nodeId) ? nodeId : null, versionId: native.version_id, input: entry })
  }

  // ── Resources ──────────────────────────────────────────────────────────────
  const cpuCores = ref<string | number>(DEFAULT_RESOURCES.cpuCores)
  const ramGb = ref<string | number>(DEFAULT_RESOURCES.ramGb)
  const diskGb = ref<string | number>(DEFAULT_RESOURCES.diskGb)
  const resourcesEdited = computed(
    () =>
      text(cpuCores.value) !== DEFAULT_RESOURCES.cpuCores ||
      text(ramGb.value) !== DEFAULT_RESOURCES.ramGb ||
      text(diskGb.value) !== DEFAULT_RESOURCES.diskGb,
  )
  function resetResources() {
    cpuCores.value = DEFAULT_RESOURCES.cpuCores
    ramGb.value = DEFAULT_RESOURCES.ramGb
    diskGb.value = DEFAULT_RESOURCES.diskGb
  }

  // ── Placement ──────────────────────────────────────────────────────────────
  const pinnedNode = ref('')
  const executorConstraint = ref('')
  let nextRowId = 0
  const constraintRows = ref<{ id: number; key: string; value: string }[]>([])
  const executorKindOptions = computed(() =>
    [...new Set(nodes.value.flatMap((node) => node.executorKinds))]
      .sort((a, b) => a.localeCompare(b))
      .map((kind) => ({ value: kind, label: kind })),
  )
  const placementLabels = computed<Record<string, string>>(() => {
    const labels: Record<string, string> = {}
    if (pinnedNode.value.trim()) labels[NODE_LABEL_KEY] = pinnedNode.value.trim()
    for (const row of constraintRows.value) {
      const key = row.key.trim()
      if (key) labels[key] = row.value.trim()
    }
    return labels
  })
  function addConstraint(key = '', value = '') {
    if (constraintRows.value.length >= MAX_LABEL_CONSTRAINTS) return
    constraintRows.value.push({ id: nextRowId++, key, value })
  }
  function removeConstraint(index: number) {
    constraintRows.value.splice(index, 1)
  }
  function setConstraints(labels: Record<string, string>) {
    pinnedNode.value = labels[NODE_LABEL_KEY] ?? ''
    constraintRows.value = Object.entries(labels)
      .filter(([key]) => key !== NODE_LABEL_KEY)
      .map(([key, value]) => ({ id: nextRowId++, key, value }))
  }

  /** Label keys and values the realm's nodes advertise, for the constraint selects. */
  const advertisedLabels = computed(() => {
    const byKey = new Map<string, Set<string>>()
    for (const node of nodes.value) {
      for (const [key, value] of Object.entries(node.info?.labels ?? {})) {
        if (key.startsWith(SYSTEM_LABEL_PREFIX)) continue
        const values = byKey.get(key)
        if (values) values.add(value)
        else byKey.set(key, new Set([value]))
      }
    }
    return [...byKey.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, values]) => ({ key, values: [...values].sort((a, b) => a.localeCompare(b)) }))
  })

  /** The nodes a run could land on, and why the others are out. */
  const nodeMatches = computed(() => {
    const pin = pinnedNode.value.trim()
    const kind = executorConstraint.value.trim()
    const constraints = constraintRows.value
      .map((row) => ({ key: row.key.trim(), value: row.value.trim() }))
      .filter((row) => row.key)
    const reasons = { noExecutor: 0, notPinned: 0, kind: 0, labels: {} as Record<string, number> }
    const matches = nodes.value.filter((node) => {
      if (!node.executorKinds.length) {
        reasons.noExecutor++
        return false
      }
      if (pin && node.nodeId !== pin) {
        reasons.notPinned++
        return false
      }
      if (kind && !node.executorKinds.includes(kind)) {
        reasons.kind++
        return false
      }
      const labels = node.info?.labels ?? {}
      const failed = constraints.find((row) => labels[row.key] !== row.value)
      if (failed) {
        const name = `${failed.key}=${failed.value}`
        reasons.labels[name] = (reasons.labels[name] ?? 0) + 1
        return false
      }
      return true
    })
    return { matches, reasons, total: nodes.value.length }
  })
  /** Short "Left out" lines under the matching-nodes list. */
  const leftOutReasons = computed(() => {
    const { reasons } = nodeMatches.value
    const lines: string[] = []
    if (reasons.noExecutor) lines.push(`${reasons.noExecutor} nodes have no executor`)
    if (reasons.notPinned) lines.push(`${reasons.notPinned} nodes are not the pinned node`)
    if (reasons.kind) lines.push(`${reasons.kind} nodes have no ${executorConstraint.value.trim()} executor`)
    for (const [label, count] of Object.entries(reasons.labels)) {
      lines.push(`${count} nodes do not advertise ${label}`)
    }
    return lines
  })
  const matchCount = computed(() => (runTarget.local.value ? 1 : nodeMatches.value.matches.length))
  const placementSummary = computed(() => {
    if (runTarget.local.value) return 'this computer'
    const { matches } = nodeMatches.value
    if (matches.length === 1) return matches[0].label
    return `one of ${matches.length} nodes`
  })

  // ── Buckets ────────────────────────────────────────────────────────────────
  // The run group's buckets of the first search page and the ones chosen from the search, each on
  // the node that holds it; null is the connected node.
  const bucketNodes = ref(new Map<string, string | null>())
  // The chosen ones alone: the list can be read again at any time, which must not move a bucket to another node.
  const chosenNodes = new Map<string, string | null>()
  // Those chosen for the results alone, as the script can use a bucket of the same name elsewhere.
  const resultsNodes = new Map<string, string | null>()
  const buckets = computed(() => [...bucketNodes.value.keys()])
  const bucketsLoading = ref(false)
  /** The first page is the whole list: the pickers then offer it, otherwise they search the nodes. */
  const bucketsLoaded = ref(false)
  const bucketOptions = computed(() => buckets.value.map((b) => ({ value: b, label: b })))
  /** The node holding the staging bucket; null is the connected node. */
  const stagingNode = computed(() => bucketNodes.value.get(stagingBucket.value.trim()) ?? null)
  let bucketRun = 0
  async function loadBuckets() {
    const group = groupId.value
    if (!currentUser.value || !group) return
    const run = ++bucketRun
    const current = () => run === bucketRun && group === groupId.value
    bucketsLoading.value = true
    try {
      const page = await deps.searchBuckets('', { limit: 100, groupId: group })
      if (!current()) return
      const hits = page.hits.filter((hit) => hit.group_id === group && !isHiddenBucket(hit.bucket) && deps.isTarget(hit.node_id))
      bucketNodes.value = new Map([...nodesByBucket(hits, deps.isTarget, deps.isLocalNode), ...chosenNodes])
      // A name on two nodes needs the choice of its node, so only then is the list searched too.
      const repeated = new Set(hits.map((hit) => hit.bucket)).size < new Set(hits.map((hit) => hit.set_id ?? `${hit.node_id}/${hit.bucket}`)).size
      // A partial list never rejects a typed name.
      bucketsLoaded.value = !page.next_cursor && !page.nodes_failed && !repeated
      sharedBuckets.value = new Set(hits.filter((hit) => hit.set_id).map((hit) => hit.bucket))
      pickResultsBucket()
    } catch {
      if (!current()) return
      bucketNodes.value = new Map(chosenNodes)
      bucketsLoaded.value = false
    } finally {
      if (run === bucketRun) bucketsLoading.value = false
    }
  }
  /** Keeps the node of a bucket chosen from the search. */
  function rememberBucket(choice: { bucket: string; nodeId: string; groupId: string }) {
    if (choice.groupId !== groupId.value) return
    chosenNodes.set(choice.bucket, deps.isLocalNode(choice.nodeId) ? null : choice.nodeId)
    bucketNodes.value = new Map([...bucketNodes.value, ...chosenNodes])
  }
  function rememberResults(choice: { bucket: string; nodeId: string; groupId: string }) {
    if (choice.groupId === groupId.value) resultsNodes.set(choice.bucket, deps.isLocalNode(choice.nodeId) ? null : choice.nodeId)
  }
  // Such a choice ends with the last output that uses its bucket.
  watch(() => outputRows.value.map((row) => row.bucket.trim()), (used) => {
    for (const name of resultsNodes.keys()) if (!used.includes(name)) resultsNodes.delete(name)
  })
  /** The node chosen for a results bucket: null is the connected node, undefined when none was chosen. */
  const resultsNode = (bucket: string) => (resultsNodes.has(bucket) ? resultsNodes : chosenNodes).get(bucket)
  // A switch to another group keeps no bucket of the group before it: the results bucket is
  // picked again, and each capture into an old bucket moves to it, or has no bucket when none fits.
  watch(groupId, async (group, before) => {
    const previous = new Set([...buckets.value, ...resultsNodes.keys()])
    chosenNodes.clear()
    resultsNodes.clear()
    await loadBuckets()
    if (!before || group !== groupId.value) return
    const stale = (bucket: string) => Boolean(bucket) && !buckets.value.includes(bucket) && (bucketsLoaded.value || previous.has(bucket))
    if (stale(stagingBucket.value.trim())) {
      stagingBucket.value = ''
      pickResultsBucket()
    }
    for (const row of outputRows.value) if (stale(row.bucket.trim())) row.bucket = stagingBucket.value.trim()
  })
  // Results never default to a distributed bucket or a database, which hold shared reference data.
  const sharedBuckets = ref(new Set<string>())
  function pickResultsBucket() {
    const databases = deps.databases
    if (stagingBucket.value) return
    if (databases && databases.state.value !== 'ready' && databases.state.value !== 'failed') return
    const shared = new Set([...sharedBuckets.value, ...(databases?.rows.value.map((row) => row.bucket) ?? [])])
    stagingBucket.value = pickDefaultBucket(buckets.value.filter((name) => !shared.has(name)))
  }
  deps.databases?.ensure()
  watch(() => deps.databases?.state.value, pickResultsBucket)
  // Creating the first bucket from the run page; the script always stages on
  // the connected node, so the session check needs no node id.
  const creatingBucket = ref(false)
  const createBucketError = ref<string | null>(null)
  async function createBucket(wanted: string) {
    const bucket = wanted.trim()
    if (!bucket || creatingBucket.value) return
    createBucketError.value = null
    const problem = bucketNameProblem(bucket)
    if (problem) {
      createBucketError.value = problem
      return
    }
    creatingBucket.value = true
    try {
      // The session of the run's group opens only now, when a bucket is created.
      if (groupId.value) await s3.ensureSession(groupId.value)
      if (!s3.canWrite(bucket)) {
        createBucketError.value = 'This session does not allow creating that bucket.'
        return
      }
      await s3.createBucket(bucket)
      await loadBuckets()
      stagingBucket.value = bucket
    } catch (err) {
      createBucketError.value = s3ErrorMessage(err, bucket)
    } finally {
      creatingBucket.value = false
    }
  }

  // Runs only write into existing buckets; once the listing is known, a typed
  // name must match it.
  function knownBucket(bucket: string): boolean {
    if (!bucket) return false
    return !bucketsLoaded.value || buckets.value.includes(bucket)
  }
  const stagingBucketValid = computed(() => knownBucket(stagingBucket.value.trim()))

  // ── Dependencies ───────────────────────────────────────────────────────────
  const dependencyError = computed(() =>
    dependencyRefusal(runtimeId.value, dependencyDraft.value, dependencies.value),
  )
  const dependencyVerification = ref<Record<string, DependencyVerificationResult>>({})
  async function verifyDependency(dependency: string): Promise<void> {
    const checked = runtimeId.value
    dependencyVerification.value = {
      ...dependencyVerification.value,
      [dependency]: { state: 'checking', detail: 'Checking registry metadata…' },
    }
    const result = await checkDependency(checked, dependency)
    if (runtimeId.value !== checked || !dependencies.value.includes(dependency)) return
    dependencyVerification.value = { ...dependencyVerification.value, [dependency]: result }
  }
  function addDependency() {
    const dependency = dependencyDraft.value.trim()
    if (!dependency || dependencyError.value) return
    dependencies.value.push(dependency)
    dependencyDraft.value = ''
    void verifyDependency(dependency)
  }
  function removeDependency(index: number) {
    const [dependency] = dependencies.value.splice(index, 1)
    if (!dependency) return
    const next = { ...dependencyVerification.value }
    delete next[dependency]
    dependencyVerification.value = next
  }

  // ── Load existing script ───────────────────────────────────────────────────
  const loadScriptOpen = ref(false)
  const loadScriptBusy = ref(false)
  const loadScriptError = ref<string | null>(null)
  /** `input` is the staged file that becomes the script once its content is read. */
  type ScriptPick = { bucket: string; key: string; name: string; nodeId?: string | null; versionId?: string; input?: { path: string; url: string } }
  const pendingScriptPick = ref<ScriptPick | null>(null)
  const editorHasCustomContent = computed(
    () => script.value.trim().length > 0 && !RUNTIMES.some((rt) => script.value === rt.template),
  )
  function inferRuntimeId(fileName: string): Runtime['id'] | null {
    if (fileName.endsWith('.py')) return 'python-uv'
    if (fileName.endsWith('.ts') || fileName.endsWith('.js')) return 'deno'
    if (fileName.endsWith('.sh')) return 'bash'
    return null
  }
  function onScriptPick(entry: ScriptPick) {
    pendingScriptPick.value = entry
    loadScriptError.value = null
    if (!editorHasCustomContent.value) void applyScriptPick()
  }
  async function applyScriptPick() {
    const pick = pendingScriptPick.value
    if (!pick || loadScriptBusy.value) return
    loadScriptBusy.value = true
    loadScriptError.value = null
    try {
      // A staged file is read with a session of its own node; the picker has opened one for what it lists.
      const reference = pick.input && groupId.value ? await s3.referenceForNode(pick.nodeId ?? null, groupId.value) : undefined
      const content = await s3.getObjectText(pick.bucket, pick.key, pick.nodeId, pick.versionId, reference)
      if (pick.input) {
        customScript.value = true
        setScriptPath(pick.input.path)
        inputs.value = inputs.value.filter((entry) => entry !== pick.input)
      }
      const inferred = inferRuntimeId(pick.name)
      if (inferred && executorMode.value === 'runtime' && inferred !== runtimeId.value) {
        chooseRuntime(inferred)
        await nextTick()
      }
      script.value = content
      // Only a package list the portal would write the same way goes back into the field.
      const extracted = extractInlineDependencies(content)
      const own = extracted.dependencies.length > 0 && inlineDependencies(extracted.script, extracted.dependencies) === content
      const python = executorMode.value === 'runtime' && runtimeId.value === 'python-uv'
      // Another list stays in the script and counts instead of the packages chosen before.
      if (python && !own && hasInlineBlock(content)) dependencies.value = []
      if (python && own) {
        script.value = extracted.script
        dependencies.value = extracted.dependencies
        dependencyVerification.value = {}
        for (const dependency of extracted.dependencies) void verifyDependency(dependency)
      }
      selectedScript.value = { bucket: pick.bucket, key: pick.key, content, nodeId: pick.nodeId ?? null, ...(pick.versionId && pick.input ? { ref: pick.input.url } : {}) }
      pendingScriptPick.value = null
      loadScriptOpen.value = false
    } catch (err) {
      // The dialog is the one place that shows the reason.
      loadScriptOpen.value = true
      loadScriptError.value = errorMessage(err)
    } finally {
      loadScriptBusy.value = false
    }
  }
  watch(loadScriptOpen, (open) => {
    if (!open) return
    pendingScriptPick.value = null
    loadScriptError.value = null
    loadScriptBusy.value = false
  }, { flush: 'sync' })

  // ── Derived task ───────────────────────────────────────────────────────────
  const commandTokens = computed(() => tokenizeCommand(commandLine.value))
  const executors = computed<TesExecutor[]>(() => [
    runExecutor({
      image: image.value,
      command: commandTokens.value.error ? [] : commandTokens.value.argv,
      env: envRows.value,
      workdir: activeWorkdir.value,
    }),
  ])

  const scriptInput = computed<TesInput | null>(() =>
    hasScript.value
      ? {
          name: language.value.file,
          description: reuseSelectedScript.value
            ? 'Existing script selected for this run'
            : 'Run script uploaded by the portal',
          url: scriptUrl.value,
          path: scriptPath.value,
          type: 'FILE',
        }
      : null,
  )
  const dependencyInput = computed<TesInput | null>(() =>
    dependencyConfig.value
      ? {
          name: 'deno.json',
          description: 'Dependency map generated by the portal',
          url: dependencyConfigUrl.value,
          path: dependencyConfigPath.value,
          type: 'FILE',
        }
      : null,
  )
  const dataInputs = computed<TesInput[]>(() => inputs.value.flatMap(expandDataRefEntry))
  const outputs = computed<TesOutput[]>(() =>
    outputRows.value
      .filter((row) => row.bucket.trim() && normalizedOutputKey(row.key) && row.path.trim())
      .map((row) => captureOutput(row.path, row.bucket, normalizedOutputKey(row.key))),
  )
  const resources = computed<TesResources>(() =>
    runResources({ cpuCores: cpuCores.value, ramGb: inGb(ramGb.value), diskGb: inGb(diskGb.value) }),
  )

  const needsNetwork = computed(
    () => dependencies.value.length > 0 || (executorMode.value === 'runtime' && runtimeId.value === 'python-uv' && hasInlinePackages(script.value)),
  )
  const task = computed<TesTask>(() =>
    buildRunTask({
      name: name.value,
      description: description.value,
      groupId: groupId.value,
      idempotencyKey: runId.value,
      executor: executors.value[0],
      inputs: [
        ...(scriptInput.value ? [scriptInput.value] : []),
        ...(dependencyInput.value ? [dependencyInput.value] : []),
        ...dataInputs.value,
      ],
      outputs: outputs.value,
      resources: resources.value,
      executorConstraint: executorConstraint.value,
      networkOpen: needsNetwork.value,
      placementLabels: runTarget.local.value ? {} : placementLabels.value,
    }),
  )

  // ── Path checks ────────────────────────────────────────────────────────────
  const pathTargets = computed<RunPathTargets>(() => ({
    workdir: activeWorkdir.value,
    scriptPath: hasScript.value ? scriptPath.value : null,
    inputs: dataInputs.value.map((input) => input.path),
    inputDirs: inputs.value.flatMap((entry) => (entry.kind === 'folder' ? [entry.basePath] : [])),
    outputs: outputRows.value.map((row) => row.path),
  }))
  const commandPaths = computed(() => checkPaths(commandLine.value, pathTargets.value))
  const scriptPaths = computed(() =>
    hasScript.value ? checkPaths(script.value, pathTargets.value) : [],
  )
  const unassignedPaths = computed(() =>
    [...commandPaths.value, ...scriptPaths.value].filter(isUnassigned),
  )
  const missingInputs = computed(() => {
    const seen = new Set<string>()
    return unassignedPaths.value.filter((check) => check.kind === 'missing-input' && !seen.has(check.path) && seen.add(check.path))
  })
  // ── Remembered inputs ──────────────────────────────────────────────────────
  const rememberInputs = ref(false)
  /** Remembers the inputs of each /work/in path the command reads, when the user asked for it. */
  function saveInputDefaults() {
    if (!rememberInputs.value || !groupId.value) return
    const inputDir = `${activeWorkdir.value}/in/`
    const values: Record<string, unknown> = {}
    for (const check of [...commandPaths.value, ...scriptPaths.value]) {
      const path = check.path.replace(/\/$/, '')
      if (!check.path.startsWith(inputDir) || (check.kind !== 'input' && check.kind !== 'input-folder')) continue
      const entries = inputs.value.filter((entry) => atOrBelow(entry, path))
      if (entries.length) values[`run:${path}`] = entries
    }
    rememberDefaults(groupId.value, values)
  }
  // A missing input takes the remembered one once; a run from a saved run or a rerun keeps its own.
  const prefilled = new Set<string>()
  watch([missingInputs, groupId], () => {
    if (!groupId.value || route?.query.saved || route?.query.rerun || savedStart.value || rerunSource.value) return
    const remembered = readDefaults(groupId.value)
    for (const check of missingInputs.value) {
      const path = check.path.replace(/\/$/, '')
      const entries = remembered[`run:${path}`]
      if (prefilled.has(path) || !Array.isArray(entries)) continue
      prefilled.add(path)
      const valid = entries.filter(isDataRefEntry)
      if (valid.length) inputs.value = [...inputs.value, ...valid]
    }
  })

  /** Captures a path a chip reported as unassigned. */
  function capturePath(path: string) {
    addCapture(path)
  }

  // ── Validity ───────────────────────────────────────────────────────────────
  const imageValid = computed(() => image.value.trim().length > 0)
  const commandValid = computed(
    () => !commandTokens.value.error && commandTokens.value.argv.some((arg) => arg.trim()),
  )
  const inputsValid = computed(() => {
    for (const entry of inputs.value) {
      if (entry.kind === 'file' && !validContainerFilePath(entry.path.trim())) return false
      if (entry.kind === 'folder' && !validContainerDir(entry.basePath)) return false
    }
    const paths = dataInputs.value.map((input) => input.path)
    return new Set(paths).size === paths.length
  })
  const outputsValid = computed(() => {
    const rows = outputRows.value
    const validRow = (row: OutputRow) => {
      const path = row.path.trim()
      if (isDirCapture(path) ? path === '/' || !validContainerDir(path) : !validContainerFilePath(path)) {
        return false
      }
      const bucket = row.bucket.trim()
      if (!bucket || bucket.includes('/')) return false
      const key = normalizedOutputKey(row.key)
      if (!key) return false
      // Folder captures need a key prefix (trailing slash), files a plain key.
      if (isDirCapture(path) !== key.endsWith('/')) return false
      const segments = (key.endsWith('/') ? key.slice(0, -1) : key).split('/')
      return segments.every((segment) => segment && segment !== '.' && segment !== '..')
    }
    const containerPaths = rows.map((row) => row.path.trim())
    const destinations = rows.map((row) => `${row.bucket.trim()}/${normalizedOutputKey(row.key)}`)
    return (
      rows.every(validRow) &&
      new Set(containerPaths).size === containerPaths.length &&
      new Set(destinations).size === destinations.length
    )
  })
  const cpuCoresValid = computed(() => {
    const raw = text(cpuCores.value)
    if (!raw) return true
    const cpu = Number(raw)
    return Number.isInteger(cpu) && cpu >= 1 && cpu <= U32_MAX
  })
  function decimalGbValid(value: string | number): boolean {
    const raw = text(value)
    if (!raw) return true
    const gb = gibToGb(Number(raw))
    return Number.isFinite(gb) && gb >= MIN_RESOURCE_GB && gb <= MAX_RESOURCE_GB
  }
  const ramGbValid = computed(() => decimalGbValid(ramGb.value))
  const diskGbValid = computed(() => decimalGbValid(diskGb.value))
  const resourcesValid = computed(() => cpuCoresValid.value && ramGbValid.value && diskGbValid.value)
  const scriptStaged = computed(
    () => !needsStagingLocation.value || (stagingBucketValid.value && scriptKeyValid.value),
  )

  const targetProblems = computed(() =>
    collectTargetProblems({
      target: runTarget.local.value ? 'local' : 'realm',
      executorConstraint: executorConstraint.value,
      backend: runTarget.compute.value?.backend,
      needsNetwork: needsNetwork.value,
      // A pinned ARN carries its node and version; it counts once read as the native job reads it.
      realmInputsMissingVersion:
        (reuseSelectedScript.value && !selectedScript.value?.ref) ||
        dataInputs.value.map(nativeInput).some((input) => !input.source_node_id?.trim() || !input.version_id?.trim()),
      cpuCores: resources.value.cpu_cores,
      ramBytes:
        resources.value.ram_gb === undefined
          ? undefined
          : Math.floor(resources.value.ram_gb * 1_000_000_000),
      limits: runTarget.compute.value?.limits ?? null,
    }),
  )

  /** Everything the run still needs, in the order the sections appear. */
  const problems = computed<RunProblem[]>(() => {
    const list: RunProblem[] = []
    if (!groupId.value) {
      list.push({ section: 'section-run', field: 'run-group', text: 'Pick a group' })
    }
    if (!imageValid.value) {
      list.push({ section: 'section-executor', field: 'run-image', text: 'Image' })
    }
    if (!commandValid.value) {
      list.push({ section: 'section-executor', field: 'run-command', text: 'Command line' })
    }
    if (hasScript.value && !script.value.trim()) {
      list.push({ section: 'section-script', field: 'run-script', text: 'The script is empty' })
    }
    if (hasScript.value && !scriptStaged.value) {
      list.push({ section: 'section-script', field: 'run-script-bucket', text: 'The script needs a bucket' })
    }
    // A run with no capture is allowed; the footer warns instead of blocking.
    if (!outputsValid.value) {
      list.push({ section: 'section-data', field: 'run-tree', text: 'An output needs a bucket and key' })
    }
    if (!inputsValid.value) {
      list.push({ section: 'section-data', field: 'run-tree', text: 'An input path is not valid' })
    }
    for (const input of dataInputs.value.filter(badReference)) {
      list.push({ section: 'section-data', field: 'run-tree', text: `The input ${input.path} names a version that cannot be read` })
    }
    if (!cpuCoresValid.value) {
      list.push({ section: 'section-resources', field: 'run-cpu', text: 'CPU cores: a whole number of 1 or more' })
    }
    if (!ramGbValid.value) {
      list.push({ section: 'section-resources', field: 'run-ram', text: 'RAM: more than 0 GiB' })
    }
    if (!diskGbValid.value) {
      list.push({ section: 'section-resources', field: 'run-disk', text: 'Disk: more than 0 GiB' })
    }
    if (!matchCount.value) {
      list.push({ section: 'section-placement', field: 'run-node', text: 'No node matches the placement' })
    }
    for (const path of openInputs.value) {
      list.push({ section: 'section-saved', field: 'saved-inputs', text: `Choose ${path.replace(/\/+$/, '').split('/').pop() || path}` })
    }
    // A path below /work/in the command reads must be an input; an asked input is named above.
    for (const check of missingInputs.value) {
      if (openInputs.value.some((path) => check.path.replace(/\/$/, '') === path.replace(/\/$/, '') || check.path.startsWith(`${path.replace(/\/$/, '')}/`))) continue
      list.push({ section: 'section-data', field: 'run-add-input', text: `Add an input for ${check.path}` })
    }
    for (const name of openSecrets.value) {
      list.push({ section: 'section-saved', field: 'saved-secrets', text: `Enter the value of ${name}` })
    }
    if (savedStart.value && !resultsChosen.value) {
      list.push({ section: 'section-saved', field: 'saved-results', text: 'Choose the results folder' })
    }
    if (savedStart.value && scriptLost.value) {
      list.push({ section: 'section-saved', field: 'section-saved', text: 'Edit the template, its script could not be read' })
    }
    for (const problem of targetProblems.value) {
      list.push({ section: 'section-placement', field: 'run-node', text: problem })
    }
    return list
  })
  const canRun = computed(() => problems.value.length === 0)

  // ── Templates and defaults ─────────────────────────────────────────────────
  const TEMPLATE_RUNTIMES: Record<string, Runtime['id']> = {
    python: 'python-uv',
    javascript: 'deno',
    bash: 'bash',
  }
  function applyTemplate(template: string | null) {
    ++databaseRead
    baktaDatabasePending = false
    const id = template ? TEMPLATE_RUNTIMES[template] : undefined
    if (id) chooseRuntime(id)
    else useCustomImage()
    if (template !== 'bakta') return
    image.value = BAKTA_IMAGE
    commandLine.value = BAKTA_COMMAND
    cpuCores.value = '4'
    ramGb.value = '8'
    diskGb.value = '16'
    baktaDatabasePending = true
    bindBaktaDatabase()
  }

  // The Bakta template takes the Bakta database as /work/in/db/, once the databases are read: the
  // one on this node, else the one in the realm. A pick, a removal or a changed command stays.
  let baktaDatabasePending = false
  let databaseRead = 0
  onScopeDispose(() => databaseRead++)
  const baktaFree = () => commandLine.value.includes(BAKTA_DB_PATH) && !inputs.value.some((entry) => atOrBelow(entry, BAKTA_DB_PATH.replace(/\/$/, '')))
  function bindBaktaDatabase() {
    const databases = deps.databases
    if (!baktaDatabasePending || !databases) return
    if (databases.state.value === 'failed') baktaDatabasePending = false
    if (databases.state.value !== 'ready') return
    baktaDatabasePending = false
    if (!baktaFree()) return
    const match = baktaChoice.value
    if (match?.target.kind !== 'ordinary') return
    const run = ++databaseRead
    const group = groupId.value
    const node = match.target.node_id
    const current = () => run === databaseRead && baktaFree() && (!group || group === groupId.value)
      && baktaChoice.value?.bucket === match.bucket && baktaChoice.value.target.kind === 'ordinary'
      && baktaChoice.value.target.node_id === node
    if (deps.isLocalNode(match.target.node_id)) void bindLocalDatabase(match.bucket, match.target.node_id, current)
    else void bindRemoteDatabase(match.bucket, match.target.node_id, current)
  }
  const baktaChoice = computed(() => {
    const databases = deps.databases
    if (databases?.state.value !== 'ready') return null
    const matches = databases.rows.value.filter((row) => row.target.kind === 'ordinary' && /bakta/i.test(`${row.bucket} ${row.title ?? ''}`))
    const local = matches.filter((row) => row.target.kind === 'ordinary' && deps.isLocalNode(row.target.node_id))
    return local.length === 1 ? local[0] : matches.length === 1 ? matches[0] : null
  })
  watch([() => currentUser.value?.id, () => deps.realmId?.value, baktaFree], () => { databaseRead++ }, { flush: 'sync' })
  // A database bucket may keep the database in a db/ folder next to other folders and no file of
  // its own at the top; then /work/in/db/ takes that folder, as the Bakta command reads it there.
  async function bindLocalDatabase(bucket: string, nodeId: string, current: () => boolean) {
    let prefix = ''
    if (deps.listBucketObjects) {
      try {
        let cursor: string | undefined
        let topFiles = false
        let dbFolder = false
        do {
          const page = await deps.listBucketObjects(bucket, { prefix: '', delimiter: '/', cursor, limit: 1000 }, nodeId)
          if (!current()) return
          topFiles ||= page.objects.length > 0
          dbFolder ||= page.prefixes.includes(BAKTA_DB_FOLDER)
          cursor = page.next_cursor ?? undefined
        } while (cursor)
        if (dbFolder && !topFiles) prefix = BAKTA_DB_FOLDER
      } catch {
        // Unlisted, the bucket itself stays the database.
      }
    }
    if (!current()) return
    addInputEntry({ kind: 'folder', bucket, prefix, name: prefix ? 'db' : bucket, basePath: BAKTA_DB_PATH, files: [], directory: true })
  }
  // A folder input names a bucket of the submitting node, so the files of another node's database
  // are each pinned to their version there, as the input picker does.
  async function bindRemoteDatabase(bucket: string, nodeId: string, current: () => boolean) {
    const realmId = deps.realmId?.value
    if (!deps.listBucketObjects || !realmId) return
    const files: Array<{ key: string; versionId: string }> = []
    try {
      let cursor: string | undefined
      do {
        const page = await deps.listBucketObjects(bucket, { prefix: '', cursor, limit: 1000 }, nodeId)
        if (!current()) return
        files.push(...page.objects.map((item) => ({ key: item.key, versionId: item.version_id })))
        cursor = page.next_cursor ?? undefined
      } while (cursor)
    } catch {
      return
    }
    if (!files.length || !current()) return
    const nested = files.some((file) => file.key.startsWith(BAKTA_DB_FOLDER)) && !files.some((file) => !file.key.includes('/'))
    const folder = nested
      ? { prefix: BAKTA_DB_FOLDER, name: 'db', files: files.filter((file) => file.key.startsWith(BAKTA_DB_FOLDER) && file.key !== BAKTA_DB_FOLDER) }
      : { prefix: '', name: bucket, files }
    const entries = pickedEntries({ realmId, nodeId, bucket, local: false }, [], [folder], '/')
    for (const entry of answerEntries(BAKTA_DB_PATH.replace(/\/$/, ''), entries)) addInputEntry(entry)
  }
  watch(() => deps.databases?.state.value, bindBaktaDatabase)

  function initDefaults() {
    // The group chosen in the header when the user is a member of it, else the first membership.
    const header = activeGroupId.value
    if (!groupId.value && myGroups.value.length) groupId.value = myGroups.value.some((group) => group.id === header) ? header : myGroups.value[0].id
    void loadBuckets()
  }
  onMounted(() => {
    const template = route.query.template
    applyTemplate(typeof template === 'string' ? template : null)
    initDefaults()
    for (const dependency of dependencies.value) void verifyDependency(dependency)
    const rerun = route.query.rerun
    if (typeof rerun === 'string' && rerun) void applyRerun(rerun)
    const saved = route.query.saved
    if (typeof saved === 'string' && saved) void applySaved(saved)
  })
  watch([currentUser, () => s3.hasActiveKey.value, myGroups], initDefaults)
  // The form follows the group of the top bar, unless a rerun or template brought another one.
  watch(activeGroupId, (group, before) => {
    if (group && groupId.value === before && myGroups.value.some((mine) => mine.id === group)) groupId.value = group
  })

  // ── Re-run prefill (?rerun=<taskId>) ───────────────────────────────────────
  const rerunSource = ref<{ id: string; name: string } | null>(null)
  const rerunNotes = ref<string[]>([])
  const rerunError = ref<string | null>(null)
  const rerunLoading = ref(false)

  async function applyRerun(id: string) {
    rerunLoading.value = true
    rerunError.value = null
    rerunNotes.value = []
    try {
      const source = await getTask(id, 'FULL')
      const notes = await fillFrom(source)
      rerunSource.value = { id, name: source.name || id }
      rerunNotes.value = notes
    } catch (err) {
      rerunError.value = errorMessage(err)
    } finally {
      rerunLoading.value = false
    }
  }

  // ── Saved runs (?saved=<id>): the stored request, with the asked parts left open ──
  const savedStart = ref<{ run: SavedRun; notes: string[] } | null>(null)
  const savedError = ref<string | null>(null)
  const resultsChosen = ref(false)
  /** The script of the saved run could not be read, so the editor holds another one. */
  const scriptLost = ref(false)
  /** The asked inputs of the saved run that have no pick yet. */
  const openInputs = computed(() => {
    const asked = savedStart.value?.run.ask.inputs ?? []
    return asked.filter((path) => !inputs.value.some((entry) => atOrBelow(entry, path)))
  })

  /** Secret-looking variables of the saved run that still have no value. */
  const openSecrets = computed(() =>
    savedStart.value ? envRows.value.filter((row) => isSecretName(row.key) && !row.value).map((row) => row.key) : [],
  )

  async function applySaved(id: string) {
    savedError.value = null
    const found = savedRuns.find(id)
    if (!found) {
      savedError.value = 'This run template is not on this computer.'
      return
    }
    // A template saved before could ask for its script too, which then entered the request twice.
    const askable = new Set(askableInputs(found.task).map((input) => input.path))
    const run = { ...found, ask: { ...found.ask, inputs: found.ask.inputs.filter((path) => askable.has(path)) } }
    rerunLoading.value = true
    try {
      const notes = await fillFrom(run.task, run.nodes)
      inputs.value = inputs.value.filter((entry) => !run.ask.inputs.some((path) => atOrBelow(entry, path)))
      resultsChosen.value = !run.ask.results
      savedStart.value = { run, notes }
    } catch (err) {
      savedError.value = errorMessage(err)
    } finally {
      rerunLoading.value = false
    }
  }

  /** Puts the picks of one choice at the path the saved run asks for, replacing an earlier answer. */
  function answerInput(path: string, entries: TesDataRefEntry[]) {
    inputs.value = [...inputs.value.filter((item) => !atOrBelow(item, path)), ...answerEntries(path, entries)]
  }

  function chooseResults(bucket: string, prefix: string) {
    sendOutputsTo(bucket, prefix)
    resultsChosen.value = true
  }

  /** Shows the whole form; the open questions stay as they are. */
  function editSaved() {
    savedStart.value = null
  }

  // Fills the form from a run request and answers notes on what could not be restored.
  async function fillFrom(source: TesTask, nodes: Record<string, string> = {}): Promise<string[]> {
    const notes: string[] = []
    const match = detectQuickRun(source)
    // The template the run came from: a script runtime, or a custom image.
    if (match) chooseRuntime(match.runtime.id)
    else useCustomImage()

    const sourceWorkdir = source.executors?.[0]?.workdir?.trim() ?? ''
    activeWorkdir.value =
      sourceWorkdir && sourceWorkdir !== '/' && validContainerDir(sourceWorkdir)
        ? normWorkdir(sourceWorkdir)
        : '/work'
    workdir.value = activeWorkdir.value
    workdirNotice.value = null
    await nextTick()

    name.value = source.name ?? ''
    description.value = source.description ?? ''
    const group = source.tags?.[TES_GROUP_TAG]
    if (group) groupId.value = group
    executorConstraint.value = source.tags?.[TES_EXECUTOR_TAG] ?? ''
    setConstraints(tesPlacementTags(source.tags).labelConstraints)

    const executor = source.executors?.[0]
    if (executor) {
      image.value = executor.image
      commandLine.value = quoteCommand(executor.command)
      envRows.value = Object.entries(executor.env ?? {}).map(([key, value]) => ({ key, value }))
      markTouched('image')
      markTouched('command')
      markTouched('env')
      if ((source.executors?.length ?? 0) > 1) {
        notes.push('Only the first executor was restored; a run carries one.')
      }
    }

    const dataRefs = (source.inputs ?? []).filter(
      (input) => input !== match?.scriptInput && input.path !== dependencyConfigPath.value,
    )
    inputs.value = dataRefs.map((input): TesDataRefEntry => {
      const name = input.name || input.path.split('/').filter(Boolean).pop() || 'input'
      const folder = input.type === 'DIRECTORY' ? parseS3Url(input.url ?? '') : null
      const picked = nodes[input.path] ? { nodeId: nodes[input.path] } : {}
      if (folder) return { kind: 'folder', bucket: folder.bucket, prefix: folder.key, name, basePath: `${input.path.replace(/\/$/, '')}/`, files: [], directory: true, ...picked }
      return { kind: 'file', url: input.url ?? '', path: input.path, name, ...picked }
    })
    if (dataRefs.some((input) => input.name?.includes('/'))) {
      notes.push('Folder selections were restored as individual file inputs.')
    }

    // The folder the form made for the earlier run gives way to this run's own; any other path stays.
    const former = new RegExp(`^((?:.*/)?results/|quickruns/)[a-z0-9-]+~[0-9a-f]{8}/|^(quickruns/)${runSlug(name.value)}/`)
    outputRows.value = (source.outputs ?? []).flatMap((output) => {
      const parsed = parseS3Url(output.url)
      if (!parsed) {
        notes.push(`The output destination ${output.url} is not an s3:// URL and was not restored.`)
        return []
      }
      const path = captureContainerPath(output)
      const key = isDirCapture(path) && !parsed.key.endsWith('/') ? `${parsed.key}/` : parsed.key
      return [{ path, bucket: parsed.bucket, key: key.replace(former, `$1$2${runFolder.value}/`), keyTouched: true }]
    })

    const r = source.resources
    cpuCores.value = r?.cpu_cores != null ? String(r.cpu_cores) : ''
    ramGb.value = r?.ram_gb != null ? String(gbToGib(r.ram_gb)) : ''
    diskGb.value = r?.disk_gb != null ? String(gbToGib(r.disk_gb)) : ''

    scriptLost.value = match ? !(await restoreScript(match.scriptInput.url, match.runtime.id, source, notes, nodes[match.scriptInput.path])) : false
    // A switch of the group just now forgets such choices, so they come after it.
    await nextTick()
    for (const output of source.outputs ?? []) {
      const bucket = parseS3Url(output.url)?.bucket
      const node = nodes[`out:${output.path}`]
      if (bucket && node) rememberResults({ bucket, nodeId: node, groupId: groupId.value })
    }
    return notes
  }

  // Reads a file of an earlier run with a session of its own node, the connected one where none is
  // named, without changing the active session.
  async function readStored(file: { bucket: string; key: string }, pinned: TesInput | null, picked?: string): Promise<string> {
    const node = pinned?.source_node_id ?? picked ?? null
    const reference = node || groupId.value ? await s3.referenceForNode(node, groupId.value) : undefined
    return s3.getObjectText(file.bucket, file.key, node, pinned?.version_id, reference)
  }

  // Re-fetches the staged script; without S3 access the editor keeps the template.
  async function restoreScript(
    url: string | undefined,
    id: Runtime['id'],
    source: TesTask,
    notes: string[],
    picked?: string,
  ): Promise<boolean> {
    // A versioned object ARN names the node and exact version; it is read there and kept as is.
    const pinned = url ? nativeInput({ path: '', url }) : null
    const scriptRef = pinned?.url ? parseS3Url(pinned.url) : null
    if (!scriptRef) {
      notes.push('The original script has no s3:// address, so its content could not be restored.')
      return false
    }
    const named = pinned?.source_node_id ?? picked
    if (!named && groupId.value) await s3.ensureSession(groupId.value).catch(() => {})
    if (!named && (!s3.hasActiveKey.value || !s3.endpoint.value)) {
      notes.push('S3 credentials are required to restore the script content; the editor shows the template.')
      return false
    }
    try {
      const content = await readStored(scriptRef, pinned, picked)
      const extracted =
        id === 'python-uv' ? extractInlineDependencies(content) : { script: content, dependencies: [] }
      script.value = extracted.script
      dependencies.value = extracted.dependencies
      selectedScript.value = { bucket: scriptRef.bucket, key: scriptRef.key, content, ...(pinned?.version_id ? { ref: url } : { nodeId: named && !deps.isLocalNode(named) ? named : null }) }
      stagingBucket.value = scriptRef.bucket
      for (const dependency of extracted.dependencies) void verifyDependency(dependency)
    } catch (err) {
      notes.push(`The script content could not be loaded from ${url} (${errorMessage(err)}); the editor shows the template.`)
      return false
    }
    if (id !== 'deno') return true
    const configInput = (source.inputs ?? []).find((input) => input.path === dependencyConfigPath.value)
    const config = configInput?.url ? nativeInput(configInput) : null
    const configRef = config?.url ? parseS3Url(config.url) : null
    if (!configRef) return true
    try {
      const list = dependenciesFromDenoConfig(await readStored(configRef, config))
      dependencies.value = list
      if (config?.version_id) restoredConfig.value = { url: configInput!.url!, content: dependencyConfig.value }
      for (const dependency of list) void verifyDependency(dependency)
    } catch {
      notes.push('The npm dependency list (deno.json) could not be restored.')
    }
    return true
  }

  function dismissRerun() {
    rerunSource.value = null
    rerunNotes.value = []
    rerunError.value = null
    void router.replace({ query: { ...route.query, rerun: undefined } })
  }

  return {
    runTarget,
    realmName,
    dataView,
    s3,
    name,
    description,
    groupId,
    groupOptions,
    runId,
    aiMarks,
    markAi,
    clearAi,
    hasAi,
    aiPaths,
    markAiPath,
    clearAiPath,
    executorMode,
    runtimeId,
    runtime,
    runtimes: RUNTIMES,
    languages: SCRIPT_LANGUAGES,
    languageId,
    language,
    image,
    commandLine,
    commandTokens,
    envRows,
    touched,
    markTouched,
    runtimeEdited,
    applyRuntimeDefaults,
    chooseRuntime,
    useCustomImage,
    addCustomScript,
    removeScript,
    unmarkScript,
    workdir,
    activeWorkdir,
    workdirNotice,
    workdirValid,
    setWorkdir,
    hasScript,
    customScript,
    script,
    scriptPath,
    setScriptPath,
    defaultScriptPath,
    scriptKey,
    setScriptKey,
    defaultScriptKey,
    normalizedScriptKey,
    scriptKeyValid,
    scriptKeyProblem,
    stagingBucket,
    stagingBucketValid,
    stagedScript,
    stagedFileUrl,
    scriptUrl,
    reuseSelectedScript,
    selectedScript,
    needsStagingLocation,
    newDependencyConfig,
    dependencyConfigKey,
    dependencyConfigPath,
    editorTab,
    dependencies,
    dependencyDraft,
    dependencyError,
    dependencyVerification,
    verifyDependency,
    addDependency,
    removeDependency,
    loadScriptOpen,
    loadScriptBusy,
    loadScriptError,
    pendingScriptPick,
    editorHasCustomContent,
    onScriptPick,
    applyScriptPick,
    inputs,
    outputRows,
    treeOutputs,
    inputDialogOpen,
    inputMountDefault,
    addCapture,
    addOutputRow,
    removeOutputRow,
    setOutputPath,
    setOutputKey,
    setOutputDestination,
    sendOutputsTo,
    onOutputKeyBlur,
    addInputEntry,
    removeInputEntry,
    onTreeInputPath,
    onTreeOutputPath,
    onTreeAddOutput,
    onTreeAddFile,
    onTreeAddInput,
    openInputDialog,
    useInputAsScript,
    buckets,
    stagingNode,
    bucketsLoading,
    bucketsLoaded,
    bucketOptions,
    rememberBucket,
    rememberResults,
    resultsNode,
    loadBuckets,
    createBucket,
    creatingBucket,
    createBucketError,
    cpuCores,
    ramGb,
    diskGb,
    resourcesEdited,
    resetResources,
    pinnedNode,
    executorConstraint,
    executorKindOptions,
    constraintRows,
    addConstraint,
    removeConstraint,
    setConstraints,
    placementLabels,
    advertisedLabels,
    nodeMatches,
    leftOutReasons,
    matchCount,
    placementSummary,
    nodes,
    executors,
    outputs,
    resources,
    task,
    pathTargets,
    commandPaths,
    scriptPaths,
    unassignedPaths,
    rememberInputs,
    saveInputDefaults,
    capturePath,
    imageValid,
    commandValid,
    inputsValid,
    outputsValid,
    cpuCoresValid,
    ramGbValid,
    diskGbValid,
    resourcesValid,
    scriptStaged,
    targetProblems,
    problems,
    canRun,
    applyTemplate,
    rerunSource,
    savedStart,
    savedError,
    openInputs,
    openSecrets,
    resultsChosen,
    answerInput,
    chooseResults,
    editSaved,
    rerunNotes,
    rerunError,
    rerunLoading,
    applyRerun,
    dismissRerun,
  }
}

export type CustomRunStore = ReturnType<typeof createStore>

export const CUSTOM_RUN: InjectionKey<CustomRunStore> = Symbol('aruna.customRun')

/**
 * Creates the run store and provides it to the sections. A store provided
 * further up (the compute tutorial seeds one) is adopted instead, so the page
 * runs unchanged against a prepared draft.
 */
export function useCustomRun(deps: CustomRunDeps): CustomRunStore {
  const seeded = inject(CUSTOM_RUN, null)
  if (seeded) return seeded
  const store = createStore(deps)
  provide(CUSTOM_RUN, store)
  return store
}

/** Builds a store without providing it; the tutorial seeds one this way. */
export function createCustomRun(deps: CustomRunDeps): CustomRunStore {
  return createStore(deps)
}

export function injectCustomRun(): CustomRunStore {
  const store = inject(CUSTOM_RUN)
  if (!store) throw new Error('The run store is only available inside the run page.')
  return store
}

export type { RunPathCheck }
