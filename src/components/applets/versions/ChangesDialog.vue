<script setup lang="ts">
// What approving one version would change against the version that serves now, read from the node's
// diff on the applet's host node. It decides nothing; the review does.
import { computed, ref, shallowRef, watch } from 'vue'
import { GitCompare } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useStartNames } from '@/components/compute/starts/names'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { appletRefusal, getVersionDiff, type Applet, type VersionDiff } from '@/lib/api/applets'
import { diffSections } from '@/lib/applets/changes'
import { refusalText } from '@/lib/applets/refusals'
import { reviewWarnings } from '@/lib/applets/review'
import ChangeList from './ChangeList.vue'

const props = defineProps<{ open: boolean; applet: Applet; version: number }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const { names } = useStartNames()
const diff = shallowRef<VersionDiff | null>(null)
const error = ref<string | null>(null)
let generation = 0

async function read() {
  const id = ++generation
  const epoch = sessionEpoch.value
  diff.value = null
  error.value = null
  try {
    const answer = await getVersionDiff(props.applet.applet_id, props.version, await nodeClientReady(props.applet.host_node, epoch))
    if (id === generation && epoch === sessionEpoch.value) diff.value = answer
  } catch (cause) {
    if (id !== generation) return
    const refused = appletRefusal(cause)
    error.value = refused ? refusalText(refused, 'version') : 'The node that hosts this applet did not answer. What changes is not known right now.'
  }
}
watch(() => [props.open, props.version], () => {
  if (props.open) void read()
  else generation++
}, { immediate: true })

const sections = computed(() => (diff.value ? diffSections(diff.value, names) : []))
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-3xl" data-version-diff>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><GitCompare class="size-4 shrink-0" aria-hidden="true" />{{ applet.name }}, version {{ version }}</DialogTitle>
        <DialogDescription>What approving this version would change against what serves now.</DialogDescription>
      </DialogHeader>
      <Notice v-if="error" tone="error">{{ error }}</Notice>
      <ChangeList v-else-if="diff" :sections="sections" :warnings="reviewWarnings(diff)" />
      <p v-else class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner class="size-3.5" /> Reading the changes</p>
      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Close</Button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
