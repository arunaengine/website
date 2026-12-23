<script setup lang="ts">
// Where the files of a linked bucket are, with Change opening its Edit in the group Storage tab.
// A bucket with one linked folder also says where every other upload goes.
import { toRef } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import FactTile from '@/components/ui/FactTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { useLinkedStorage } from '@/composables/useLinkedStorage'
import { shownPattern } from '@/lib/bucketNaming'
import { formatNumber, urlSegments } from '@/lib/utils'
import { FileInput, Folder, HardDrive, Pencil, Upload } from '@lucide/vue'

const props = defineProps<{ bucket: string; groupId: string | null }>()
const route = useRoute()
const { lines, rest } = useLinkedStorage(toRef(props, 'bucket'), toRef(props, 'groupId'))
</script>

<template>
  <section v-for="{ link, storage, place, stores } in lines" :key="link.import_id" class="lg:col-span-2" data-testid="link-note">
    <SectionHeading title="Storage location" :icon="HardDrive">
      <template #actions>
        <Button as-child variant="outline" size="sm">
          <RouterLink :to="{ name: 'group', params: { id: groupId! }, query: { tab: 'storage', link: link.import_id } }"><Pencil class="size-3.5" /> Change storage</RouterLink>
        </Button>
      </template>
    </SectionHeading>
    <dl class="surface grid grid-cols-2 gap-x-4 gap-y-5 p-5" :class="rest ? 'xl:grid-cols-4' : 'sm:grid-cols-3'">
      <FactTile v-if="link.key_prefix" :icon="Folder" label="Linked folder"><span class="break-all font-mono text-[13px]">{{ link.key_prefix }}</span></FactTile>
      <FactTile :icon="HardDrive" label="Storage">
        {{ storage }}
        <RouterLink v-if="stores > 1" :to="{ query: { ...route.query, tab: 'storage' } }" class="block text-xs font-normal leading-[18px] text-primary hover:underline">{{ formatNumber(stores) }} S3 buckets</RouterLink>
        <span v-else class="block font-mono text-xs font-normal leading-[18px] text-muted-foreground [overflow-wrap:anywhere]"><template v-for="(part, index) in urlSegments(place)" :key="index"><wbr v-if="index" />{{ part }}</template></span>
      </FactTile>
      <FactTile :icon="FileInput" label="Upload names"><template v-if="shownPattern(link.write_pattern) === '{name}'">As uploaded</template><span v-else class="break-all font-mono text-[13px]">{{ shownPattern(link.write_pattern) }}</span></FactTile>
      <FactTile v-if="rest" :icon="Upload" label="Other uploads">
        {{ rest.place }}
        <span class="block text-xs font-normal leading-[18px] text-muted-foreground">{{ rest.source }}</span>
      </FactTile>
    </dl>
  </section>
</template>
