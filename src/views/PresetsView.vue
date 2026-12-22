<script setup lang="ts">
// Presets: the values the dataset editor offers ready made. The portal ships them built in, the
// same for every group; saved people, organizations and places are not offered by the node yet.
import PageHeader from '@/components/dashboard/PageHeader.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { VALUE_PRESETS } from '@/lib/crate/editor'
import { Scale } from '@lucide/vue'

const TYPE_LABELS: Record<string, string> = { license: 'License' }
const rows = Object.entries(VALUE_PRESETS).flatMap(([property, presets]) =>
  presets.map((preset) => ({ ...preset, type: TYPE_LABELS[property] ?? property })),
)
</script>

<template>
  <div>
    <PageHeader title="Presets" :crumbs="[{ label: 'Presets' }]" :docs="{ topic: 'datasets' }" />
    <div class="w-full space-y-4 px-4 py-6 sm:px-6">
      <div class="surface overflow-hidden">
        <table class="data-table data-table-stack table-fixed">
          <thead>
            <tr>
              <th class="w-2/5 pl-5">Name</th>
              <th class="w-32">Type</th>
              <th class="w-32">Scope</th>
              <th class="pr-5">Address</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.value">
              <td class="pl-5"><span class="flex items-center gap-3 font-medium"><IconTile :icon="Scale" size="sm" />{{ row.label }}</span></td>
              <td data-label="Type">{{ row.type }}</td>
              <td data-label="Scope">Built in</td>
              <td data-label="Address" class="pr-5 max-sm:col-span-2"><a :href="row.value" target="_blank" rel="noopener noreferrer" class="block truncate text-primary hover:underline" :title="row.value">{{ row.value }}</a></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
