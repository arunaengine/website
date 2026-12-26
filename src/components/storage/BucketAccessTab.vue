<script setup lang="ts">
// Who may read this bucket: the group that owns it, then everyone's read rules inside it, from the
// group's "public" role, and the whole bucket in one step.
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import PublicAccessDialog from '@/components/data/PublicAccessDialog.vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import Button from '@/components/ui/Button.vue'
import GroupMark from '@/components/groups/GroupMark.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { usePagedList } from '@/composables/usePagedList'
import { usePublicAccess } from '@/composables/usePublicAccess'
import { memberCount } from '@/composables/aruna/groups'
import { outerRules, rulesInBucket, targetLabel, type PublicRule, type PublicTarget } from '@/lib/publicAccess'
import { errorMessage, formatNumber } from '@/lib/utils'
import { Globe, Users } from '@lucide/vue'

const props = defineProps<{ bucket: string; groupId: string | null; nodeId: string | null }>()

const access = usePublicAccess(computed(() => props.groupId))
const publicRules = computed(() => rulesInBucket(access.role.value, access.root(props.nodeId), props.bucket))
const outer = computed(() => outerRules(access.roles.value, access.root(props.nodeId), props.bucket))
const ruleCount = computed(() => publicRules.value.length + outer.value.length)
const { page, pageSize, shown, total, paged } = usePagedList(publicRules)
// People with a role of the group; a node that hides the members gives none.
const people = computed(() => memberCount(access.detail.value?.roles) ?? 0)
const bucketPublic = computed(() => [...publicRules.value, ...outer.value].some((entry) => entry.target.kind === 'bucket'))
const bucketTarget = computed<PublicTarget>(() => ({ kind: 'bucket', bucket: props.bucket, key: '' }))
const publicOpen = ref(false)
const removingRule = ref<string | null>(null)
const removeError = ref<string | null>(null)

async function removeRule(entry: PublicRule) {
  removingRule.value = entry.rule
  removeError.value = null
  try {
    await access.revokeRule(entry.rule)
  } catch (err) {
    removeError.value = errorMessage(err)
  } finally {
    removingRule.value = null
  }
}
</script>

<template>
  <section aria-label="Access">
    <div class="surface divide-y divide-border-subtle">
      <SettingRow v-if="groupId" :label="access.groupName.value || 'Group'">
        <template #icon><GroupMark :id="groupId" :name="access.groupName.value || 'Group'" size="sm" /></template>
        <span class="text-foreground">By role</span>
        <span v-if="people">{{ formatNumber(people) }} {{ people === 1 ? 'member' : 'members' }}</span>
        <template #action>
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="{ name: 'group', params: { id: groupId }, query: { tab: 'members' } }"><Users class="size-3.5" /> Members</RouterLink>
          </Button>
        </template>
      </SettingRow>
      <SettingRow label="Everyone" :icon="Globe" :tone="ruleCount ? 'warn' : undefined">
        <Skeleton v-if="access.loading.value && !access.detail.value" class="h-3.5 w-32" />
        <template v-else-if="access.error.value">The group's roles could not be loaded: {{ access.error.value }}</template>
        <span v-else-if="ruleCount" class="text-status-warn">{{ ruleCount }} public {{ ruleCount === 1 ? 'rule' : 'rules' }}, readable without signing in</span>
        <span v-else class="text-foreground">No access</span>
        <template v-if="access.canManage.value" #action>
          <Button variant="outline" size="sm" @click="publicOpen = true"><Globe class="size-3.5" /> {{ bucketPublic ? 'Manage public access' : 'Make bucket public' }}</Button>
        </template>
      </SettingRow>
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
      <ul v-if="outer.length" class="divide-y divide-border-subtle" data-outer-rules>
        <li v-for="entry in outer" :key="`${entry.role} ${entry.rule}`" class="flex items-center gap-3 py-3 pl-16 pr-5">
          <span class="min-w-0 flex-1 break-all text-sm">Everyone can read {{ targetLabel(entry.target) }} through the group role {{ entry.role }}</span>
          <Button v-if="groupId" variant="outline" size="sm" class="shrink-0" as-child>
            <RouterLink :to="{ name: 'group', params: { id: groupId }, query: { tab: 'roles' } }">Roles</RouterLink>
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
