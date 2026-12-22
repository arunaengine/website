<script setup lang="ts">
// Settings, Appearance, Features: a person hides parts of the portal they do not use. Hiding only
// hides what is on for their group; a feature that is off there has no switch and says why.
import { computed, ref, type Component } from 'vue'
import { Info, RefreshCw, SlidersHorizontal } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Switch from '@/components/ui/Switch.vue'
import FeatureList from '@/components/settings/FeatureList.vue'
import { useAruna } from '@/composables/useAruna'
import { useFeatureNodes } from '@/composables/useFeatureNodes'
import { activeGroupId } from '@/composables/useGroupSelection'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import type { FeatureState } from '@/lib/api'
import { endWords, groupSentence, reasonWords } from '@/lib/featurePolicy'
import { FEATURE_GROUPS, featureAvailable, featureInfo, featureVerb, type FeatureInfo } from '@/lib/features'

const { userInfo, myGroups } = useAruna()
const { hidden, olderHidden, setHidden } = usePortalFeatures()
const nodes = useFeatureNodes(() => activeGroupId.value || null)
const why = ref<FeatureInfo | null>(null)
const groupName = computed(() => myGroups.value.find((group) => group.id === activeGroupId.value)?.name ?? null)

// Features this deployment does not serve have nothing to switch.
const groups = FEATURE_GROUPS.map((group) => ({
  ...group,
  features: group.features.filter((info) => featureAvailable(info.key)),
})).filter((group) => group.features.length)

const unknownNodes = computed(() =>
  nodes.list.value.filter((node) => !node.answer || Object.values(node.answer.features).some((state) => state.state === 'unknown')).map((node) => node.name),
)

const cells = (info: FeatureInfo) => nodes.cells(info.node)
/** Off for the group where nodes answered, and on nowhere. */
const offByNodes = (info: FeatureInfo) => cells(info).some((cell) => cell?.state === 'off') && !cells(info).some((cell) => cell?.state === 'on')
/** An older portal switch hides it from members while the policy sets nothing for it. */
const olderOff = (info: FeatureInfo) => !offByNodes(info) && olderHidden(info.key) && !hidden(info.key)
const offHere = (info: FeatureInfo) => offByNodes(info) || olderOff(info)

// Nodes that are not known are named once above the list, so a row speaks of the nodes that answered.
function differ(info: FeatureInfo): string {
  const known = cells(info).map((cell, index) => ({ cell, name: nodes.list.value[index]?.name ?? '' })).filter(({ cell }) => cell && cell.state !== 'unknown')
  if (offHere(info) || !known.length) return ''
  const sentence = groupSentence(known.map(({ cell }) => cell), known.map(({ name }) => name))
  if (sentence === 'On everywhere') return ''
  const rest = sentence.replace(/^On, /, '')
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}

function offWords(info: FeatureInfo): string {
  if (olderOff(info)) return 'Off by an older portal switch'
  return groupSentence(cells(info)).replace(' until a realm admin turns it on', ' until turned on')
}

/** Where the setting comes from: the group's own setting or the realm's. */
function source(info: FeatureInfo): string {
  return cells(info).some((cell) => cell?.reason === 'group') && groupName.value ? `On for ${groupName.value}` : 'Realm default'
}

const whyCells = computed<(FeatureState | null)[]>(() => (why.value ? cells(why.value) : []))
const sameEverywhere = computed(() => {
  const [first] = whyCells.value
  return Boolean(first) && first!.reason !== 'node'
    && whyCells.value.every((cell) => cell?.state === first!.state && cell?.reason === first!.reason && cell?.dependency === first!.dependency)
})
</script>

<template>
  <section aria-labelledby="features-heading">
    <SectionHeading id="features-heading" title="My features" :icon="SlidersHorizontal" :level="3" />
    <Notice v-if="unknownNodes.length" tone="warning" class="mb-3" :title="`${unknownNodes.join(', ')}: not known right now.`">
      <p>The node cannot read the realm settings or did not answer. What it has on is not known.</p>
      <Button v-if="nodes.silent.value.length" size="sm" variant="outline" class="mt-2" @click="nodes.retry()"><RefreshCw class="h-3.5 w-3.5" /> Ask again</Button>
    </Notice>
    <FeatureList class="surface" :groups="groups" @open="(info) => (why = info)">
      <template #state="{ info }">
        <span v-if="offHere(info)" class="text-muted-foreground">{{ offWords(info) }}</span>
        <span v-if="differ(info)" class="text-status-warn">{{ differ(info) }}</span>
        <template v-if="!offHere(info)">
          <Button v-if="hidden(info.key)" variant="link" size="sm" class="h-auto px-0 text-[13px] leading-[18px]" :disabled="!userInfo" @click="setHidden(info.key, false)">
            {{ source(info) === 'Realm default' ? 'Use realm default' : 'Use group setting' }}
          </Button>
          <!-- Most follow the realm; only a setting of the group is worth a word. -->
          <span v-else-if="source(info) !== 'Realm default'" class="text-muted-foreground">{{ source(info) }}</span>
        </template>
      </template>
      <template #control="{ info }">
        <IconButton v-if="offHere(info)" :label="`Why ${info.label} ${featureVerb(info)} off`" @click="why = info"><Info class="size-4" /></IconButton>
        <Switch v-else :checked="!hidden(info.key)" :disabled="!userInfo" :aria-label="info.label" @update:checked="(shown: boolean) => setHidden(info.key, !shown)" />
      </template>
    </FeatureList>

    <Dialog :open="Boolean(why)" @update:open="(open: boolean) => !open && (why = null)">
      <DialogContent v-if="why" :class="sameEverywhere || olderOff(why) ? 'max-w-md' : 'max-w-2xl'">
        <DialogHeader>
          <DialogTitle :icon="(why.icon as Component)">{{ offHere(why) ? `${why.label} ${featureVerb(why)} off` : why.label }}</DialogTitle>
          <DialogDescription :class="why.description || why.needs ? '' : 'sr-only'">{{ [why.description, why.needs && `Needs ${featureInfo(why.needs)?.label}.`].filter(Boolean).join(' ') || why.label }}</DialogDescription>
        </DialogHeader>
        <p v-if="olderOff(why)" class="text-sm text-foreground">A realm admin hid {{ why.label }} from members with an older portal switch. Ask a realm admin to turn {{ featureVerb(why) === 'are' ? 'them' : 'it' }} on.</p>
        <p v-else-if="sameEverywhere" class="text-sm text-foreground">{{ reasonWords(why, whyCells[0]!, nodes.list.value[0]?.name ?? 'This node', groupName) }}</p>
        <div v-else class="space-y-1 text-sm">
          <div v-for="(node, index) in nodes.list.value" :key="node.id" class="grid gap-x-4 md:grid-cols-[minmax(9rem,12rem)_minmax(0,1fr)]">
            <span class="font-medium text-foreground">{{ node.name }}</span>
            <span class="text-muted-foreground">{{ endWords(whyCells[index] ?? null) }}</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  </section>
</template>
