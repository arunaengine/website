<script setup lang="ts">
// "Mount as folder": a bucket or folder on the person's computer or for Jupyter, over SMB or NFS of
// the node that holds the bucket, or with aruna-cli over its HTTPS tunnel. Direct SMB needs only a
// key; NFS binds an enrolled computer through a key. Every call goes to the bucket's node.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ArchiveRestore, ChevronDown, HardDrive, Plus, RotateCw } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Spinner from '@/components/ui/Spinner.vue'
import CreateKeyDialog from '@/components/desktop/CreateKeyDialog.vue'
import CommandBox from '@/components/mounts/CommandBox.vue'
import EnrollDialog from '@/components/mounts/EnrollDialog.vue'
import JupyterSteps from '@/components/mounts/JupyterSteps.vue'
import MountStep from '@/components/mounts/MountStep.vue'
import NfsSteps from '@/components/mounts/NfsSteps.vue'
import TunnelSteps from '@/components/mounts/TunnelSteps.vue'
import { useListNodes } from '@/components/settings/nodeLists'
import { featureInEffect, featureLoad, loadFeatures, reloadFeatures } from '@/composables/aruna/effectiveFeatures'
import { useAllBuckets } from '@/composables/useAllBuckets'
import { distinctHolders } from '@/composables/useBucketCount'
import { useAruna } from '@/composables/useAruna'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { activeGroupId } from '@/composables/useGroupSelection'
import { writesInGroup } from '@/composables/useWorkflowCatalog'
import { ApiError, createMount, getBucketDistribution, getBucketEncryption, listHosts, listMounts, readAll, smbTunnelEnabled, type NfsHost, type NfsMount, type S3CredentialSummary } from '@/lib/api'
import { createDeviceCredential, listDeviceCredentials } from '@/lib/deviceApi'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { smbLines, type System } from '@/lib/mounts/commands'
import {
  autoKeyBlock,
  badNetwork,
  blocker,
  bucketKeys,
  keyText,
  mountAccess,
  parseMode,
  pathAccess,
  PLACES,
  probePath,
  refusal,
  rememberPlace,
  serverName,
  splitNetworks,
  startPlace,
  tunnelAddress,
  wayOf,
  type MountTarget,
  type Place,
} from '@/lib/mounts/rules'
import { formatDate, truncateMiddle } from '@/lib/utils'
import { keyNames } from '@/lib/keyNames'

const props = defineProps<{ open: boolean; target: MountTarget | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'retained', target: MountTarget): void }>()

const { userInfo, myGroups, currentUser, sessionEpoch } = useAruna()
const listNodes = useListNodes()
const { shown } = usePortalFeatures()
const storage = typeof window === 'undefined' ? undefined : window.localStorage

// Without a bucket from the page, the person picks one of the current group's buckets.
const picking = computed(() => !props.target)
const picked = ref('')
const pickedPrefix = ref('')
const pickQuery = ref('')
const pickGroup = computed(() => activeGroupId.value)
const pickerOn = computed(() => props.open && picking.value)
const all = useAllBuckets(pickQuery, pickGroup, pickerOn)
// The picker offers every bucket of the group, so it reads on while the nodes hold more.
watch([pickerOn, all.more, all.loading], ([on, more, loading]) => {
  if (on && more && !loading) void all.loadMore()
})
// One choice per bucket and node, and one per distributed bucket: a name that repeats says where
// it is. SMB and NFS refuse a distributed bucket once it is chosen; Cloud Files on Windows mounts it.
const pickKey = (hit: { node_id: string; group_id: string; bucket: string; set_id?: string | null }) =>
  hit.set_id ? `set|${hit.set_id}` : `${hit.node_id}|${hit.group_id}|${hit.bucket}`
const isLocal = (nodeId: string) => listNodes.value.some((entry) => entry.local && entry.nodeId === nodeId)
const mountable = computed(() => distinctHolders(all.hits.value, isLocal))
function holderLabel(hit: { node_id: string; set_id?: string | null }): string {
  if (!hit.set_id) return listNodes.value.find((entry) => entry.nodeId === hit.node_id)?.label ?? hit.node_id
  return `${new Set(all.hits.value.filter((other) => other.set_id === hit.set_id).map((other) => other.node_id)).size} nodes`
}
const pickOptions = computed(() => mountable.value.map((hit) => {
  const repeated = mountable.value.some((other) => other.bucket === hit.bucket && pickKey(other) !== pickKey(hit))
  return { value: pickKey(hit), label: repeated ? `${hit.bucket} on ${holderLabel(hit)}` : hit.bucket }
}))

const target = computed<MountTarget | null>(() => {
  if (props.target) return props.target
  const hit = mountable.value.find((entry) => pickKey(entry) === picked.value)
  if (!hit) return null
  const local = listNodes.value.find((node) => node.local)
  return { bucket: hit.bucket, nodeId: hit.node_id === local?.nodeId ? null : hit.node_id, groupId: hit.group_id, prefix: pickedPrefix.value.trim(), distributed: Boolean(hit.set_id), locked: false }
})
const node = computed(() => {
  const id = target.value?.nodeId
  return (id ? listNodes.value.find((entry) => entry.nodeId === id) : listNodes.value.find((entry) => entry.local)) ?? null
})
const nodeName = computed(() => node.value?.label ?? 'its node')
const group = computed(() => userInfo.value?.groups.find((entry) => entry.group_id === target.value?.groupId) ?? null)
const groupName = computed(() => myGroups.value.find((entry) => entry.id === target.value?.groupId)?.name ?? 'this group')
const groupWrites = computed(() => Boolean(group.value && writesInGroup(group.value.roles)))
const bucketAdmin = computed(() => Boolean(group.value && ownRolesWrite(group.value.roles, `/${userInfo.value?.realm.realm_id ?? ''}/g/${group.value.group_id}/admin`)))
// The node that holds the bucket says whether it is spread over several nodes; the page may not know yet.
const spread = ref(false)
const spreadBucket = computed(() => Boolean(target.value?.distributed || spread.value))
const facts = computed(() =>
  target.value ? { name: target.value.bucket, distributed: spreadBucket.value, locked: target.value.locked, reachable: Boolean(node.value), nodeName: nodeName.value } : null,
)
// Only SMB and NFS need a bucket kept on one node; Cloud Files on Windows mounts a spread one too.
const why = computed(() =>
  facts.value ? blocker(facts.value, system.value === 'windows' && Boolean(cliApi.value && node.value?.nodeId)) : null,
)
const server = computed(() => (node.value ? serverName(node.value.client.baseUrl ?? '', window.location.origin) : ''))

const place = ref<Place>('windows')
watch(place, (value) => rememberPlace(storage, value))
const system = computed<System | null>(() => (place.value === 'jupyter' ? null : place.value))
const way = computed(() => (system.value ? wayOf(system.value) : null))
// aruna-cli works from any network, so it comes first where the node takes the tunnel. The probe
// stands on its own: a failed read of keys or computers never hides its answer. Cloud Files on
// Windows reads S3 and needs no tunnel, so Windows has aruna-cli either way.
const tunnel = ref<'checking' | 'on' | 'off' | 'failed' | null>(null)
const method = ref<'tunnel' | 'direct'>('tunnel')
const cliApi = computed(() => (node.value ? tunnelAddress(node.value.client.baseUrl ?? '', window.location.origin) : null))
const tunnelShown = computed(() => Boolean(cliApi.value && node.value?.nodeId) && (tunnel.value === 'on' || system.value === 'windows'))
const viaTunnel = computed(() => tunnelShown.value && (method.value === 'tunnel' || spreadBucket.value))
const methods = computed(() => [{ value: 'tunnel', label: 'aruna-cli over HTTPS' }, { value: 'direct', label: way.value === 'smb' ? 'Direct SMB' : 'Direct NFS' }])

// The keys and computers of the bucket's node, read for each opening and bucket.
const keys = ref<S3CredentialSummary[] | null>(null)
const hosts = ref<NfsHost[] | null>(null)
const loadError = ref<string | null>(null)
// Keys and computers are read apart, so one that fails or waits never holds back the other.
const keyError = ref<string | null>(null)
const hostError = ref<string | null>(null)
// Whether the bucket is kept on this node alone; the automatic mount waits for the answer.
const distribution = ref<'pending' | 'single' | 'spread' | 'failed'>('pending')
// The file servers write to no bucket the vault locks, also not while a key holder has it unlocked.
const vaultLock = ref<'pending' | 'locked' | 'open' | 'unknown'>('pending')
// One read per opening, account, node address, bucket, folder and group; a newer one aborts it.
let reads = 0
let controller: AbortController | null = null
const current = (mine: number, epoch: number, signal: AbortSignal) => mine === reads && epoch === sessionEpoch.value && !signal.aborted
async function load(): Promise<void> {
  const mine = ++reads
  controller?.abort()
  controller = null
  keys.value = null
  hosts.value = null
  loadError.value = null
  keyError.value = null
  hostError.value = null
  spread.value = false
  distribution.value = 'pending'
  vaultLock.value = 'pending'
  tunnel.value = null
  const at = node.value
  // A spread bucket still reads on: Cloud Files may serve it once Windows is chosen.
  if (!props.open || !target.value || !facts.value || blocker(facts.value, true) || !at) return
  const ours = new AbortController()
  controller = ours
  const signal = ours.signal
  const epoch = sessionEpoch.value
  const groupId = target.value.groupId
  void probe(at, mine, epoch, signal)
  if (at.nodeId) void loadFeatures(groupId, at.nodeId)
  const locks = getBucketEncryption(target.value.bucket, at.client, signal).then(
    (status): 'locked' | 'open' => (status.mode === 'vault_locked' ? 'locked' : 'open'),
    (): 'unknown' => 'unknown',
  )
  try {
    const distributed = await getBucketDistribution(target.value.bucket, at.client, signal).then(
      () => true,
      (cause: unknown) => (cause instanceof ApiError && cause.status === 404 ? false : Promise.reject(cause)),
    )
    if (!current(mine, epoch, signal)) return
    if (distributed) {
      spread.value = true
      distribution.value = 'spread'
      return
    }
    const locked = await locks
    if (!current(mine, epoch, signal)) return
    vaultLock.value = locked
    distribution.value = 'single'
  } catch (cause) {
    if (!current(mine, epoch, signal)) return
    loadError.value = refusal(cause)
    distribution.value = 'failed'
    return
  }
  void readKeys(at, groupId, mine, epoch, signal)
  void readHosts(at, mine, epoch, signal)
}

async function readKeys(at: NonNullable<typeof node.value>, groupId: string, mine: number, epoch: number, signal: AbortSignal): Promise<void> {
  try {
    const list = await listDeviceCredentials({ baseUrl: at.client.baseUrl ?? '', token: at.client.token })
    if (!current(mine, epoch, signal)) return
    keys.value = bucketKeys(list, groupId, Date.now())
    if (!keys.value.some((key) => key.access_key_id === keyId.value)) keyId.value = keys.value[0]?.access_key_id ?? ''
  } catch (cause) {
    if (current(mine, epoch, signal)) keyError.value = refusal(cause)
  }
}

async function readHosts(at: NonNullable<typeof node.value>, mine: number, epoch: number, signal: AbortSignal): Promise<void> {
  try {
    const list = await readAll((cursor) => listHosts(at.client, cursor, signal))
    if (!current(mine, epoch, signal)) return
    hosts.value = list.filter((host) => !host.revoked_at_ms)
    if (!hosts.value.some((host) => host.host_id === hostId.value)) hostId.value = hosts.value[0]?.host_id ?? ''
  } catch (cause) {
    if (current(mine, epoch, signal)) hostError.value = refusal(cause)
  }
}

async function probe(at: NonNullable<typeof node.value>, mine: number, epoch: number, signal: AbortSignal): Promise<void> {
  tunnel.value = 'checking'
  try {
    const on = await smbTunnelEnabled(at.client, signal)
    if (current(mine, epoch, signal)) tunnel.value = on ? 'on' : 'off'
  } catch {
    if (current(mine, epoch, signal)) tunnel.value = 'failed'
  }
}
function probeAgain(): void {
  if (node.value && controller) void probe(node.value, reads, sessionEpoch.value, controller.signal)
}
onBeforeUnmount(() => {
  reads++
  controller?.abort()
})

const keyId = ref('')
const hostId = ref('')
const key = computed(() => keys.value?.find((entry) => entry.access_key_id === keyId.value) ?? null)
const lockedAccess = computed(() => {
  if (vaultLock.value === 'locked') return { readOnly: true, reason: `The vault locks ${target.value?.bucket}, so the file server only reads it.` }
  if (vaultLock.value === 'unknown') return { readOnly: true, reason: `Whether the vault locks ${target.value?.bucket} could not be read, so it mounts read only.` }
  return null
})
const access = computed(() => lockedAccess.value ?? mountAccess(groupWrites.value, groupName.value, key.value))
const wantReadOnly = ref(false)
const readOnly = computed(() => access.value.readOnly || wantReadOnly.value)
// The CLI issues its own temporary key for the folder, so the person's rights on the folder count.
const folderAccess = computed(() => {
  const at = target.value
  const realmId = userInfo.value?.realm.realm_id
  if (!at || !group.value || !realmId || !node.value?.nodeId) return 'unknown' as const
  return pathAccess(group.value.roles, probePath(realmId, at.groupId, node.value.nodeId, at.bucket, at.prefix))
})
// Writing needs WRITE confirmed on the folder; rights this page cannot read mount read only.
const tunnelAccess = computed(() => {
  // On Linux and macOS the tunnel leads to the file server; Cloud Files on Windows writes over S3.
  if (lockedAccess.value && system.value !== 'windows') return lockedAccess.value
  if (folderAccess.value === 'write') return { readOnly: false, reason: null }
  if (folderAccess.value === 'unknown') return { readOnly: true, reason: `Your rights on this folder of ${groupName.value} are not known here, so it mounts read only.` }
  return { readOnly: true, reason: `You may only read this folder of ${groupName.value}.` }
})
const keysFeature = computed(() => (target.value && node.value?.nodeId ? featureInEffect('s3-keys', target.value.groupId, node.value.nodeId) : 'unknown'))
// Keys may be made here only where the node and group have S3 keys on; an older node does not say.
const keysLoad = computed(() => (target.value && node.value?.nodeId ? featureLoad(target.value.groupId, node.value.nodeId) : 'idle'))
const keysOffered = computed(() => Boolean(shown('s3-keys') && createKey.value && (keysFeature.value === 'on' || keysLoad.value === 'absent')))
// The steps show once what decides them is read, so a command never shows and then goes away.
// Without the tunnel only Cloud Files remains, and it needs neither the key policy nor keys.
const tunnelSettled = computed(() => distribution.value === 'single'
  && (tunnel.value !== 'on' || (['ready', 'failed', 'absent'].includes(keysLoad.value) && (keys.value !== null || keyError.value !== null))))
// Cloud Files on Windows waits only for the bucket; SMB joins it once its own facts are read.
const cloudReady = computed(() => system.value === 'windows' && (distribution.value === 'single' || distribution.value === 'spread'))
const stepsReady = computed(() => tunnelSettled.value || cloudReady.value)
const smbPending = computed(() => !spreadBucket.value && (tunnel.value === 'checking' || (tunnel.value === 'on' && !tunnelSettled.value)))
const autoBlocked = computed(() =>
  target.value
    ? autoKeyBlock({ keys: keysFeature.value, legacy: keysLoad.value === 'absent', access: folderAccess.value, bucket: target.value.bucket, prefix: target.value.prefix, groupName: groupName.value, nodeName: nodeName.value })
    : null,
)
function policyAgain(): void {
  if (target.value && node.value?.nodeId) void reloadFeatures(target.value.groupId, node.value.nodeId)
}
const more = ref(false)
const networks = ref('')
const uid = ref('1000')
const gid = ref('1000')
const mode = ref('')
const modeShown = computed(() => mode.value || (readOnly.value ? '0555' : '0755'))

// A key's secret is shown once, here, right after the node made it; closing the dialog forgets it.
const fresh = ref<{ accessKeyId: string; secret: string } | null>(null)
const keyOpen = ref(false)
const enrollOpen = ref(false)
// A new key and its secret belong to the account, node and group it was made in. Each creation keeps
// its own context by key ID, so overlapping ones never mix; a late answer after a change is dropped.
const keyContext = () => JSON.stringify([sessionEpoch.value, node.value?.nodeId, node.value?.client.baseUrl, target.value?.groupId])
const madeKeys = new Map<string, { context: string; groupId: string }>()
const createKey = computed(() => {
  const at = node.value
  if (!at) return undefined
  return async (groupId: string, seconds: number) => {
    const context = keyContext()
    const answer = await createDeviceCredential({ group_id: groupId, expires_in_seconds: seconds }, { baseUrl: at.client.baseUrl ?? '', token: at.client.token })
    madeKeys.set(answer.access_key_id, { context, groupId })
    return answer
  }
})
async function onKey(made: { accessKeyId: string; secret: string }): Promise<void> {
  const sent = madeKeys.get(made.accessKeyId)
  madeKeys.delete(made.accessKeyId)
  if (!sent || sent.context !== keyContext()) return
  fresh.value = { accessKeyId: made.accessKeyId, secret: made.secret }
  if (sent.groupId === target.value?.groupId) keyId.value = made.accessKeyId
  await load()
}
async function onEnrolled(host: NfsHost): Promise<void> {
  hostId.value = host.host_id
  await load()
}

const created = ref<NfsMount | null>(null)
const busy = ref(false)
const createError = ref<string | null>(null)
const unconfirmed = ref<ReturnType<typeof mountRequest> | null>(null)

watch(
  [() => props.open, () => target.value?.bucket, () => node.value?.nodeId, () => target.value?.prefix, () => target.value?.groupId, () => node.value?.client.baseUrl, sessionEpoch] as const,
  ([open, , nodeId, , groupId, baseUrl, epoch], before) => {
    // A secret is shown only for the account, node and group it was made in.
    if (before && (before[2] !== nodeId || before[4] !== groupId || before[5] !== baseUrl || before[6] !== epoch)) {
      fresh.value = null
      madeKeys.clear()
    }
    // Another account or node never keeps the key or computer chosen for the one before.
    if (before && (before[2] !== nodeId || before[5] !== baseUrl || before[6] !== epoch)) {
      keyId.value = ''
      hostId.value = ''
    }
    if (open && !before?.[0]) {
      place.value = startPlace(storage, navigator.userAgent)
      picked.value = ''
      pickedPrefix.value = ''
      fresh.value = null
      more.value = false
      networks.value = ''
      mode.value = ''
      wantReadOnly.value = false
      method.value = 'tunnel'
    }
    if (!open) fresh.value = null
    busy.value = false
    created.value = null
    createError.value = null
    unconfirmed.value = null
    void load()
  },
  { immediate: true },
)

const smb = computed(() =>
  system.value && system.value !== 'linux' && target.value && keyId.value ? smbLines(system.value, server.value, target.value.bucket, keyId.value, target.value.prefix) : null,
)

function mountRequest() {
  const t = target.value!
  return {
    host_id: hostId.value,
    access_key: keyId.value,
    group_id: t.groupId,
    bucket: t.bucket,
    ...(t.prefix ? { prefix: t.prefix } : {}),
    read_only: readOnly.value,
    allowed_networks: splitNetworks(networks.value),
    display_uid: Number(uid.value),
    display_gid: Number(gid.value),
    mode: parseMode(modeShown.value) ?? -1,
  }
}

async function create(): Promise<void> {
  const at = node.value
  if (!at || !target.value || busy.value || !chosenListed.value) return
  const request = mountRequest()
  if (badNetwork(request.allowed_networks)) return void (createError.value = `${badNetwork(request.allowed_networks)} is no network in CIDR notation, such as 10.20.0.0/16.`)
  if (![request.display_uid, request.display_gid].every((id) => Number.isInteger(id) && id >= 0)) return void (createError.value = 'File owner and group IDs are whole numbers.')
  if (request.mode < 0) return void (createError.value = 'Permission bits are three or four octal digits, such as 0755.')
  const mine = reads
  busy.value = true
  createError.value = null
  unconfirmed.value = null
  try {
    const mount = await createMount(request, at.client)
    if (mine === reads) created.value = mount
  } catch (cause) {
    if (mine !== reads) return
    if (cause instanceof ApiError) createError.value = refusal(cause, { 404: 'The computer or the bucket is gone. Read the lists again.', 403: 'The node refused: the key must be yours, of this node, and allowed to list this folder.' })
    else unconfirmed.value = request
  } finally {
    if (mine === reads) busy.value = false
  }
}

// After a lost answer the node's list tells whether the mount exists; it is never sent again by itself.
// The node's clock and this one may differ, so the newest mount with everything that was sent counts.
async function readAgain(): Promise<void> {
  const at = node.value
  const sent = unconfirmed.value
  if (!at || !sent || !target.value) return
  const mine = reads
  const epoch = sessionEpoch.value
  const folder = (prefix?: string | null) => (prefix ?? '').replace(/^\/+|\/+$/g, '')
  const settings = (mount: Pick<NfsMount, 'read_only' | 'allowed_networks' | 'display_uid' | 'display_gid' | 'mode'>) =>
    JSON.stringify([mount.read_only, [...mount.allowed_networks].sort(), mount.display_uid, mount.display_gid, mount.mode])
  busy.value = true
  createError.value = null
  try {
    const list = await readAll((cursor) => listMounts(at.client, cursor))
    if (mine !== reads || epoch !== sessionEpoch.value) return
    const near = list.filter((mount) => mount.host_id === sent.host_id && mount.access_key === sent.access_key && mount.bucket === sent.bucket && folder(mount.prefix) === folder(sent.prefix))
    const matches = near.filter((mount) => settings(mount) === settings(sent))
    const found = matches.reduce<NfsMount | null>((newest, mount) => (!newest || mount.created_at_ms > newest.created_at_ms ? mount : newest), null)
    if (!found && near.length) {
      createError.value = 'The node lists this folder only with other settings, so the new mount is still not confirmed. Settings, Access lists every mount.'
      return
    }
    if (found) created.value = found
    else createError.value = 'The node lists no such mount. Nothing was created, so you can create it now.'
    unconfirmed.value = null
  } catch (cause) {
    if (mine === reads && epoch === sessionEpoch.value) createError.value = refusal(cause)
  } finally {
    if (mine === reads && epoch === sessionEpoch.value) busy.value = false
  }
}

// Names given to keys in this app; read again whenever the key list changes, as a new key brings one.
const names = computed(() => {
  void keys.value
  return keyNames()
})
const keyOptions = computed(() =>
  (keys.value ?? []).map((entry) => ({
    value: entry.access_key_id,
    label: `${keyText(entry, names.value[entry.access_key_id], userInfo.value?.realm.realm_id ?? '', groupName.value, entry.group_id)}${entry.expires_at ? `, expires ${formatDate(new Date(entry.expires_at))}` : ''}`,
  })),
)
const hostOptions = computed(() =>
  (hosts.value ?? []).map((host) => ({
    value: host.host_id,
    label: `${host.allowed_networks.join(', ') || 'No network'}${host.worker_pool ? ', worker pool' : ''}, enrolled ${formatDate(new Date(host.created_at_ms))}, ID ${truncateMiddle(host.host_id, 6, 4)}`,
  })),
)
// Both choices must be in the lists just read from this node, never left over from another one.
const chosenListed = computed(() => Boolean(keys.value?.some((entry) => entry.access_key_id === keyId.value) && hosts.value?.some((host) => host.host_id === hostId.value)))
const canCreate = computed(() => way.value === 'nfs' && !viaTunnel.value && !created.value && !unconfirmed.value && chosenListed.value && !why.value)
const userId = computed(() => currentUser.value?.id ?? '')
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="HardDrive">Mount as folder</DialogTitle>
      </DialogHeader>

      <div class="space-y-5">
        <div v-if="picking" class="grid gap-3 sm:grid-cols-2">
          <label class="block space-y-1">
            <span class="text-xs font-medium text-foreground">Bucket</span>
            <SearchableSelect v-model="picked" :options="pickOptions" placeholder="Choose a bucket" aria-label="Bucket" />
          </label>
          <label class="block space-y-1">
            <span class="text-xs font-medium text-foreground">Folder</span>
            <Input v-model="pickedPrefix" placeholder="The whole bucket" spellcheck="false" aria-label="Folder" />
          </label>
          <p v-if="all.loading.value && !pickOptions.length" class="text-xs text-muted-foreground sm:col-span-2">Reading the buckets of this group…</p>
          <Notice v-else-if="all.error.value" tone="error" class="sm:col-span-2">{{ all.error.value }}</Notice>
        </div>

        <template v-if="target">
          <p class="text-xs text-muted-foreground">
            <span class="font-mono text-foreground">{{ target.bucket }}{{ target.prefix ? `/${target.prefix.replace(/^\/+|\/+$/g, '')}` : '' }}</span><template v-if="!why">,
            served by {{ nodeName }}, the node that holds the bucket.</template>
          </p>
          <div v-if="!why || spreadBucket" class="space-y-1.5">
            <p id="mount-place" class="text-xs font-medium text-foreground">Where you work</p>
            <OptionToggle v-model="place" :options="PLACES.map((entry) => ({ ...entry }))" aria-label="Where you work" />
          </div>
          <Notice v-if="why" tone="warning">{{ why }}<template v-if="!spreadBucket || system === 'windows'"> Nothing here would work for it.</template></Notice>

          <template v-else>

            <Notice v-if="loadError" tone="error">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span>{{ loadError }} The keys and computers of {{ nodeName }} are unknown.</span>
                <Button variant="outline" size="sm" @click="load"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
              </div>
            </Notice>
            <Notice v-else-if="keyError" tone="error">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span>{{ keyError }} Your keys of {{ nodeName }} are unknown.</span>
                <Button variant="outline" size="sm" @click="load"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
              </div>
            </Notice>

            <!-- Windows and macOS: SMB, signed in with an S3 key of the bucket's node. -->
            <template v-if="way === 'smb' || way === 'nfs'">
              <div class="space-y-1">
                <p class="text-xs font-medium text-foreground">Way to connect</p>
                <OptionToggle v-if="tunnelShown && !spreadBucket" v-model="method" :options="methods" aria-label="Way to connect" />
                <p v-else class="text-sm text-foreground">{{ viaTunnel ? 'aruna-cli over HTTPS' : way === 'smb' ? 'Direct SMB' : 'Direct NFS' }}</p>
                <p class="text-xs text-muted-foreground">
                  {{ viaTunnel ? (tunnel === 'on' && !spreadBucket ? `From any network. SMB runs through the HTTPS address of ${nodeName}.` : `From any network. Cloud Files reads through the HTTPS address of ${nodeName}.`) : way === 'smb' ? `Only inside the network of ${nodeName} or over its VPN. You sign in with an S3 key of this node. Whether ${nodeName} serves SMB directly is not checked here.` : `For servers and clusters inside the network of ${nodeName}. The computer is enrolled once.` }}
                </p>
                <p v-if="tunnel === 'checking'" class="text-xs text-muted-foreground">Asking {{ nodeName }} whether it takes aruna-cli over HTTPS…</p>
                <div v-else-if="tunnel === 'failed'" class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>Whether {{ nodeName }} takes aruna-cli over HTTPS is not confirmed.</span>
                  <Button variant="outline" size="sm" @click="probeAgain"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
                </div>
              </div>

              <div v-if="!viaTunnel" class="space-y-1">
                <p class="text-xs font-medium text-foreground">S3 key</p>
                <p v-if="!keys && !loadError && !keyError" class="text-xs text-muted-foreground">Reading your keys of {{ nodeName }}…</p>
                <div v-else-if="keys?.length" class="flex flex-wrap items-center gap-2">
                  <SearchableSelect v-model="keyId" :options="keyOptions" class="min-w-0 flex-1" aria-label="S3 key" />
                  <Button v-if="keysOffered" variant="outline" @click="keyOpen = true"><Plus class="h-4 w-4" /> New key</Button>
                </div>
                <Notice v-else-if="keys" tone="info">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span>Only a long-lived S3 key of {{ groupName }} on {{ nodeName }} works here, and you have none.</span>
                    <Button v-if="keysOffered" variant="outline" size="sm" @click="keyOpen = true"><Plus class="h-3.5 w-3.5" /> New key</Button>
                  </div>
                </Notice>
                <p v-if="keys?.length" class="text-xs text-muted-foreground">
                  {{ way === 'nfs' ? 'The node checks each request against the rights of this key. NFS never needs its secret.' : 'Your user name is the key. The password is its secret.' }}
                </p>
              </div>

              <Notice v-if="fresh" tone="success">
                <p class="font-medium">Your new key is ready. Copy the secret now. It is not shown again.</p>
                <div class="mt-2 grid gap-2 sm:grid-cols-2">
                  <div class="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2">
                    <div class="min-w-0"><p class="text-xs text-muted-foreground">Key ID</p><p class="font-mono text-xs">{{ fresh.accessKeyId }}</p></div>
                    <CopyButton :value="fresh.accessKeyId" label="Copy key ID" />
                  </div>
                  <div class="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2">
                    <div class="min-w-0"><p class="text-xs text-muted-foreground">Secret</p><p class="font-mono text-xs [overflow-wrap:anywhere]">{{ fresh.secret }}</p></div>
                    <CopyButton :value="fresh.secret" label="Copy secret" />
                  </div>
                </div>
              </Notice>

              <p v-if="viaTunnel && !stepsReady && distribution !== 'failed'" class="text-xs text-muted-foreground">Reading what {{ nodeName }} allows for this folder…</p>
              <template v-if="viaTunnel && stepsReady && system && cliApi">
                <Notice v-if="tunnel === 'on' && keysLoad === 'failed'" tone="error">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span>The S3 key policy of {{ nodeName }} could not be read.</span>
                    <Button variant="outline" size="sm" @click="policyAgain"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
                  </div>
                </Notice>
                <div class="space-y-1.5">
                  <p class="text-xs font-medium text-foreground">Access</p>
                  <template v-if="tunnelAccess.readOnly">
                    <p class="text-sm text-foreground">Read only</p>
                    <p class="text-xs text-muted-foreground">{{ tunnelAccess.reason }}</p>
                  </template>
                  <OptionToggle
                    v-else
                    :model-value="wantReadOnly ? 'read' : 'write'"
                    :options="[{ value: 'write', label: 'Read and write' }, { value: 'read', label: 'Read only' }]"
                    aria-label="Access"
                    @update:model-value="(value: string) => (wantReadOnly = value === 'read')"
                  />
                </div>
                <TunnelSteps
                  v-model:key-id="keyId"
                  :system="system"
                  :api="cliApi"
                  :node-id="node?.nodeId ?? ''"
                  :bucket="target.bucket"
                  :prefix="target.prefix"
                  :read-only="tunnelAccess.readOnly || wantReadOnly"
                  :smb-read-only="Boolean(lockedAccess)"
                  :smb-read-only-reason="lockedAccess?.reason ?? null"
                  :key-options="keyOptions"
                  :blocked="autoBlocked"
                  :readable="folderAccess !== 'none'"
                  :smb="tunnel === 'on' && tunnelSettled"
                  :smb-pending="smbPending"
                  :offer-key="keysOffered"
                  @create-key="keyOpen = true"
                />
              </template>

              <!-- SMB: the rights of the key decide; a person who may only read gets read-only files. -->
              <template v-if="way === 'smb' && smb && !viaTunnel">
                <div class="space-y-1">
                  <p class="text-xs font-medium text-foreground">Access</p>
                  <p class="text-sm text-foreground">{{ access.readOnly ? 'Read only' : 'Read and write' }}</p>
                  <p class="text-xs text-muted-foreground">{{ access.reason ?? 'The rights of the key decide what you can change.' }}</p>
                </div>
                <ol v-if="system === 'windows'" class="space-y-4">
                  <MountStep :number="1" title="Connect the folder as a drive" where="Your Windows computer, in PowerShell" needs="The secret of the key, saved when you created it">
                    <CommandBox :text="smb.connect" label="Copy the connect command" />
                    <p class="text-xs text-muted-foreground">Windows then asks for the password. Paste the secret of the key. Windows names the drive letter it picked.</p>
                  </MountStep>
                  <MountStep :number="2" title="Or use File Explorer" where="The same computer">
                    <p class="text-xs text-muted-foreground">This PC, Map network drive, then this folder. The user name is {{ keyId }}, the password the secret of this key.</p>
                    <CommandBox :text="smb.address" label="Copy the folder address" />
                  </MountStep>
                  <MountStep :number="3" title="Disconnect when you are done" where="The same computer">
                    <CommandBox :text="smb.disconnect" label="Copy the disconnect command" />
                  </MountStep>
                </ol>
                <ol v-else class="space-y-4">
                  <MountStep :number="1" title="Connect in Finder" where="Your Mac" needs="The secret of the key, saved when you created it">
                    <p class="text-xs text-muted-foreground">Go, Connect to Server, then this address. The user name is {{ keyId }}, the password the secret of this key.</p>
                    <CommandBox :text="smb.address" label="Copy the server address" />
                  </MountStep>
                  <MountStep :number="2" title="Or mount in Terminal" where="The same Mac">
                    <CommandBox :text="smb.connect" label="Copy the mount command" />
                    <p class="text-xs text-muted-foreground">Terminal asks for the password. Paste the secret of the key.</p>
                  </MountStep>
                  <MountStep :number="3" title="Unmount when you are done" where="The same Mac">
                    <CommandBox :text="smb.disconnect" label="Copy the unmount command" />
                  </MountStep>
                </ol>
                <p class="text-xs text-muted-foreground">Nothing is created in Aruna for SMB.</p>
              </template>

              <!-- Linux: NFS binds an enrolled computer of this node through the key. -->
              <template v-if="way === 'nfs' && !viaTunnel">
                <template v-if="!created">
                  <div class="space-y-1">
                    <p class="text-xs font-medium text-foreground">Enrolled computer</p>
                    <p v-if="!hosts && !loadError && !hostError" class="text-xs text-muted-foreground">Reading your computers on {{ nodeName }}…</p>
                    <Notice v-else-if="hostError" tone="error">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span>{{ hostError }} Your computers on {{ nodeName }} are unknown.</span>
                        <Button variant="outline" size="sm" @click="load"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
                      </div>
                    </Notice>
                    <div v-else-if="hosts?.length" class="flex flex-wrap items-center gap-2">
                      <SearchableSelect v-model="hostId" :options="hostOptions" class="min-w-0 flex-1" aria-label="Enrolled computer" />
                      <Button variant="outline" @click="enrollOpen = true"><Plus class="h-4 w-4" /> Enroll a computer</Button>
                    </div>
                    <Notice v-else-if="hosts" tone="info">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span>No computer is enrolled on {{ nodeName }} yet. Enroll this one first. It takes two commands.</span>
                        <Button variant="outline" size="sm" @click="enrollOpen = true"><Plus class="h-3.5 w-3.5" /> Enroll a computer</Button>
                      </div>
                    </Notice>
                    <p v-if="hosts?.length" class="text-xs text-muted-foreground">Computers enrolled on {{ nodeName }}. Each node keeps its own list.</p>
                  </div>
                  <div class="space-y-1.5">
                    <p class="text-xs font-medium text-foreground">Access</p>
                    <template v-if="access.readOnly">
                      <p class="text-sm text-foreground">Read only</p>
                      <p class="text-xs text-muted-foreground">{{ access.reason }}</p>
                    </template>
                    <template v-else>
                      <OptionToggle
                        :model-value="wantReadOnly ? 'read' : 'write'"
                        :options="[{ value: 'write', label: 'Read and write' }, { value: 'read', label: 'Read only' }]"
                        aria-label="Access"
                        @update:model-value="(value: string) => (wantReadOnly = value === 'read')"
                      />
                      <p class="text-xs text-muted-foreground">Writes also need the rights of the key.</p>
                    </template>
                  </div>
                  <div>
                    <button type="button" class="flex w-full items-center justify-between gap-2 py-1 text-left text-sm font-medium text-foreground" :aria-expanded="more" @click="more = !more">
                      More settings <ChevronDown class="size-4 shrink-0 transition-transform" :class="more ? 'rotate-180' : ''" aria-hidden="true" />
                    </button>
                    <div v-if="more" class="mt-3 grid gap-3 sm:grid-cols-3">
                      <label class="block space-y-1 sm:col-span-3">
                        <span class="text-xs font-medium text-foreground">Networks for this mount</span>
                        <Input v-model="networks" placeholder="Any network of the computer" spellcheck="false" aria-label="Networks for this mount" />
                        <span class="block text-xs text-muted-foreground">Optional. CIDR notation such as 10.20.0.0/16, separated by commas.</span>
                      </label>
                      <label class="block space-y-1"><span class="text-xs font-medium text-foreground">File owner ID</span><Input v-model="uid" inputmode="numeric" aria-label="File owner ID" /></label>
                      <label class="block space-y-1"><span class="text-xs font-medium text-foreground">File group ID</span><Input v-model="gid" inputmode="numeric" aria-label="File group ID" /></label>
                      <label class="block space-y-1"><span class="text-xs font-medium text-foreground">Permission bits</span><Input :model-value="modeShown" spellcheck="false" aria-label="Permission bits" @update:model-value="(value: string | number) => (mode = String(value))" /></label>
                      <p class="text-xs text-muted-foreground sm:col-span-3">The IDs and bits only describe the files to the computer. The key decides what is allowed.</p>
                    </div>
                  </div>
                  <Notice v-if="unconfirmed" tone="warning">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span>No answer came, so the mount is not confirmed. Read the list of mounts on {{ nodeName }} to see whether it exists.</span>
                      <Button variant="outline" size="sm" :disabled="busy" @click="readAgain"><RotateCw class="h-3.5 w-3.5" /> Read again</Button>
                    </div>
                  </Notice>
                  <Notice v-if="createError" tone="error">{{ createError }}</Notice>
                </template>
                <template v-else>
                  <Notice tone="success">Mount created on {{ nodeName }}, {{ created.read_only ? 'read only' : 'read and write' }}. It is listed under Settings, Access.</Notice>
                  <NfsSteps :server="server" :mount="created" />
                </template>
              </template>
            </template>

            <!-- Jupyter: the folder is mounted where Jupyter runs and opened from a notebook cell. -->
            <template v-else>
              <JupyterSteps :bucket="target.bucket" :prefix="target.prefix" :node-name="nodeName" :access="access" :offer-key="Boolean(keys && !keys.length && keysOffered)" @system="(value: System) => (place = value)" @create-key="keyOpen = true" />
            </template>
          </template>
        </template>
      </div>

      <DialogFooter class="sm:justify-between">
        <Button v-if="target && bucketAdmin && !target.distributed" variant="ghost" @click="emit('retained', target)"><ArchiveRestore class="h-4 w-4" /> Retained writes</Button>
        <span v-else />
        <div class="flex flex-wrap justify-end gap-2">
          <Button variant="outline" @click="emit('update:open', false)">{{ canCreate && !busy ? 'Cancel' : 'Close' }}</Button>
          <Button v-if="canCreate" :disabled="busy" @click="create"><Spinner v-if="busy" label="Creating the mount" class="text-current" /> Create mount</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  <CreateKeyDialog v-model:open="keyOpen" :create="createKey" @created="onKey" />
  <EnrollDialog v-model:open="enrollOpen" :node="node" :user-id="userId" @done="onEnrolled" />
</template>
