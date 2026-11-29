<script setup lang="ts">
// Saving the realm feature policy, shared by Admin, Features and a group's Features tab: the review,
// the answer of the node, and someone else's change that came first.
import { ref } from 'vue'
import { RefreshCw, Save, TriangleAlert } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import FeatureConsequences from '@/components/settings/FeatureConsequences.vue'
import { useFeaturePolicy } from '@/composables/useFeaturePolicy'
import { describeSetting, settingOf, type NodeView } from '@/lib/featurePolicy'
import { nodeFeature } from '@/lib/features'

defineProps<{ nodes: NodeView[] }>()

const policy = useFeaturePolicy()
const { stored, current, draft, saving, outcome, conflict, legacyCompute, groupName } = policy
const reviewing = ref(false)

function openReview() {
  if (draft.value) reviewing.value = true
  else outcome.value = { tone: 'info', title: 'Nothing to save.', text: 'No feature was changed.' }
}

async function confirm() {
  await policy.save()
  if (!saving.value) reviewing.value = false
}

function keepMine() {
  if (policy.keepMine()) reviewing.value = true
}

const label = (key: string) => nodeFeature(key)?.label ?? key
defineExpose({ openReview })
</script>

<template>
  <Notice v-if="outcome" :tone="outcome.tone" :title="outcome.title">
    <p v-if="outcome.text">{{ outcome.text }}</p>
    <Button v-if="outcome.uncertain" size="sm" variant="outline" class="mt-2" @click="policy.reread()">
      <RefreshCw class="h-3.5 w-3.5" /> Read the stored policy
    </Button>
  </Notice>

  <Dialog :open="reviewing" @update:open="(open: boolean) => (reviewing = open && !saving)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><Save class="h-4 w-4 text-primary" /> Save the feature policy</DialogTitle>
        <DialogDescription>The whole policy is replaced. A feature that is not set uses its built-in default.</DialogDescription>
      </DialogHeader>
      <FeatureConsequences :before="stored" :after="current" :nodes="nodes" :legacy-compute="legacyCompute" :group-name="groupName" after-lines />
      <DialogFooter>
        <Button variant="outline" :disabled="saving" @click="reviewing = false">Cancel</Button>
        <Button :disabled="saving" @click="confirm"><Spinner v-if="saving" class="h-3.5 w-3.5" /> Save policy</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Dialog :open="Boolean(conflict)" @update:open="(open: boolean) => !open && (conflict = null)">
    <DialogContent v-if="conflict" class="max-w-2xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><TriangleAlert class="h-4 w-4 text-primary" /> Someone saved first</DialogTitle>
        <DialogDescription>Nothing of yours was saved. Another realm admin changed the policy after you started.</DialogDescription>
      </DialogHeader>
      <div class="space-y-3 text-sm">
        <p class="text-xs font-medium text-muted-foreground">Changed meanwhile</p>
        <ul class="space-y-1 text-foreground">
          <li v-for="key in conflict.theirs" :key="key">
            <b class="font-medium">{{ label(key) }}</b>: {{ describeSetting(settingOf(conflict.base, key), key) }} to {{ describeSetting(settingOf(conflict.now, key), key) }}.<template v-if="conflict.mine.includes(key)"> You changed it too.</template>
          </li>
        </ul>
        <p class="text-xs text-muted-foreground">
          Keep yours on top: your {{ conflict.mine.length }} change{{ conflict.mine.length === 1 ? ' is' : 's are' }} applied to the stored policy, and you review and save again.
        </p>
      </div>
      <DialogFooter>
        <Button variant="outline" @click="policy.discardMine()">Discard mine</Button>
        <Button @click="keepMine">Keep mine on top</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
