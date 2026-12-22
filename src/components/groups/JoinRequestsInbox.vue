<script setup lang="ts">
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { ref, watch } from 'vue'
import { Check, X } from '@lucide/vue'
import { useJoinRequests } from '@/composables/useJoinRequests'
import { useLocalPicker } from '@/composables/usePicker'
import { useAruna } from '@/composables/useAruna'
import { homeRealmLabel } from '@/composables/useFederation'
import { errorMessage, relativeTime } from '@/lib/utils'
import type { ApiRole, JoinRequest } from '@/lib/api'

const props = defineProps<{ groupId: string; roles: ApiRole[] }>()
const emit = defineEmits<{ (e: 'changed'): void; (e: 'count', n: number | null): void; (e: 'load-error', message: string | null): void }>()

const { listGroupJoinRequests, decideJoinRequest, busy } = useJoinRequests()
// The request being decided, until the list is read again, and the click that owns that wait.
const deciding = ref<string | null>(null)
let decideRun = 0

const { sessionEpoch, realm } = useAruna()

function requesterName(req: JoinRequest): string {
  const home = homeRealmLabel(req.user_id, realm.value.id)
  return home ? `${req.user_name ?? req.user_id} (${home})` : req.user_name ?? req.user_id
}
let loadGeneration = 0
const requests = ref<JoinRequest[]>([])
// A long inbox shows one page of requests at a time.
const pages = useLocalPicker(requests, (req) => req.request_id)
const loading = ref(false)
const loadError = ref<string | null>(null)
const decideError = ref<string | null>(null)
// One row's decision editor open at a time.
const expandedId = ref('')
const mode = ref<'approve' | 'deny'>('approve')
const selectedRoleIds = ref<string[]>([])
const denyReason = ref('')

function setCount() {
  emit('count', requests.value.length)
}

async function reload() {
  const groupId = props.groupId
  const epoch = sessionEpoch.value
  const generation = ++loadGeneration
  loading.value = true
  emit('count', null)
  loadError.value = null
  emit('load-error', null)
  try {
    const loaded = await listGroupJoinRequests(groupId)
    if (generation !== loadGeneration || groupId !== props.groupId || epoch !== sessionEpoch.value) return
    requests.value = loaded
    setCount()
  } catch (err) {
    if (generation === loadGeneration && groupId === props.groupId && epoch === sessionEpoch.value) {
      loadError.value = errorMessage(err)
      emit('load-error', loadError.value)
    }
  } finally {
    if (generation === loadGeneration) loading.value = false
  }
}

watch([() => props.groupId, () => props.roles, sessionEpoch], () => {
  requests.value = []
  expandedId.value = ''
  decideError.value = null
  deciding.value = null
  decideRun++
  void reload()
}, { immediate: true })

function startApprove(req: JoinRequest) {
  decideError.value = null
  expandedId.value = req.request_id
  mode.value = 'approve'
  // Default to the group's single "user" role, mirroring add_group_member.
  const userRole = props.roles.find((r) => r.name === 'user')
  selectedRoleIds.value = userRole ? [userRole.role_id] : []
}

function startDeny(req: JoinRequest) {
  decideError.value = null
  expandedId.value = req.request_id
  mode.value = 'deny'
  denyReason.value = ''
}

function cancel() {
  expandedId.value = ''
}

function toggleRole(roleId: string) {
  selectedRoleIds.value = selectedRoleIds.value.includes(roleId)
    ? selectedRoleIds.value.filter((id) => id !== roleId)
    : [...selectedRoleIds.value, roleId]
}

async function confirm(req: JoinRequest) {
  const groupId = props.groupId
  const epoch = sessionEpoch.value
  if (req.group_id !== groupId || deciding.value) return
  const run = ++decideRun
  const current = () => run === decideRun && groupId === props.groupId && epoch === sessionEpoch.value
  decideError.value = null
  deciding.value = req.request_id
  const input =
    mode.value === 'approve'
      ? { approve: true, role_ids: selectedRoleIds.value }
      : { approve: false, ...(denyReason.value.trim() ? { reason: denyReason.value.trim() } : {}) }
  try {
    await decideJoinRequest(groupId, req.request_id, input)
    if (!current()) return
    if (expandedId.value === req.request_id) expandedId.value = ''
    await reload()
    if (current()) emit('changed')
  } catch (err) {
    if (current()) decideError.value = errorMessage(err)
  } finally {
    if (run === decideRun) deciding.value = null
  }
}
</script>

<template>
  <div class="px-5 py-3">
    <p v-if="loading && !requests.length" class="text-xs text-muted-foreground">Loading join requests…</p>
    <p v-else-if="loadError" class="text-xs text-destructive">{{ loadError }}</p>
    <p v-else-if="!requests.length" class="text-xs text-muted-foreground">No pending join requests.</p>
    <ul v-else class="space-y-1">
      <li v-for="req in pages.items.value" :key="req.request_id" class="rounded-md border border-border">
        <div class="flex flex-wrap items-center gap-3 px-3 py-2">
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm font-medium text-foreground">{{ requesterName(req) }}</div>
            <div v-if="req.user_name" class="truncate font-mono text-xs text-muted-foreground">
              {{ req.user_id.slice(0, 8) }}
            </div>
            <p v-if="req.message" class="mt-0.5 text-xs italic text-muted-foreground">"{{ req.message }}"</p>
          </div>
          <span class="shrink-0 text-xs text-muted-foreground">{{ relativeTime(req.created_at) }}</span>
          <div class="flex shrink-0 items-center gap-1.5">
            <Button size="sm" :disabled="busy || deciding !== null" @click="startApprove(req)">
              <Check class="h-3.5 w-3.5" /> Approve
            </Button>
            <Button variant="outline" size="sm" :disabled="busy || deciding !== null" @click="startDeny(req)">
              <X class="h-3.5 w-3.5" /> Deny
            </Button>
          </div>
        </div>

        <div v-if="expandedId === req.request_id" class="border-t border-border-subtle bg-muted/20 px-3 py-3">
          <template v-if="mode === 'approve'">
            <div class="text-xs font-medium text-foreground">Assign roles</div>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <button
                v-for="role in props.roles"
                :key="role.role_id"
                type="button"
                @click="toggleRole(role.role_id)"
              >
                <Badge :variant="selectedRoleIds.includes(role.role_id) ? 'default' : 'outline'" class="cursor-pointer">
                  {{ role.name }}
                </Badge>
              </button>
            </div>
            <p v-if="!selectedRoleIds.length" class="mt-1.5 text-xs text-muted-foreground">
              Select at least one role to assign on approval.
            </p>
            <div class="mt-3 flex items-center gap-2">
              <Button
                size="sm"
                :disabled="busy || deciding !== null || !selectedRoleIds.length"
                :aria-busy="deciding === req.request_id"
                @click="confirm(req)"
              >
                <Spinner v-if="deciding === req.request_id" label="Approving the request" class="text-current" />
                Approve &amp; assign roles
              </Button>
              <Button variant="ghost" size="sm" :disabled="busy" @click="cancel">Cancel</Button>
            </div>
          </template>
          <template v-else>
            <label class="text-xs font-medium text-foreground">Reason (optional, shown to the requester)</label>
            <Input v-model="denyReason" class="mt-1" placeholder="Why is this request declined?" />
            <div class="mt-3 flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                class="text-destructive"
                :disabled="busy || deciding !== null"
                :aria-busy="deciding === req.request_id"
                @click="confirm(req)"
              >
                <Spinner v-if="deciding === req.request_id" label="Denying the request" class="text-current" />
                Deny request
              </Button>
              <Button variant="ghost" size="sm" :disabled="busy" @click="cancel">Cancel</Button>
            </div>
          </template>
          <p v-if="decideError" class="mt-2 text-xs text-destructive">{{ decideError }}</p>
        </div>
      </li>
    </ul>
    <ListPager v-if="requests.length > 10" v-model:page="pages.page.value" v-model:page-size="pages.pageSize.value" :total="requests.length" />
  </div>
</template>
