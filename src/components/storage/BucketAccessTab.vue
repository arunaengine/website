<script setup lang="ts">
// Who may read this bucket: the group that owns it, then everyone's read rules inside it, from the
// group's "public" role, and the whole bucket in one step.
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import PublicAccessDialog from '@/components/data/PublicAccessDialog.vue'
import Button from '@/components/ui/Button.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { usePagedList } from '@/composables/usePagedList'
import { usePublicAccess } from '@/composables/usePublicAccess'
import { rulesInBucket, targetLabel, type PublicRule, type PublicTarget } from '@/lib/publicAccess'
import { errorMessage } from '@/lib/utils'
import { Globe, Users } from '@lucide/vue'

const props = defineProps<{ bucket: string; groupId: string | null; nodeId: string | null }>()

const access = usePublicAccess(computed(() => props.groupId))
const publicRules = computed(() => rulesInBucket(access.role.value, access.root(props.nodeId), props.bucket))
const { page, pageSize, shown, total, paged } = usePagedList(publicRules)
const bucketPublic = computed(() => publicRules.value.some((entry) => entry.target.kind === 'bucket'))
const bucketTarget = computed<PublicTarget>(() => ({ kind: 'bucket', bucket: props.bucket, key: '' }))
const publicOpen = ref(false)
const removingRule = ref<string | null>(null)
const removeError = ref<string | null>(null)

async function removeRule(entry: PublicRule) {
  removingRule.value = entry.rule
  removeError.value = null
  try {
    await access.revoke(props.nodeId, [entry.target])
  } catch (err) {
    removeError.value = errorMessage(err)
  } finally {
    removingRule.value = null
  }
}
</script>

<template>
  <section>
    <SectionHeading title="Access" :icon="Users">
      <template #actions><DocsLink button topic="data-and-deletion" section="Public access" /></template>
    </SectionHeading>
    <div class="surface divide-y divide-border-subtle">
      <div v-if="groupId" class="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4">
        <IconTile :icon="Users" size="sm" />
        <div class="min-w-0 flex-1">
          <p class="break-words text-sm font-medium text-foreground">{{ access.groupName.value || 'Group' }}</p>
          <p class="text-[13px] leading-[18px] text-muted-foreground">Members, each by their role</p>
        </div>
        <Button variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: 'group', params: { id: groupId }, query: { tab: 'members' } }">Members</RouterLink>
        </Button>
      </div>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4">
        <IconTile :icon="Globe" :tone="publicRules.length ? 'warn' : undefined" size="sm" />
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium text-foreground">Everyone</p>
          <Skeleton v-if="access.loading.value && !access.detail.value" class="mt-1 h-3.5 w-32" />
          <p v-else-if="access.error.value" class="text-[13px] leading-[18px] text-muted-foreground">
            The group's roles could not be loaded: {{ access.error.value }}
          </p>
          <p v-else class="text-[13px] leading-[18px]" :class="publicRules.length ? 'text-status-warn' : 'text-muted-foreground'">
            {{ publicRules.length ? `${publicRules.length} public ${publicRules.length === 1 ? 'rule' : 'rules'}, readable without signing in` : 'No public rules' }}
          </p>
        </div>
        <Button v-if="access.canManage.value" variant="outline" size="sm" @click="publicOpen = true">{{ bucketPublic ? 'Manage public access' : 'Make bucket public' }}</Button>
      </div>
      <ul v-if="publicRules.length" class="divide-y divide-border-subtle">
        <li v-for="entry in shown" :key="entry.rule" class="flex items-center gap-3 py-3 pl-16 pr-5">
          <span class="min-w-0 flex-1 break-all text-sm">Everyone can read {{ targetLabel(entry.target) }}</span>
          <Button
            v-if="access.canManage.value"
            variant="outline"
            size="sm"
            class="shrink-0"
            :disabled="removingRule !== null"
            @click="removeRule(entry)"
          >
            {{ removingRule === entry.rule ? 'Removing…' : 'Remove' }}
          </Button>
        </li>
      </ul>
      <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" />
      <p v-if="removeError" class="px-5 py-3 text-xs text-destructive">{{ removeError }}</p>
    </div>
    <PublicAccessDialog
      v-model:open="publicOpen"
      :access="access"
      :node-id="nodeId"
      :targets="[bucketTarget]"
    />
  </section>
</template>
