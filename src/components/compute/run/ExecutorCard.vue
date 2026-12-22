<script setup lang="ts">
// What runs: a script runtime that prefills the container fields, or a custom
// image described by hand. Every field stays editable in both modes.
import { computed } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import RunSection from '@/components/compute/run/RunSection.vue'
import ImageFields from '@/components/compute/run/ImageFields.vue'
import { injectCustomRun } from '@/composables/useCustomRun'
import { ChevronRight, Container, FileCode, FilePlus2, Plus, Wrench, X } from '@lucide/vue'

const {
  executorMode,
  runtimeId,
  runtime,
  runtimes,
  image,
  commandLine,
  envRows,
  workdir,
  workdirValid,
  workdirNotice,
  setWorkdir,
  imageValid,
  commandValid,
  runtimeEdited,
  applyRuntimeDefaults,
  chooseRuntime,
  useCustomImage,
  addCustomScript,
  hasScript,
  markTouched,
} = injectCustomRun()

const MODES = [
  { value: 'runtime', title: 'Script', name: 'Script runtime', icon: FileCode },
  { value: 'custom', title: 'Container image', name: 'Container image', icon: Container },
] as const

const complete = computed(() => imageValid.value && commandValid.value)
const stateText = computed(() => {
  // The mode switch and the image field already say what a complete executor runs.
  if (complete.value) return ''
  if (!imageValid.value && !commandValid.value) return ''
  return imageValid.value ? 'Command line' : 'Image'
})
const checkLabel = computed(() => (complete.value ? 'Complete' : 'Needs an image and a command'))

function setMode(mode: string) {
  if (mode === 'runtime') chooseRuntime(runtimeId.value)
  else useCustomImage()
}
function addEnv() {
  envRows.value.push({ key: '', value: '' })
  markTouched('env')
}
function removeEnv(index: number) {
  envRows.value.splice(index, 1)
  markTouched('env')
}
</script>

<template>
  <RunSection id="section-executor" :icon="Wrench" title="Tool" :complete="complete" :untouched="!image.trim() && !commandLine.trim()" :check-label="checkLabel">
    <template #state>{{ stateText }}</template>
    <!-- The look of OptionToggle; each button keeps the longer name it is read out with. -->
    <div class="inline-flex max-w-full gap-0.5 rounded-lg border border-border-subtle bg-muted p-0.5" role="group" aria-label="Kind of tool">
      <Button
        v-for="mode in MODES"
        :key="mode.value"
        type="button"
        variant="ghost"
        size="sm"
        class="h-[26px]"
        :class="executorMode === mode.value ? 'bg-chosen text-foreground ring-1 ring-inset ring-chosen-edge hover:bg-chosen hover:text-foreground [&>svg]:text-primary' : 'text-muted-foreground hover:bg-transparent hover:text-foreground'"
        :aria-pressed="executorMode === mode.value"
        :aria-label="mode.name"
        @click="executorMode !== mode.value && setMode(mode.value)"
      >
        <component :is="mode.icon" class="size-3.5" />{{ mode.title }}
      </Button>
    </div>

    <fieldset v-if="executorMode === 'runtime'" class="mt-4">
      <legend class="text-xs font-medium text-foreground">Language</legend>
      <div class="mt-1.5 flex flex-wrap gap-2">
        <label
          v-for="entry in runtimes"
          :key="entry.id"
          class="flex h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[13px] font-medium text-foreground"
          :class="runtimeId === entry.id ? 'border-chosen-edge bg-chosen' : 'border-border hover:border-chosen-edge'"
          :title="entry.hint"
        >
          <input type="radio" name="run-runtime" :value="entry.id" :checked="runtimeId === entry.id" @change="chooseRuntime(entry.id)" />
          <span>{{ entry.label }}</span>
        </label>
      </div>
      <p class="mt-1.5 text-xs text-muted-foreground">{{ runtimes.find((entry) => entry.id === runtimeId)?.hint }}</p>
    </fieldset>

    <ImageFields v-if="executorMode === 'custom'" class="mt-4" />

    <!-- What most runs leave as it is waits behind one line; a script brings its image and command along. -->
    <details class="group/more mt-4 border-t border-border-subtle pt-3" :open="envRows.length > 0 || !workdirValid || (executorMode === 'runtime' && (runtimeEdited || !complete))" data-more>
      <summary class="flex w-fit cursor-pointer list-none items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight class="size-4 transition-transform group-open/more:rotate-90" aria-hidden="true" /> Advanced
      </summary>
      <template v-if="executorMode === 'runtime'">
        <ImageFields class="mt-3" />
        <Button v-if="runtimeEdited" variant="link" size="sm" class="mt-2 h-auto p-0 text-xs" @click="applyRuntimeDefaults(true)">Reset defaults</Button>
      </template>
      <div class="mt-3 grid items-start gap-x-5 gap-y-3 sm:grid-cols-2">
      <div class="min-w-0">
        <label for="run-workdir" class="flex items-center gap-1.5 text-xs font-medium text-foreground">Working directory</label>
        <Input
          id="run-workdir"
          :model-value="workdir"
          class="mt-1 font-mono"
          placeholder="/work"
          :invalid="workdirValid ? undefined : 'error'"
          @update:model-value="(value) => setWorkdir(String(value))"
        />
        <p class="mt-1 text-xs" :class="workdirValid ? 'text-muted-foreground' : 'text-destructive'">
          {{ workdirValid ? workdirNotice ?? 'Inputs and outputs are placed under it.' : 'Absolute path required. Root excluded.' }}
        </p>
      </div>

      <div class="min-w-0">
        <span class="flex items-center gap-1.5 text-xs font-medium text-foreground">Environment</span>
        <div class="mt-1 space-y-1.5">
          <div v-for="(row, index) in envRows" :key="index" class="grid grid-cols-[1fr_1fr_2rem] items-center gap-1.5">
            <Input
              v-model="row.key"
              class="h-8 font-mono text-xs"
              :aria-label="`Environment key ${index + 1}`"
              @update:model-value="markTouched('env')"
            />
            <Input
              v-model="row.value"
              class="h-8 font-mono text-xs"
              :aria-label="`Environment value ${index + 1}`"
              @update:model-value="markTouched('env')"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              class="h-8 w-8 text-muted-foreground hover:text-destructive"
              :aria-label="`Remove environment variable ${index + 1}`"
              @click="removeEnv(index)"
            >
              <X class="size-3.5" />
            </Button>
          </div>
          <Button variant="outline" size="sm" @click="addEnv"><Plus class="size-3.5" /> Add variable</Button>
        </div>
        <p class="mt-1 text-xs text-muted-foreground">Added to the container environment.</p>
      </div>
      </div>
    <div
      v-if="executorMode === 'custom' && !hasScript"
      class="mt-4 flex flex-wrap items-center gap-3"
    >
      <Button variant="outline" size="sm" @click="addCustomScript"><FilePlus2 class="size-3.5" /> Add a script</Button>
      <p class="text-xs text-muted-foreground">
        Stored in your bucket, mounted into the container, called by your command.
      </p>
    </div>
    </details>
  </RunSection>
</template>
