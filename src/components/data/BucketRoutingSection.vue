<script setup lang="ts">
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Switch from '@/components/ui/Switch.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Notice from '@/components/ui/Notice.vue'
import RoutingTargetPicker from '@/components/groups/RoutingTargetPicker.vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { Plus, Route, TriangleAlert, Trash2 } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { tenantClasses } from '@/lib/storage'
import { errorMessage } from '@/lib/utils'
import {
  ApiError,
  type GroupBackendResponse,
  type RoutingTarget,
  type StorageRoutingRule,
} from '@/lib/api'

// `nodeId`: the node whose copy the rules steer; null for this node. Each node has its own rules.
const props = defineProps<{ open: boolean; bucket: string; groupId: string | null; nodeId?: string | null }>()
/** The rules the node stores, once it answered; null when they could not be read. */
const emit = defineEmits<{ (e: 'stored', rules: StorageRoutingRule[] | null): void }>()

const { getBucketRouting, putBucketRouting, listGroupBackends, getNodeInfo, nodeInfo, saving } = useAruna()
const { writesDisabled } = useConnectivity()

const rules = ref<StorageRoutingRule[]>([])
const { page, pageSize, pageCount, shown, total, paged } = usePagedList(rules)
// Where the shown page starts, so an edit reaches the right rule.
const first = computed(() => (page.value - 1) * pageSize.value)
// The rules as the node stored them, so Save rules is offered only for a change.
const storedRules = ref('[]')
const changed = computed(() => JSON.stringify(rules.value) !== storedRules.value)
const backends = ref<GroupBackendResponse[]>([])
const backendsKnown = ref(false)
// The storage classes the rule's node offers; null while another node has not answered.
const remoteClasses = ref<string[] | null>(null)
const classes = computed(() => (props.nodeId ? (remoteClasses.value ?? []) : tenantClasses(nodeInfo.value?.services.blob?.backends)))
const warnings = ref<string[]>([])
const loading = ref(false)
const loadError = ref<string | null>(null)
const saveError = ref<string | null>(null)
const hidden = ref(false)

// The backend rejects two rules in one bucket sharing (exact, key_prefix).
const duplicate = computed(() => {
  const paths = rules.value.map((rule) => `${rule.exact}:${rule.key_prefix}`)
  return new Set(paths).size < paths.length
})
const incomplete = computed(() =>
  rules.value.some((rule) => !rule.target.backend_id && !rule.target.class),
)
// A rule names an enabled group backend or a storage class this node offers
// tenants; with neither in the group's list, a new rule has nothing to target.
const noTarget = computed(
  () =>
    backendsKnown.value
    && !backends.value.some((backend) => !backend.disabled)
    && classes.value.length === 0,
)

// The bucket and node whose rules are shown, and the unsaved rules of each one left while the tab is open.
let shownPlace = ''
const drafts = new Map<string, StorageRoutingRule[]>()
function leavePlace() {
  if (shownPlace && changed.value) drafts.set(shownPlace, rules.value)
  shownPlace = ''
  rules.value = []
  storedRules.value = '[]'
  warnings.value = []
}

let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = null
  saveError.value = null
  hidden.value = false
  remoteClasses.value = null
  const node = props.nodeId ?? null
  const place = JSON.stringify([props.bucket, node])
  try {
    const [routing, listed, info] = await Promise.all([
      getBucketRouting(props.bucket, node),
      props.groupId ? listGroupBackends(props.groupId, node).catch(() => null) : Promise.resolve(null),
      node ? getNodeInfo(node).catch(() => null) : Promise.resolve(null),
    ])
    if (seq !== loadSeq) return
    remoteClasses.value = info ? tenantClasses(info.services.blob?.backends) : null
    rules.value = drafts.get(place) ?? routing.rules
    drafts.delete(place)
    shownPlace = place
    storedRules.value = JSON.stringify(routing.rules)
    emit('stored', routing.rules)
    warnings.value = routing.warnings
    backends.value = listed?.backends ?? []
    backendsKnown.value = listed !== null
  } catch (err) {
    if (seq !== loadSeq) return
    emit('stored', null)
    if (err instanceof ApiError && (err.status === 403 || err.status === 401)) hidden.value = true
    else loadError.value = errorMessage(err)
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

watch(
  () => [props.open, props.bucket, props.nodeId],
  () => {
    leavePlace()
    if (props.open) void load()
  },
  { immediate: true },
)

function addRule() {
  if (noTarget.value) return
  rules.value = [...rules.value, { key_prefix: '', exact: false, target: {} }]
  page.value = pageCount.value
}

function removeRule(index: number) {
  rules.value = rules.value.filter((_, position) => position !== index)
}

function setTarget(index: number, target: RoutingTarget | null) {
  rules.value = rules.value.map((rule, position) =>
    position === index ? { ...rule, target: target ?? {} } : rule,
  )
}

function patchRule(index: number, patch: Partial<StorageRoutingRule>) {
  rules.value = rules.value.map((rule, position) =>
    position === index ? { ...rule, ...patch } : rule,
  )
}

async function save() {
  saveError.value = null
  const place = shownPlace
  try {
    const stored = await putBucketRouting(props.bucket, rules.value, props.nodeId ?? null)
    // The answer for a node left meanwhile is not shown for the next one.
    if (place !== shownPlace) return
    rules.value = stored.rules
    storedRules.value = JSON.stringify(stored.rules)
    emit('stored', stored.rules)
    warnings.value = stored.warnings
  } catch (err) {
    if (place === shownPlace) saveError.value = errorMessage(err)
  }
}
</script>

<template>
  <div>
    <EmptyState
      v-if="hidden"
      compact
      bare
      title="Only admins of the group that owns this bucket see its rules"
    />
    <div v-else-if="loading && !rules.length" class="p-5"><Skeleton class="h-8" /></div>
    <ErrorPanel v-else-if="loadError" :message="loadError" class="m-5" @retry="load" />
    <template v-else>
      <SettingRow v-if="!rules.length" label="Upload rules" :icon="Route">
        None
        <template #action><Button variant="outline" size="sm" :disabled="noTarget" @click="addRule"><Plus class="h-3.5 w-3.5" /> Add rule</Button></template>
      </SettingRow>
      <ul v-else class="divide-y divide-border-subtle">
        <li v-for="(rule, position) in shown" :key="first + position" class="flex flex-wrap items-center gap-3 px-5 py-3">
          <Input
            :model-value="rule.key_prefix"
            class="h-9 min-w-[10rem] flex-1 font-mono text-xs"
            :placeholder="rule.exact ? 'reads/sample.fastq' : 'raw/ (empty matches everything)'"
            :aria-label="`${rule.exact ? 'File' : 'Folder'} of rule ${first + position + 1}`"
            @update:model-value="(v: string | number) => patchRule(first + position, { key_prefix: String(v) })"
          />
          <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Switch
              :checked="rule.exact"
              :aria-label="`Rule ${first + position + 1} is for one file only`"
              @update:checked="(v: boolean) => patchRule(first + position, { exact: v })"
            />
            One file
          </label>
          <div class="min-w-[12rem] flex-1">
            <RoutingTargetPicker
              :model-value="rule.target.backend_id || rule.target.class ? rule.target : null"
              :backends="backends"
              :classes="classes"
              :aria-label="`Target of rule ${first + position + 1}`"
              @update:model-value="(v: RoutingTarget | null) => setTarget(first + position, v)"
            />
          </div>
          <Button variant="ghost" size="icon-sm" :aria-label="`Remove rule ${first + position + 1}`" @click="removeRule(first + position)">
            <Trash2 class="h-3.5 w-3.5" />
          </Button>
        </li>
      </ul>
      <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" class="border-t border-border-subtle" />

      <div class="space-y-2 px-5 pb-4 empty:hidden">
        <p v-if="noTarget" class="text-xs text-muted-foreground">
          Add a storage backend on the
          <RouterLink
            v-if="props.groupId"
            :to="{ name: 'group', params: { id: props.groupId }, query: { tab: 'storage' } }"
            class="font-medium text-primary hover:underline"
          >
            group Storage tab
          </RouterLink>
          <span v-else>group Storage tab</span>
          first.
        </p>
        <p v-if="writesDisabled" class="text-xs text-muted-foreground">{{ OFFLINE_WRITE_HINT }}</p>
        <p v-if="duplicate" class="text-xs text-destructive">Two rules cover the same folder or file; the node rejects that.</p>
        <p v-if="incomplete" class="text-xs text-destructive">Every rule needs a target.</p>
        <p v-if="saveError" class="text-xs text-destructive">{{ saveError }}</p>
        <Notice v-for="warning in warnings" :key="warning" tone="warning" class="flex items-start gap-2" :icon="false">
          <TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{{ warning }}</span>
        </Notice>
      </div>

      <div v-if="rules.length || changed" class="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-5 py-3">
        <Button v-if="rules.length" variant="outline" size="sm" class="mr-auto" :disabled="noTarget" @click="addRule"><Plus class="h-3.5 w-3.5" /> Add rule</Button>
        <Button
          size="sm"
          :disabled="saving || writesDisabled || duplicate || incomplete || !changed"
          :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
          @click="save"
        >
          {{ saving ? 'Saving…' : 'Save rules' }}
        </Button>
      </div>
    </template>
  </div>
</template>
