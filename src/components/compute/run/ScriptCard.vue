<script setup lang="ts">
// The script the run executes: language, where it is mounted, where it is
// stored, the editor and the paths it names.
import { computed, defineAsyncComponent, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import BucketField from '@/components/compute/workflows/BucketField.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import RunSection from '@/components/compute/run/RunSection.vue'
import PathChips from '@/components/compute/run/PathChips.vue'
import AiMark from '@/components/compute/run/AiMark.vue'
import DependenciesTab from '@/components/compute/run/DependenciesTab.vue'
import { injectCustomRun } from '@/composables/useCustomRun'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { bucketNameProblem } from '@/lib/bucketName'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { Ellipsis, FileCode2, FolderOpen, FolderPlus, Trash2 } from '@lucide/vue'

// CodeMirror lands on its own async chunk, mounted only with a script.
const ScriptEditor = defineAsyncComponent({
  loader: () => import('@/components/compute/ScriptEditor.vue'),
  onError: asyncChunkError,
})

const {
  s3,
  executorMode,
  runtime,
  language,
  languageId,
  languages,
  script,
  scriptPath,
  setScriptPath,
  scriptKey,
  setScriptKey,
  scriptKeyProblem,
  stagingBucket,
  stagingBucketValid,
  stagingNode,
  bucketOptions,
  rememberBucket,
  groupId,
  buckets,
  bucketsLoaded,
  bucketsLoading,
  createBucket,
  creatingBucket,
  createBucketError,
  editorTab,
  dependencies,
  scriptPaths,
  capturePath,
  openInputDialog,
  removeScript,
  loadScriptOpen,
  reuseSelectedScript,
  scriptUrl,
  needsStagingLocation,
  hasAi,
  clearAi,
} = injectCustomRun()
const { localNodeId } = useRealmNodes()

const scriptNode = computed(() => (buckets.value.includes(stagingBucket.value.trim()) ? stagingNode.value ?? localNodeId.value : null))
const newBucket = ref('')
// The node's own bucket rule, checked before the request leaves the browser.
const newBucketProblem = computed(() => {
  const wanted = newBucket.value.trim()
  return wanted ? bucketNameProblem(wanted) : null
})

const underRuntime = computed(() => executorMode.value === 'runtime')
const languageOptions = computed(() => languages.map((entry) => ({ value: entry.id, label: entry.label })))
const unassigned = computed(() => scriptPaths.value.filter((check) => check.fix).length)
const complete = computed(() => script.value.trim().length > 0 && unassigned.value === 0)
const tabs = computed(() => [
  { value: 'script', label: language.value.file },
  ...(underRuntime.value && runtime.value.dependencies
    ? [{ value: 'dependencies', label: `Dependencies (${dependencies.value.length})` }]
    : []),
])
const checkLabel = computed(() => {
  if (!script.value.trim()) return 'The script is empty'
  if (unassigned.value) return `${unassigned.value} path${unassigned.value === 1 ? '' : 's'} not assigned`
  return 'Complete'
})
</script>

<template>
  <RunSection id="section-script" :icon="FileCode2" title="Script" :complete="complete" :check-label="checkLabel">
    <template #state>
      <template v-if="!script.trim()">The script is empty.</template>
      <template v-else-if="unassigned">
        {{ unassigned }} path{{ unassigned === 1 ? '' : 's' }} in the script not assigned.
      </template>
      <template v-else-if="!reuseSelectedScript">Saved on start</template>
    </template>
    <template #controls>
      <Button variant="outline" size="sm" @click="loadScriptOpen = true">
        <FolderOpen class="size-3.5" /> Load script
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger as-child><IconButton label="More for the script" variant="outline" size="icon-sm"><Ellipsis class="size-4" /></IconButton></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem class="cursor-pointer" @click="removeScript"><Trash2 class="size-3.5" /> Remove script</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </template>

    <Notice v-if="!s3.endpoint.value" tone="warning" class="mb-3">
      This node does not advertise an S3 endpoint, so the portal cannot store the script.
    </Notice>

    <div class="overflow-hidden rounded-md border border-border">
      <div class="flex items-center gap-2 border-b border-border-subtle bg-muted px-2.5 py-1.5">
        <OptionToggle v-if="tabs.length > 1" v-model="editorTab" :options="tabs" aria-label="Script editor tabs" />
        <span v-else class="font-mono text-xs text-muted-foreground">{{ language.file }}</span>
        <span class="flex-1" />
        <span v-if="dependencies.length" class="text-xs text-muted-foreground">
          Dependencies need network access.
        </span>
      </div>
      <div v-if="editorTab === 'script'" data-tutorial="run-script" class="min-w-0">
        <Suspense>
          <ScriptEditor v-model="script" :language="language.highlight" class="rounded-none! border-0! shadow-none! ring-inset" />
          <template #fallback>
            <div class="grid h-40 place-items-center bg-field text-xs text-muted-foreground">Loading editor…</div>
          </template>
        </Suspense>
      </div>
      <div v-if="editorTab === 'dependencies'" class="space-y-3 p-3">
        <DependenciesTab />
      </div>
    </div>
    <p v-if="!script.trim()" class="mt-1.5 text-xs text-destructive">Script required</p>

    <PathChips
      class="mt-2.5"
      label="Paths in the script:"
      :checks="scriptPaths"
      @capture="capturePath"
      @add-input="openInputDialog()"
    />

    <!-- Where the script is stored and mounted has a good default, so it stands below the words themselves. -->
    <div class="mt-4 grid items-start gap-3 sm:grid-cols-2" :class="underRuntime ? 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.7fr)]' : 'xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.7fr)]'">
      <!-- A script runtime fixes the language above. -->
      <div v-if="!underRuntime" class="min-w-0">
        <label class="flex items-center gap-1.5 text-xs font-medium text-foreground">Language</label>
        <Select
          v-model="languageId"
          :options="languageOptions"
          class="mt-1 h-8 text-xs"
          aria-label="Language"
        />
      </div>
      <div class="min-w-0">
        <label for="run-script-path" class="flex items-center gap-1.5 text-xs font-medium text-foreground">Mounted at</label>
        <Input
          id="run-script-path"
          :model-value="scriptPath"
          class="mt-1 h-8 font-mono text-xs"
          :disabled="underRuntime"
          aria-label="Mounted at"
          @update:model-value="(value) => setScriptPath(String(value))"
        />
        <p v-if="!underRuntime" class="mt-1 text-xs text-muted-foreground">Call <code class="font-mono">{{ language.call }} {{ scriptPath }}</code></p>
      </div>
      <div class="min-w-0">
        <BucketField v-if="!bucketsLoaded && bucketOptions.length" v-model="stagingBucket" label="Bucket" :node-id="stagingNode" :group-id="groupId" @choose="rememberBucket" />
        <label v-else class="flex items-center gap-1.5 text-xs font-medium text-foreground">Bucket</label>
        <Select
          v-if="bucketsLoaded && bucketOptions.length"
          id="run-script-bucket"
          v-model="stagingBucket"
          :options="bucketOptions"
          class="mt-1 h-8 text-xs"
          aria-label="Script bucket"
          :invalid="stagingBucketValid ? undefined : 'error'"
        />
        <Input
          v-else-if="!bucketOptions.length"
          id="run-script-bucket"
          v-model="stagingBucket"
          class="mt-1 h-8 font-mono text-xs"
          :placeholder="bucketsLoading ? 'Loading buckets…' : 'my-results'"
          aria-label="Script bucket"
          :invalid="stagingBucketValid ? undefined : 'error'"
        />
        <p v-if="bucketsLoaded && !buckets.length" class="mt-1 text-xs text-destructive">
          No buckets
        </p>
        <p v-else-if="!stagingBucketValid" class="mt-1 text-xs text-destructive">Pick a bucket</p>
        <!-- Two nodes may hold a bucket of the same name. -->
        <p v-else-if="bucketsLoaded && scriptNode" class="mt-1 text-xs text-muted-foreground">Node: <NodeLabel :node-id="scriptNode" /></p>
      </div>
      <div class="min-w-0">
        <label for="run-script-key" class="flex items-center gap-1.5 text-xs font-medium text-foreground">
          Key <AiMark v-if="hasAi('scriptKey')" />
        </label>
        <Input
          id="run-script-key"
          :model-value="scriptKey"
          class="mt-1 h-8 font-mono text-xs"
          aria-label="Script key"
          :invalid="scriptKeyProblem ? 'error' : undefined"
          @update:model-value="(value) => { setScriptKey(String(value)); clearAi('scriptKey') }"
        />
        <p v-if="scriptKeyProblem" class="mt-1 text-xs text-destructive">{{ scriptKeyProblem }}</p>
      </div>
    </div>

    <div v-if="bucketsLoaded && !buckets.length" class="mt-3 flex flex-wrap items-center gap-2">
      <Input
        v-model="newBucket"
        class="h-8 w-44 font-mono text-xs"
        placeholder="new-bucket-name"
        aria-label="New bucket name"
        :invalid="newBucketProblem ? 'error' : undefined"
        @keyup.enter="createBucket(newBucket)"
      />
      <Button
        variant="outline"
        size="sm"
        :disabled="creatingBucket || !newBucket.trim() || Boolean(newBucketProblem)"
        @click="createBucket(newBucket)"
      >
        <FolderPlus class="size-3.5" /> Create bucket
      </Button>
      <p v-if="createBucketError" class="text-xs text-destructive">{{ createBucketError }}</p>
      <p v-else-if="newBucketProblem" class="text-xs text-destructive">{{ newBucketProblem }}</p>
    </div>

    <p v-if="reuseSelectedScript && !needsStagingLocation" class="mt-2 truncate font-mono text-xs text-muted-foreground" :title="scriptUrl">
      Reused directly: {{ scriptUrl }}
    </p>
  </RunSection>
</template>
