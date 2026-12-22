<script setup lang="ts">
// The image a run starts and the command line inside it.
import { computed, ref } from 'vue'
import Input from '@/components/ui/Input.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import PathChips from '@/components/compute/run/PathChips.vue'
import AiMark from '@/components/compute/run/AiMark.vue'
import { injectCustomRun } from '@/composables/useCustomRun'

const {
  image, commandLine, commandTokens, imageValid, commandValid, commandPaths, hasScript,
  markTouched, capturePath, setScriptPath, openInputDialog, hasAi, clearAi,
} = injectCustomRun()

// Paths that something covers say nothing new; only the open ones show, each with what would cover it.
const openPaths = computed(() => commandPaths.value.filter((check) => check.fix))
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
</script>

<template>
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
</template>
