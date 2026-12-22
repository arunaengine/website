<script setup lang="ts">
// "Review" on a workflow whose start or change waits, or "Show changes" for a person who may only
// look. It reads the workflow again on its host node first, so a request decided elsewhere ends in
// the review's `meantime` answer and is never decided twice. `opening` opens it without a click.
import { computed, ref, shallowRef, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ReviewDialog from '@/components/compute/automations/ReviewDialog.vue'
import { usePersonName } from '@/components/plugins/usePlugins'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { getAutomation, type Automation } from '@/lib/api/automations'
import { ApiError } from '@/lib/api/client'
import { DECIDES, type ReviewEnd } from '@/lib/approvals/rules'
import type { Access, Features } from '@/lib/automations/rights'

const props = defineProps<{ automation: Automation; access: Access; features: Features; opening?: boolean }>()
const emit = defineEmits<{ (e: 'reviewed', outcome: ReviewEnd, answer: Automation | null): void }>()

const { userInfo } = useAruna()
const personName = usePersonName()
const names = { person: (id: string) => personName(id) }
const groupName = computed(() => userInfo.value?.groups.find((group) => group.group_id === props.automation.group_id)?.display_name ?? '')
const decides = computed(() => DECIDES.workflow(props.automation, props.access, props.features))

const subject = shallowRef<Automation | null>(null)
const shown = ref(false)
const reading = ref(false)

async function review() {
  if (reading.value) return
  const epoch = sessionEpoch.value
  reading.value = true
  let found: Automation = props.automation
  try {
    found = await getAutomation(props.automation.automation_id, await nodeClientReady(props.automation.host_node || null, epoch))
  } catch (cause) {
    // Deleted meanwhile: nothing waits. Any other failure opens the review, which says what it cannot read.
    if (cause instanceof ApiError && cause.status === 404 && epoch === sessionEpoch.value) emit('reviewed', 'meantime', null)
    if (cause instanceof ApiError && cause.status === 404) return
  } finally {
    reading.value = false
  }
  if (epoch !== sessionEpoch.value) return
  subject.value = found
  shown.value = true
}
watch(() => props.opening, (value) => void (value && review()), { immediate: true })
</script>

<template>
  <Button :variant="decides ? 'default' : 'outline'" size="sm" :disabled="reading" @click="review"><Spinner v-if="reading" class="size-3.5" /> {{ decides ? 'Review' : 'Show changes' }}</Button>
  <ReviewDialog
    v-if="subject"
    v-model:open="shown"
    :automation="subject"
    :access="access"
    :features="features"
    :group-name="groupName"
    :names="names"
    @decided="(outcome, answer) => emit('reviewed', outcome, answer)"
  />
</template>
