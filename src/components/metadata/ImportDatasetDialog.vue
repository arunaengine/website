<script setup lang="ts">
// One entry point for new datasets from elsewhere: an RO-Crate archive or a
// repository record. Each source keeps its own flow and state while switching
// and while the dialog is closed.
import IconTile from '@/components/ui/IconTile.vue'
import { computed, ref, watch } from 'vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import CrateImportPanel from '@/components/metadata/CrateImportPanel.vue'
import RepositoryImportPanel from '@/components/metadata/RepositoryImportPanel.vue'
import RealmImportPanel from '@/components/federation/RealmImportPanel.vue'
import { useRepositoryKinds } from '@/composables/useRepository'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { FileArchive, Globe, Import, BookMarked } from '@lucide/vue'

type Source = 'archive' | 'repository' | 'realm'

const open = defineModel<boolean>('open', { required: true })

// The repository card hides only once the node said no kind can import.
const { kinds } = useRepositoryKinds()
const { shown } = usePortalFeatures()
const repositoryAvailable = computed(
  () => shown('repositories') && (kinds.value === null || kinds.value.some((kind) => kind.capabilities.import)),
)

const sources = computed(() => [
  { value: 'archive' as const, icon: FileArchive, title: 'RO-Crate archive', text: 'Local file' },
  ...(repositoryAvailable.value
    ? [{ value: 'repository' as const, icon: BookMarked, title: 'Repository', text: 'Zenodo and others' }]
    : []),
  { value: 'realm' as const, icon: Globe, title: 'Another realm', text: 'Sign-in required' },
])
const source = ref<Source>('archive')
// The dialog content unmounts when closed; the panels then wait outside the page. In the page, a
// panel with a live note would be hidden from screen readers when the dialog opens, and stay so.
const panelHost = ref<HTMLElement | null>(null)
const parked = typeof document === 'undefined' ? null : document.createElement('div')
watch(repositoryAvailable, (available) => {
  if (!available) source.value = 'archive'
})
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="flex max-h-[88vh] max-w-2xl flex-col">
      <DialogHeader>
        <DialogTitle :icon="Import">Import dataset</DialogTitle>
        <DialogDescription class="sr-only">Choose where the dataset comes from.</DialogDescription>
      </DialogHeader>
      <div role="radiogroup" aria-label="Source" class="grid gap-3 sm:grid-cols-3">
        <button
          v-for="entry in sources"
          :key="entry.value"
          type="button"
          role="radio"
          :aria-checked="source === entry.value"
          class="flex flex-col items-start rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :class="source === entry.value ? 'surface surface-chosen' : 'surface hover:border-primary/50'"
          @click="source = entry.value"
        >
          <span class="flex w-full items-start justify-between">
            <IconTile :icon="entry.icon" size="sm" />
            <input type="radio" :checked="source === entry.value" tabindex="-1" aria-hidden="true" class="pointer-events-none" />
          </span>
          <span class="mt-3 block text-sm font-medium text-foreground">{{ entry.title }}</span>
          <span class="mt-1 block text-xs text-muted-foreground">{{ entry.text }}</span>
        </button>
      </div>
      <div ref="panelHost" class="flex min-h-0 flex-1 flex-col" />
    </DialogContent>
  </Dialog>
  <Teleport :to="panelHost ?? parked" :disabled="!panelHost && !parked">
    <CrateImportPanel v-show="source === 'archive'" :active="open && source === 'archive'" @close="open = false" />
    <RepositoryImportPanel
      v-if="repositoryAvailable"
      v-show="source === 'repository'"
      :active="open && source === 'repository'"
      @close="open = false"
    />
    <RealmImportPanel v-show="source === 'realm'" :active="open && source === 'realm'" @close="open = false" />
  </Teleport>
</template>
