<script setup lang="ts">
// About: the description, a grid of labeled facts with the group and who can read, keyword pills,
// identifiers and every other root property of the crate. A reference opens its entity in the
// page's modal.
import FactTile from '@/components/ui/FactTile.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useResizeObserver } from '@vueuse/core'
import Button from '@/components/ui/Button.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import EntityFieldList from '@/components/metadata/EntityFieldList.vue'
import ProfileSummary from '@/components/metadata/view/ProfileSummary.vue'
import PersistentIdRow from '@/components/metadata/view/PersistentIdRow.vue'
import { useAruna } from '@/composables/useAruna'
import type { DatasetViewState } from '@/composables/useDatasetView'
import { ABOUT_KEYS, aboutFacts } from '@/lib/datasetAbout'
import { crateGraph } from '@/lib/dataEntities'
import { formatClock, formatDate, formatDateTime, isHttpUrl, truncateMiddle } from '@/lib/utils'
import { AlignLeft, CalendarDays, ChevronDown, ChevronUp, Globe, HardDrive, History, Link2, ListChecks, MapPin, Scale, Tag, Upload, Users } from '@lucide/vue'

const props = defineProps<{ state: DatasetViewState }>()
const emit = defineEmits<{ (e: 'open', id: string): void; (e: 'persistent-id', address: string | null): void }>()
const { current, currentCrate, presentation, licenseLabel, loadingCrate, crateNotReady, crateError, cratePending, detailId, fetchCrate, fetchedSummary } = props.state

const { myGroups } = useAruna()

const facts = computed(() => aboutFacts(currentCrate.value))
const crateUnknown = computed(() => !crateGraph(currentCrate.value).length && Boolean(loadingCrate?.value || crateNotReady?.value || crateError?.value))
const groupId = computed(() => fetchedSummary.value?.group_id ?? '')
const group = computed(() => myGroups.value.find((entry) => entry.id === groupId.value))
const fields = computed(() => presentation.value.fields.filter((field) => !ABOUT_KEYS.has(field.key)))

// A record nobody changed says its date once.
const savedAt = computed(() => {
  const saved = fetchedSummary.value
  if (!saved) return []
  const changed = formatDateTime(saved.updated_at) !== formatDateTime(saved.created_at)
  return [{ label: 'Created', at: saved.created_at }, ...(changed ? [{ label: 'Updated', at: saved.updated_at }] : [])]
})
// "Show more" only when the description is cut off.
const description = ref<HTMLElement | null>(null)
const expanded = ref(false)
const clamped = ref(false)
function measure() {
  const el = description.value
  clamped.value = Boolean(el && el.scrollHeight > el.clientHeight + 1)
}
useResizeObserver(description, measure)
watch(() => current.value?.description, () => {
  expanded.value = false
  void nextTick(measure)
})
// Up to three places stand with the facts; more get a section of their own.
const places = computed(() => {
  const named = presentation.value.entities.filter((entity) => entity.kind === 'places')
  return named.length <= 3 ? named : []
})
</script>

<template>
  <section aria-labelledby="about-heading">
    <SectionHeading id="about-heading" title="About" :icon="AlignLeft" />
    <div class="surface p-5">
      <div v-if="current?.description" class="mb-5">
        <p ref="description" class="max-w-[90ch] whitespace-pre-line text-[15px] leading-6" :class="expanded ? '' : 'line-clamp-3'">{{ current.description }}</p>
        <Button v-if="clamped || expanded" variant="ghost" size="sm" class="mt-1 h-7 px-2" :aria-expanded="expanded" @click="expanded = !expanded">
          <component :is="expanded ? ChevronUp : ChevronDown" class="h-3.5 w-3.5" /> {{ expanded ? 'Show less' : 'Show more' }}
        </Button>
      </div>

      <dl class="mb-5 grid grid-cols-2 gap-x-4 gap-y-5 border-y border-border-subtle py-5 sm:grid-cols-3 xl:grid-cols-4">
        <FactTile :icon="Scale" label="License">
          <a v-if="current?.license && isHttpUrl(current.license)" :href="current.license" target="_blank" rel="noopener noreferrer" class="text-primary hover:underline" :title="current.license">{{ licenseLabel }}</a>
          <span v-else-if="current?.license" :title="current.license">{{ licenseLabel }}</span>
          <span v-else class="font-normal text-muted-foreground">{{ crateUnknown ? 'Unknown' : 'Not given' }}</span>
        </FactTile>
        <FactTile v-if="facts.published" :icon="Upload" label="Date published">{{ facts.published }}</FactTile>
        <FactTile v-if="facts.modified" :icon="CalendarDays" label="Date modified">{{ facts.modified }}</FactTile>
        <FactTile v-if="facts.size" :icon="HardDrive" label="Size">{{ facts.size }}</FactTile>
        <FactTile v-if="places.length" :icon="MapPin" :label="places.length === 1 ? 'Place' : 'Places'">
          <template v-for="(place, index) in places" :key="place.id"><template v-if="index">, </template><button type="button" class="text-left text-primary hover:underline" @click="emit('open', place.id)">{{ place.name }}</button></template>
        </FactTile>
        <FactTile v-if="groupId" :icon="Users" label="Group">
          <RouterLink v-if="group" :to="{ name: 'group', params: { id: groupId } }" class="text-primary hover:underline">{{ group.name }}</RouterLink>
          <span v-else :title="groupId">{{ truncateMiddle(groupId) }}</span>
        </FactTile>
        <FactTile :icon="ListChecks" label="Profile"><ProfileSummary :state="state" /></FactTile>
        <!-- Until it is known who can read the dataset, nothing is said about it. -->
        <FactTile v-if="fetchedSummary" :icon="fetchedSummary.public ? Globe : Users" label="Access" class="max-sm:[&:nth-child(odd):last-child]:col-span-2">{{ fetchedSummary.public ? 'Public' : 'Group only' }}</FactTile>
        <!-- When Aruna saved the record; the dates above are the ones the dataset names. -->
        <FactTile v-for="saved in savedAt" :key="saved.label" :icon="CalendarDays" :label="saved.label" class="max-sm:[&:nth-child(odd):last-child]:col-span-2">
          <span class="whitespace-nowrap tabular-nums" :title="formatDateTime(saved.at)">{{ formatDate(saved.at) }}<span class="max-sm:hidden">, {{ formatClock(saved.at) }}</span></span>
        </FactTile>
        <FactTile v-if="facts.version" :icon="History" label="Version">{{ facts.version }}</FactTile>
      </dl>

      <dl class="space-y-5">
        <FactTile v-if="current?.keywords.length" :icon="Tag" label="Keywords">
          <span class="mt-1 flex flex-wrap gap-1.5">
            <RouterLink
              v-for="keyword in current.keywords"
              :key="keyword"
              :to="{ name: 'datasets', query: { q: keyword } }"
              class="chip text-foreground/80 hover:border-primary/40 hover:text-foreground"
              :title="`Search datasets with ${keyword}`"
            >{{ keyword }}</RouterLink>
          </span>
        </FactTile>
        <FactTile v-if="facts.identifiers.length" :icon="Link2" :label="facts.identifiers.length === 1 ? 'Identifier' : 'Identifiers'">
          <span class="flex min-w-0 flex-col gap-1 text-sm font-normal leading-5">
            <template v-for="identifier in facts.identifiers" :key="identifier.text">
              <a v-if="identifier.href" :href="identifier.href" target="_blank" rel="noopener noreferrer" class="truncate text-primary hover:underline" :title="identifier.href">{{ identifier.text }}</a>
              <span v-else class="truncate" :title="identifier.text">{{ identifier.text }}</span>
            </template>
          </span>
        </FactTile>
        <PersistentIdRow v-if="detailId" :document-id="detailId" :is-public="fetchedSummary?.public" @active="(address: string | null) => emit('persistent-id', address)" />
        <FactTile v-if="facts.doi" :icon="Link2" label="DOI">
          <a :href="facts.doi" target="_blank" rel="noopener noreferrer" class="block truncate text-sm font-normal text-primary hover:underline">{{ facts.doi }}</a>
        </FactTile>
      </dl>

      <EntityFieldList v-if="fields.length" :fields="fields" class="mt-2.5" @jump="(id: string) => emit('open', id)" />

      <div v-if="loadingCrate && !fields.length" class="mt-4 space-y-2.5">
        <Skeleton v-for="n in 3" :key="n" class="h-3.5 w-72" />
        <p class="pt-1 text-xs text-muted-foreground">{{ cratePending[detailId] ? 'Preparing the dataset…' : 'Loading full RO-Crate…' }}</p>
      </div>
      <p v-else-if="crateNotReady" class="mt-4 flex items-center gap-3 text-xs text-muted-foreground">
        This dataset is still being prepared.
        <Button variant="outline" size="sm" @click="fetchCrate(detailId)">Retry</Button>
      </p>
      <p v-else-if="crateError" class="mt-4 text-xs text-destructive">{{ crateError }}</p>
    </div>
  </section>
</template>
