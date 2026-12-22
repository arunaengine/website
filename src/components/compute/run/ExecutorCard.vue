<script setup lang="ts">
// What runs: a script runtime that prefills the container fields, or a custom
// image described by hand. Every field stays editable in both modes.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import RunSection from '@/components/compute/run/RunSection.vue'
import PathChips from '@/components/compute/run/PathChips.vue'
import AiMark from '@/components/compute/run/AiMark.vue'
import { injectCustomRun } from '@/composables/useCustomRun'
import { ChevronRight, Container, FileCode, FilePlus2, Plus, Wrench, X } from '@lucide/vue'

const {
  executorMode,
  runtimeId,
  runtime,
  runtimes,
  image,
  commandLine,
  commandTokens,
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
  commandPaths,
  capturePath,
  setScriptPath,
  openInputDialog,
  hasAi,
  clearAi,
} = injectCustomRun()

const MODES = [
  { value: 'runtime', title: 'Script', name: 'Script runtime', hint: 'Python, JavaScript or Bash', icon: FileCode },
  { value: 'custom', title: 'Container image', name: 'Container image', hint: 'Your image and command', icon: Container },
] as const
// Paths that something covers say nothing new; only the open ones show, each with what would cover it.
const openPaths = computed(() => commandPaths.value.filter((check) => check.fix))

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
// A field says it is required only once it was edited or left; the summary names it before.
const seen = ref(new Set<string>())
const see = (field: string) => (seen.value = new Set(seen.value).add(field))
const imageError = computed(() => !imageValid.value && seen.value.has('image'))
const commandError = computed(() => Boolean(commandTokens.value.error) || (!commandValid.value && seen.value.has('command')))
function onImage(value: string | number) {
  see('image')
  image.value = String(value)
  markTouched('image')
  clearAi('image')
}
function onCommand(value: string | number) {
  see('command')
  commandLine.value = String(value)
  markTouched('command')
  clearAi('command')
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
    <div class="mb-5 grid gap-3 sm:grid-cols-2" role="group" aria-label="Kind of tool">
      <button
        v-for="mode in MODES"
        :key="mode.value"
        type="button"
        class="surface flex items-center gap-3 rounded-xl p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="executorMode === mode.value ? 'surface-chosen' : 'hover:border-chosen-edge'"
        :aria-pressed="executorMode === mode.value"
        :aria-label="mode.name"
        @click="executorMode !== mode.value && setMode(mode.value)"
      >
        <IconTile :icon="mode.icon" tone="indigo" size="sm" />
        <span class="min-w-0">
          <span class="block text-sm font-semibold text-foreground">{{ mode.title }}</span>
          <span class="block text-[13px] leading-[18px] text-muted-foreground">{{ mode.hint }}</span>
        </span>
      </button>
    </div>

    <fieldset v-if="executorMode === 'runtime'" class="mb-3.5">
      <legend class="sr-only">Runtime</legend>
      <div class="grid gap-2 sm:grid-cols-3">
        <label
          v-for="entry in runtimes"
          :key="entry.id"
          class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3"
          :class="runtimeId === entry.id ? 'surface surface-chosen' : 'border-border-subtle hover:border-chosen-edge'"
        >
          <input
            class="sr-only"
            type="radio"
            name="run-runtime"
            :value="entry.id"
            :checked="runtimeId === entry.id"
            @change="chooseRuntime(entry.id)"
          />
          <span
            class="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border-[1.5px]"
            :class="runtimeId === entry.id ? 'border-primary' : 'border-[var(--control-edge)]'"
            aria-hidden="true"
          >
            <span v-if="runtimeId === entry.id" class="size-[7px] rounded-full bg-primary" />
          </span>
          <span class="min-w-0">
            <span class="block text-[13px] font-semibold text-foreground">{{ entry.label }}</span>
            <span class="block text-xs text-muted-foreground">{{ entry.hint }}</span>
          </span>
        </label>
      </div>
    </fieldset>

    <div data-tutorial="run-executor" class="grid items-start gap-x-5 gap-y-3 sm:grid-cols-2">
      <div class="min-w-0">
        <label for="run-image" class="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <span>Image <span class="font-normal text-muted-foreground">Required</span></span>
          <AiMark v-if="hasAi('image')" />
        </label>
        <Input
          id="run-image"
          :model-value="image"
          class="mt-1 font-mono"
          placeholder="e.g. ubuntu:22.04"
          aria-required="true"
          :aria-invalid="imageError ? 'true' : undefined"
          aria-describedby="run-image-message"
          :invalid="imageError ? 'error' : undefined"
          @update:model-value="onImage"
          @blur="see('image')"
        />
        <p id="run-image-message" class="mt-1 text-xs text-destructive empty:hidden"><template v-if="imageError">Image required</template></p>
      </div>

      <div class="min-w-0">
        <label for="run-command" class="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <span>Command line <span class="font-normal text-muted-foreground">Required</span></span>
          <InfoHint label="Quote arguments. No pipes." name="About the command line" />
          <AiMark v-if="hasAi('command')" />
        </label>
        <Input
          id="run-command"
          :model-value="commandLine"
          class="mt-1 font-mono"
          placeholder="e.g. python script.py"
          aria-label="Command line"
          aria-required="true"
          :aria-invalid="commandError ? 'true' : undefined"
          aria-describedby="run-command-message"
          :invalid="commandError ? 'error' : undefined"
          @update:model-value="onCommand"
          @blur="see('command')"
        />
        <p id="run-command-message" class="mt-1 text-xs text-destructive empty:hidden"><template v-if="commandTokens.error">{{ commandTokens.error }}</template><template v-else-if="commandError">Command line required</template></p>
        <PathChips
          class="mt-1.5"
          label="Targets:"
          :checks="openPaths"
          :can-mount-script="hasScript"
          @capture="capturePath"
          @add-input="openInputDialog()"
          @mount-script="setScriptPath"
        />
      </div>
    </div>

    <div v-if="executorMode === 'runtime'" class="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
      <span v-if="runtimeEdited">Edited</span>
      <Button v-if="runtimeEdited" variant="link" size="sm" class="h-auto p-0 text-xs" @click="applyRuntimeDefaults(true)">
        Reset defaults
      </Button>
    </div>

    <!-- What most runs leave as it is waits behind one line. -->
    <details class="group/more mt-4 border-t border-border-subtle pt-3" :open="envRows.length > 0 || !workdirValid" data-more>
      <summary class="flex w-fit cursor-pointer list-none items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight class="size-4 transition-transform group-open/more:rotate-90" aria-hidden="true" /> Advanced
      </summary>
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
