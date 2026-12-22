<script setup lang="ts">
// Settings, Access: the NFS mounts and enrolled computers of one node. Each node keeps its own,
// so the person picks the node; every change goes to that node and is sent once.
import { computed, ref, watch } from 'vue'
import { ArchiveRestore, Ban, Eye, EyeOff, HardDrive, KeyRound, Monitor, MoreHorizontal, Plus, RotateCw, SquareTerminal, Trash2 } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import StatusMark from '@/components/ui/StatusMark.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import EnrollDialog from '@/components/mounts/EnrollDialog.vue'
import MountDialog from '@/components/mounts/MountDialog.vue'
import NfsSteps from '@/components/mounts/NfsSteps.vue'
import RetainedDialog from '@/components/mounts/RetainedDialog.vue'
import { useListNodes } from '@/components/settings/nodeLists'
import { useAruna } from '@/composables/useAruna'
import { deleteMount, listHosts, listMounts, readAll, revokeHost, type NfsHost, type NfsMount, type S3CredentialSummary } from '@/lib/api'
import { listDeviceCredentials } from '@/lib/deviceApi'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { refusal, serverName, type MountTarget } from '@/lib/mounts/rules'
import { formatDate, truncateMiddle } from '@/lib/utils'
import { keyNames } from '@/lib/keyNames'

const props = defineProps<{ refreshRevision?: number }>()
const { currentUser, userInfo } = useAruna()
const listNodes = useListNodes()
const nodeId = ref('')
// "This computer" and "This node" stand inside a sentence; the name of a node keeps its spelling.
const inSentence = computed(() => node.value?.label.replace(/^This /, 'this '))
const nodeOptions = computed(() => listNodes.value.map((node) => ({ value: node.nodeId, label: node.label })))
watch(listNodes, (nodes) => {
  if (!nodes.some((node) => node.nodeId === nodeId.value)) nodeId.value = nodes.find((node) => node.local)?.nodeId ?? nodes[0]?.nodeId ?? ''
}, { immediate: true })
const node = computed(() => listNodes.value.find((entry) => entry.nodeId === nodeId.value) ?? null)
const server = computed(() => (node.value ? serverName(node.value.client.baseUrl ?? '', window.location.origin) : ''))

const mounts = ref<NfsMount[] | null>(null)
const hosts = ref<NfsHost[] | null>(null)
const keys = ref<S3CredentialSummary[] | null>(null)
// Names given to keys in this browser; the node keeps none. Read again whenever the keys change.
const names = computed(() => {
  void keys.value
  return keyNames()
})
const error = ref<string | null>(null)
let reads = 0

async function load(): Promise<void> {
  const mine = ++reads
  mounts.value = null
  hosts.value = null
  keys.value = null
  error.value = null
  const at = node.value
  if (!at || !currentUser.value) return
  try {
    const [mountList, hostList, keyList] = await Promise.all([
      readAll((cursor) => listMounts(at.client, cursor)),
      readAll((cursor) => listHosts(at.client, cursor)),
      listDeviceCredentials({ baseUrl: at.client.baseUrl ?? '', token: at.client.token }),
    ])
    if (mine !== reads) return
    mounts.value = mountList
    hosts.value = hostList
    keys.value = keyList
  } catch (cause) {
    if (mine === reads) error.value = refusal(cause)
  }
}
watch([() => node.value?.client.baseUrl, () => currentUser.value?.id], () => void load(), { immediate: true })
watch(() => props.refreshRevision, () => void load())

/** Ready, or why the node refuses every request of the mount. */
function stateOf(mount: NfsMount): { ready: boolean; label: string; why?: string } {
  const host = hosts.value?.find((entry) => entry.host_id === mount.host_id)
  if (!host) return { ready: false, label: 'Unknown', why: 'Its computer is not in the list.' }
  if (host.revoked_at_ms) return { ready: false, label: 'Computer revoked', why: `Its computer was revoked on ${formatDate(new Date(host.revoked_at_ms))}. Delete this mount.` }
  const key = keys.value?.find((entry) => entry.access_key_id === mount.access_key)
  if (!key) return { ready: false, label: 'Key deleted', why: `The key ${mount.access_key} no longer exists. The node refuses every request of this mount.` }
  if (key.status === 'revoked') return { ready: false, label: 'Key revoked', why: 'The key was revoked. The node refuses every request of this mount.' }
  if (key.status === 'expired' || (key.expires_at && Date.parse(key.expires_at) <= Date.now())) return { ready: false, label: 'Key expired', why: 'The key expired. The node refuses every request of this mount.' }
  return { ready: true, label: 'Ready' }
}
const kindOf = (mount: NfsMount) => (mount.kind === 'job_inputs' ? 'System job inputs' : mount.kind === 'folder' ? 'Folder' : 'Whole bucket')
const targetOf = (mount: NfsMount) => (mount.kind === 'job_inputs' ? `Run inputs ${mount.job_id}` : `${mount.bucket}${mount.prefix ? `/${mount.prefix}` : ''}`)

const isBucketAdmin = (groupId: string) => {
  const group = userInfo.value?.groups.find((entry) => entry.group_id === groupId)
  return Boolean(group && ownRolesWrite(group.roles, `/${userInfo.value?.realm.realm_id ?? ''}/g/${groupId}/admin/**`))
}

const mountPage = ref(1)
const mountSize = ref(10)
const mountRows = computed(() => (mounts.value ?? []).slice((mountPage.value - 1) * mountSize.value, mountPage.value * mountSize.value))

const showRevoked = ref(false)
const revokedCount = computed(() => (hosts.value ?? []).filter((host) => host.revoked_at_ms).length)
const shownHosts = computed(() => (hosts.value ?? []).filter((host) => showRevoked.value || !host.revoked_at_ms))
const hostPage = ref(1)
const hostSize = ref(10)
const hostRows = computed(() => shownHosts.value.slice((hostPage.value - 1) * hostSize.value, hostPage.value * hostSize.value))
const mountCount = (host: NfsHost) => (mounts.value ?? []).filter((mount) => mount.host_id === host.host_id).length

// Dialogs of the section.
const mountOpen = ref(false)
const stepsOf = ref<NfsMount | null>(null)
const retainedOf = ref<MountTarget | null>(null)
const retainedOpen = ref(false)
function openRetained(target: MountTarget): void {
  mountOpen.value = false
  retainedOf.value = target
  retainedOpen.value = true
}
function retainedFor(mount: NfsMount): MountTarget {
  return { bucket: mount.bucket ?? '', nodeId: node.value?.local ? null : nodeId.value, groupId: mount.group_id, prefix: '', distributed: false, locked: false }
}
const enrollOpen = ref(false)
const rotating = ref<NfsHost | null>(null)
const userId = computed(() => currentUser.value?.id ?? '')

// Delete and revoke: asked first, sent once; a lost answer reads the list again.
const removing = ref<NfsMount | null>(null)
const revoking = ref<NfsHost | null>(null)
const changeBusy = ref(false)
const changeError = ref<string | null>(null)
async function change(work: () => Promise<void>, close: () => void): Promise<void> {
  changeBusy.value = true
  changeError.value = null
  try {
    await work()
    close()
    await load()
  } catch (cause) {
    changeError.value = refusal(cause, { 404: 'It is already gone. Read the list again.', 409: 'Another change ran at the same time. Read the list again.' })
  } finally {
    changeBusy.value = false
  }
}
const removeMount = () => change(() => deleteMount(removing.value!.mount_id, node.value!.client), () => (removing.value = null))
const revokeComputer = () => change(() => revokeHost(revoking.value!.host_id, node.value!.client), () => (revoking.value = null))
</script>

<template>
  <div class="space-y-8">
    <section aria-labelledby="file-mounts-heading">
      <SectionHeading id="file-mounts-heading" title="File server mounts" :icon="HardDrive" :level="3" info="Buckets and folders mounted on your computers over NFS. Each node keeps its own mounts and computers.">
        <template #actions>
          <Select v-if="nodeOptions.length > 1" v-model="nodeId" :options="nodeOptions" label="Node" aria-label="Node" class="h-8 w-auto text-xs" />
          <Button variant="outline" size="sm" :disabled="!currentUser" @click="mountOpen = true"><HardDrive class="h-3.5 w-3.5" /> Mount a bucket</Button>
        </template>
      </SectionHeading>
      <div class="surface overflow-hidden">
        <p v-if="!currentUser" class="px-5 py-6 text-xs text-muted-foreground">Sign in to see your mounts.</p>
        <Notice v-else-if="error" tone="error" class="m-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>{{ node?.label }} did not answer: {{ error }} Its mounts and computers are unknown.</span>
            <Button variant="outline" size="sm" @click="load"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
          </div>
        </Notice>
        <template v-else>
          <div class="relative min-w-0 overflow-x-auto">
            <table class="data-table data-table-stack min-w-max">
              <thead>
                <tr>
                  <th class="px-5 py-2 text-left font-semibold">Folder</th>
                  <th class="px-5 py-2 text-left font-semibold">Computer</th>
                  <th class="px-5 py-2 text-left font-semibold">S3 key</th>
                  <th class="px-5 py-2 text-left font-semibold">State</th>
                  <th class="px-5 py-2"><span class="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="mount in mountRows" :key="mount.mount_id" class="border-t border-border-subtle">
                  <td data-label="Folder" class="px-5 py-2.5">
                    <p class="font-mono text-xs text-foreground">{{ targetOf(mount) }}</p>
                    <p class="text-xs text-muted-foreground">{{ kindOf(mount) }}, {{ mount.read_only ? 'read only' : 'read and write' }}</p>
                  </td>
                  <td data-label="Computer" class="px-5 py-2.5 font-mono text-xs text-muted-foreground" :title="mount.host_id">{{ truncateMiddle(mount.host_id, 6, 4) }}</td>
                  <td v-if="names[mount.access_key]" data-label="S3 key" class="px-5 py-2.5 text-xs text-foreground" :title="mount.access_key">
                    {{ names[mount.access_key] }}<span class="block font-mono text-muted-foreground">{{ truncateMiddle(mount.access_key, 6, 4) }}</span>
                  </td>
                  <td v-else data-label="S3 key" class="px-5 py-2.5 font-mono text-xs text-muted-foreground">{{ mount.access_key }}</td>
                  <td data-label="State" class="px-5 py-2.5 text-xs" :title="stateOf(mount).why">
                    <span v-if="stateOf(mount).ready" class="inline-flex items-center gap-1.5"><StatusMark label="Ready" size="sm" />Ready</span>
                    <StatusPill v-else :state="stateOf(mount).label" tone="attention" />
                  </td>
                  <td class="px-5 py-2.5">
                    <div class="flex justify-end gap-1">
                      <IconButton v-if="stateOf(mount).ready" label="Show the mount steps" @click="stepsOf = mount"><SquareTerminal class="h-4 w-4" /></IconButton>
                      <DropdownMenu>
                        <DropdownMenuTrigger as-child>
                          <IconButton :label="`Actions for ${targetOf(mount)}`"><MoreHorizontal class="h-4 w-4" /></IconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem v-if="stateOf(mount).ready" @click="stepsOf = mount"><SquareTerminal class="h-3.5 w-3.5" /> Show the mount steps</DropdownMenuItem>
                          <DropdownMenuItem v-if="mount.bucket && isBucketAdmin(mount.group_id)" @click="openRetained(retainedFor(mount))"><ArchiveRestore class="h-3.5 w-3.5" /> Retained writes of {{ mount.bucket }}</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem class="text-destructive" @click="removing = mount"><Trash2 class="h-3.5 w-3.5" /> Delete</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </td>
                </tr>
                <tr v-if="!mountRows.length">
                  <td colspan="5" class="px-5 py-6 text-center text-xs text-muted-foreground">{{ mounts ? `No mounts on ${inSentence}.` : 'Reading mounts…' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <ListPager v-if="(mounts?.length ?? 0) > 10" v-model:page="mountPage" v-model:page-size="mountSize" :total="mounts!.length" class="border-t border-border-subtle" />
        </template>
      </div>
    </section>

    <section v-if="currentUser && !error" aria-labelledby="computers-heading">
      <SectionHeading id="computers-heading" title="Enrolled computers" :icon="Monitor" :level="3" :info="`Linux computers that may mount from ${node?.label} over NFS. Each proves its key with a client certificate.`">
        <template #actions>
          <Button v-if="revokedCount" variant="outline" size="sm" @click="showRevoked = !showRevoked">
            <component :is="showRevoked ? EyeOff : Eye" class="h-3.5 w-3.5" /> {{ showRevoked ? 'Hide revoked' : `Show revoked (${revokedCount})` }}
          </Button>
          <Button variant="outline" size="sm" :disabled="!node" @click="enrollOpen = true"><Plus class="h-3.5 w-3.5" /> Enroll a computer</Button>
        </template>
      </SectionHeading>
      <p class="-mt-1 mb-3 text-xs text-muted-foreground">Computers that may mount buckets as folders. A computer with Aruna Desktop stands under Devices.</p>
      <div class="surface overflow-hidden">
        <div class="relative min-w-0 overflow-x-auto">
          <table class="data-table data-table-stack min-w-max">
            <thead>
              <tr>
                <th class="px-5 py-2 text-left font-semibold">Computer</th>
                <th class="px-5 py-2 text-left font-semibold">Key fingerprint</th>
                <th class="px-5 py-2 text-left font-semibold">Networks</th>
                <th class="px-5 py-2 text-right font-semibold">Mounts</th>
                <th class="px-5 py-2 text-left font-semibold">Enrolled</th>
                <th class="px-5 py-2 text-left font-semibold">State</th>
                <th class="px-5 py-2"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="host in hostRows" :key="host.host_id" class="border-t border-border-subtle">
                <td data-label="Computer" class="px-5 py-2.5">
                  <p class="font-mono text-xs text-foreground" :title="host.host_id">{{ truncateMiddle(host.host_id, 6, 4) }}</p>
                  <p v-if="host.worker_pool" class="text-xs text-muted-foreground">Worker pool</p>
                </td>
                <td data-label="Key fingerprint" class="px-5 py-2.5 font-mono text-xs text-muted-foreground" :title="host.fingerprints.join(', ')">
                  {{ truncateMiddle(host.fingerprints[0] ?? '', 8, 6) }}<span v-if="host.fingerprints.length > 1" class="block font-sans">and {{ host.fingerprints.length - 1 }} more</span>
                </td>
                <td data-label="Networks" class="px-5 py-2.5 text-xs text-muted-foreground">{{ host.allowed_networks.join(', ') || 'No network' }}</td>
                <td data-label="Mounts" class="px-5 py-2.5 text-right text-xs max-sm:text-left tabular-nums text-muted-foreground">{{ mountCount(host) }}</td>
                <td data-label="Enrolled" class="px-5 py-2.5 text-xs text-muted-foreground">{{ formatDate(new Date(host.created_at_ms)) }}</td>
                <td data-label="State" class="px-5 py-2.5 text-xs">
                  <StatusPill v-if="host.revoked_at_ms" state="Revoked" tone="attention" />
                  <span v-else class="inline-flex items-center gap-1.5"><StatusMark label="Active" size="sm" />Active</span>
                </td>
                <td class="px-5 py-2.5">
                  <div v-if="!host.revoked_at_ms" class="flex justify-end">
                    <DropdownMenu>
                      <DropdownMenuTrigger as-child>
                        <IconButton :label="`Actions for computer ${host.host_id}`"><MoreHorizontal class="h-4 w-4" /></IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem @click="rotating = host"><KeyRound class="h-3.5 w-3.5" /> Change its key</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem class="text-destructive" @click="revoking = host"><Ban class="h-3.5 w-3.5" /> Revoke</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </td>
              </tr>
              <tr v-if="!hostRows.length">
                <td colspan="7" class="px-5 py-6 text-center text-xs text-muted-foreground">{{ hosts ? `No computer is enrolled on ${inSentence}.` : 'Reading computers…' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <ListPager v-if="shownHosts.length > 10" v-model:page="hostPage" v-model:page-size="hostSize" :total="shownHosts.length" class="border-t border-border-subtle" />
      </div>
    </section>

    <Dialog :open="Boolean(stepsOf)" @update:open="(value: boolean) => { if (!value) stepsOf = null }">
      <DialogContent class="max-w-2xl">
        <DialogHeader><DialogTitle class="flex items-center gap-2"><SquareTerminal class="h-4 w-4 text-primary" /> Mount {{ stepsOf ? targetOf(stepsOf) : '' }}</DialogTitle></DialogHeader>
        <NfsSteps v-if="stepsOf" :server="server" :mount="stepsOf" />
        <DialogFooter><Button @click="stepsOf = null">Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog
      :open="Boolean(removing)"
      title="Delete this mount"
      :description="removing ? `${targetOf(removing)} on computer ${truncateMiddle(removing.host_id, 6, 4)}. The computer can no longer reach it.` : ''"
      confirm-label="Delete"
      :busy="changeBusy"
      :error="changeError"
      @update:open="(value: boolean) => { if (!value && !changeBusy) { removing = null; changeError = null } }"
      @confirm="removeMount"
    />
    <ConfirmDialog
      :open="Boolean(revoking)"
      title="Revoke this computer"
      :description="revoking ? `Computer ${truncateMiddle(revoking.host_id, 6, 4)} on ${node?.label}. Every connection and mount of it stops at once.` : ''"
      confirm-label="Revoke"
      :busy="changeBusy"
      :error="changeError"
      @update:open="(value: boolean) => { if (!value && !changeBusy) { revoking = null; changeError = null } }"
      @confirm="revokeComputer"
    />
    <MountDialog v-model:open="mountOpen" :target="null" @retained="openRetained" @update:open="(value: boolean) => { if (!value) void load() }" />
    <RetainedDialog v-model:open="retainedOpen" :target="retainedOf" />
    <EnrollDialog v-model:open="enrollOpen" :node="node" :user-id="userId" @done="load" />
    <EnrollDialog :open="Boolean(rotating)" :node="node" :user-id="userId" :host="rotating" @update:open="(value: boolean) => { if (!value) rotating = null }" @done="load" />
  </div>
</template>
