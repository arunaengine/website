<script setup lang="ts">
// What the node's builder is and the libraries it ships, as the node's applet settings say.
import { computed, ref } from 'vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import ListPager from '@/components/ui/ListPager.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import KindTile from '@/components/compute/KindTile.vue'
import type { AppletSettings } from '@/lib/api/applets'
import { truncateMiddle } from '@/lib/utils'
import { Hammer, Package } from '@lucide/vue'

const props = defineProps<{ building: NonNullable<AppletSettings['building']> }>()

const about = computed<Detail[]>(() => [
  { label: 'Backend', value: props.building.backend, mono: true },
  { key: 'image', label: 'Image', value: props.building.image, mono: true },
  { label: 'Package installs', value: props.building.mirror ? "Through the operator's registry mirror" : 'Offline, from the catalog only' },
  { label: 'Network and credentials', value: 'None during a build' },
])
const page = ref(1)
const pageSize = ref(10)
const rows = computed(() => props.building.catalogue.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
</script>

<template>
  <section data-applet-builder>
    <SectionHeading title="Builder" :icon="Hammer" />
    <div class="surface p-5">
      <DetailList :items="about">
        <template #image><span :title="building.image">{{ truncateMiddle(building.image, 34, 10) }}</span></template>
      </DetailList>
    </div>
  </section>
  <section>
    <SectionHeading title="Library catalog" :icon="Package" :count="String(building.catalogue.length)" />
    <div class="surface overflow-hidden">
      <p class="px-5 pt-4 text-xs text-muted-foreground">Libraries the builder ships. Use them first. Other packages may be added and show on the approval card.</p>
      <div class="overflow-x-auto">
        <table class="data-table">
          <thead>
            <tr>
              <th class="hidden w-12 pl-5 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th>
              <th class="pl-5">Package</th>
              <th>Version</th>
              <th class="hidden md:table-cell">Role</th>
              <th>License</th>
              <th class="hidden lg:table-cell">License checked in</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in rows" :key="entry.name">
              <td class="hidden w-12 pl-5 pr-0 sm:table-cell"><KindTile :icon="Package" label="Package" /></td>
              <td class="pl-5 font-mono text-[12.5px]">{{ entry.name }}</td>
              <td class="whitespace-nowrap font-mono text-[12.5px]">{{ entry.version }}</td>
              <td class="hidden text-[13px] md:table-cell">{{ entry.role }}</td>
              <td class="whitespace-nowrap text-[13px]">{{ entry.license }}</td>
              <td class="hidden whitespace-nowrap font-mono text-[12.5px] lg:table-cell" :title="entry.license_source ?? undefined">{{ entry.license_source ? truncateMiddle(entry.license_source, 14, 10) : 'Not stated' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <ListPager v-if="building.catalogue.length > 10" :page="page" :page-size="pageSize" :total="building.catalogue.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
    </div>
  </section>
</template>
