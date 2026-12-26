<script setup lang="ts">
// Where notices go besides the bell: the caller's notification emails and webhook, and for realm
// admins the mail server the realm sends with. The bell's inbox stays the full record.
import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { Mail, Save, Send, Server } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionRow from '@/components/settings/SectionRow.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import { useAruna } from '@/composables/useAruna'
import {
  ApiError,
  EMAIL_CATEGORIES,
  deleteEmailOptIn,
  deleteRealmEmail,
  deleteWebhook,
  getEmailOptIn,
  getRealmEmail,
  getWebhook,
  setEmailOptIn,
  setRealmEmail,
  setWebhook,
  type EmailOptIn,
  type RealmEmailState,
  type SmtpTls,
  type WebhookSubscription,
} from '@/lib/api'
import { errorMessage, formatDateTime } from '@/lib/utils'
import { blake3 } from 'hash-wasm'

const props = defineProps<{ refreshRevision?: number }>()
const { apiBaseUrl, authToken, currentUser, userInfo, isRealmAdmin, sessionEpoch } = useAruna()

const CATEGORY_LABELS: Record<string, string> = {
  'group.membership': 'Group membership changes',
  'share.upload': 'Uploads through your shared links',
  'bucket.encryption': 'Bucket encryption changes',
}
const TLS_OPTIONS = [
  { value: 'starttls', label: 'STARTTLS' },
  { value: 'tls', label: 'TLS' },
  { value: 'plain', label: 'None' },
]

const loading = ref(true)
const loadError = ref<string | null>(null)
const realm = ref<RealmEmailState | null>(null)
const optIn = ref<EmailOptIn | null>(null)
const hook = ref<WebhookSubscription | null>(null)
// A user device keeps no personal channels and answers their reads with 409.
const onDevice = ref(false)
const optInReadError = ref<string | null>(null)
const hookReadError = ref<string | null>(null)

const address = ref('')
const categories = ref<string[]>([])
const hookUrl = ref('')
const secret = ref('')
const host = ref('')
const port = ref('')
const tls = ref<SmtpTls>('starttls')
const username = ref('')
const password = ref('')
const from = ref('')

const busy = ref('')
const addressError = ref<string | null>(null)
const emailError = ref<string | null>(null)
const hookError = ref<string | null>(null)
const realmError = ref<string | null>(null)

// Each channel is a row; its form opens below it. The realm's mail server is the last row.
const emailOpen = ref(false)
const hookOpen = ref(false)
const realmOpen = ref(false)
async function openRealmEmail() {
  realmOpen.value = true
  await nextTick()
  document.getElementById('notify-realm-host')?.focus()
}

const client = () => ({ baseUrl: apiBaseUrl.value, token: authToken.value })

// A 404 is the answer "none set"; everything else is a failure to show.
async function orNone<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 404) return null
    throw cause
  }
}

const isDevice = (cause: unknown) => cause instanceof ApiError && cause.status === 409

// The node sends only to the address the sign-in provider verified and keeps its hash
// (validation.rs email_hash); a profile that names another address fills in none.
const ownAddress = ref('')
async function readAddress(): Promise<string> {
  const email = currentUser.value?.email ?? ''
  const verified = userInfo.value?.user.attributes['aruna-engine.org/email-hash']
  return !verified || verified === (await blake3(email.trim().toLowerCase())) ? email : ''
}

// The editable fields and the values last filled into them from the node.
interface Form {
  address: string
  categories: string[]
  hookUrl: string
  host: string
  port: string
  tls: SmtpTls
  username: string
  from: string
}
const fields: { [K in keyof Form]: Ref<Form[K]> } = { address, categories, hookUrl, host, port, tls, username, from }
let shown: Form | null = null

function formOf(state: RealmEmailState | null, opt: EmailOptIn | null, stored: WebhookSubscription | null): Form {
  const profile = state?.profile
  return {
    address: ownAddress.value,
    categories: opt ? [...opt.categories] : ['share.upload'],
    hookUrl: stored?.url ?? '',
    host: profile?.host ?? '',
    port: profile?.port ? String(profile.port) : '',
    tls: profile?.tls ?? 'starttls',
    username: profile?.username ?? '',
    from: profile?.from ?? '',
  }
}

// Fills the fields from the node; a field the user changed since the last fill keeps its value
// unless it is named in `force`.
function fill(next: Form, force: Array<keyof Form> | 'all' = []) {
  for (const key of Object.keys(fields) as Array<keyof Form>) {
    const field = fields[key] as Ref<unknown>
    const edited = shown !== null && JSON.stringify(field.value) !== JSON.stringify(shown[key])
    if (force === 'all' || force.includes(key) || !edited) field.value = Array.isArray(next[key]) ? [...(next[key] as string[])] : next[key]
  }
  shown = next
}

const REALM_FIELDS: Array<keyof Form> = ['host', 'port', 'tls', 'username', 'from']

// Marks the fields of a saved section as matching the node again.
function settle(keys: Array<keyof Form>) {
  if (!shown) return
  shown = { ...shown, ...Object.fromEntries(keys.map((key) => [key, JSON.parse(JSON.stringify(fields[key].value))])) }
}

let loadSeq = 0
// Everything shown belongs to one account and session; a switch forgets it at once.
function clear() {
  loadSeq += 1
  loading.value = true
  loadError.value = null
  realm.value = null
  optIn.value = null
  hook.value = null
  onDevice.value = false
  optInReadError.value = null
  hookReadError.value = null
  ownAddress.value = ''
  secret.value = ''
  password.value = ''
  busy.value = ''
  addressError.value = null
  emailError.value = null
  hookError.value = null
  realmError.value = null
  shown = null
  fill(formOf(null, null, null), 'all')
}

// The three reads stand alone; answers of an older load, account or API base are dropped.
async function load() {
  if (!currentUser.value) return
  const seq = ++loadSeq
  const userId = currentUser.value.id
  const epoch = sessionEpoch.value
  const current = () => seq === loadSeq && userId === currentUser.value?.id && epoch === sessionEpoch.value
  loading.value = true
  loadError.value = null
  const [addressRead, realmRead, optInRead, hookRead] = await Promise.allSettled([
    readAddress(),
    getRealmEmail(client()),
    orNone(getEmailOptIn(client())),
    orNone(getWebhook(client())),
  ])
  if (!current()) return
  loading.value = false
  ownAddress.value = addressRead.status === 'fulfilled' ? addressRead.value : ''
  if (realmRead.status === 'rejected') {
    loadError.value = errorMessage(realmRead.reason)
    return
  }
  onDevice.value = [optInRead, hookRead].some((read) => read.status === 'rejected' && isDevice(read.reason))
  optInReadError.value = optInRead.status === 'rejected' && !isDevice(optInRead.reason) ? errorMessage(optInRead.reason) : null
  hookReadError.value = hookRead.status === 'rejected' && !isDevice(hookRead.reason) ? errorMessage(hookRead.reason) : null
  const nextOptIn = optInRead.status === 'fulfilled' ? optInRead.value : null
  const nextHook = hookRead.status === 'fulfilled' ? hookRead.value : null
  realm.value = realmRead.value
  optIn.value = nextOptIn
  hook.value = nextHook
  fill(formOf(realmRead.value, nextOptIn, nextHook))
}

// A shown secret, a running write and every field belong to the account that set them.
watch([() => currentUser.value?.id, sessionEpoch], ([id]) => {
  clear()
  if (id) void load()
}, { immediate: true })
watch(() => props.refreshRevision, () => void load())

// One write at a time; its failure shows beside its own section. The write returns its state
// change, which applies only while the account and session that started it are still current.
async function run(name: string, fail: (cause: unknown) => void, write: () => Promise<() => void>) {
  const userId = currentUser.value?.id
  const epoch = sessionEpoch.value
  const current = () => userId === currentUser.value?.id && epoch === sessionEpoch.value
  busy.value = name
  fail(null)
  try {
    const apply = await write()
    if (current()) apply()
  } catch (cause) {
    if (current()) fail(cause)
  } finally {
    if (current()) busy.value = ''
  }
}

// A 400 names the address or the categories, so it shows under the address field.
const emailFail = (cause: unknown) => {
  const invalid = cause instanceof ApiError && cause.status === 400
  addressError.value = invalid ? errorMessage(cause) : null
  emailError.value = cause && !invalid ? errorMessage(cause) : null
}
const hookFail = (cause: unknown) => (hookError.value = cause ? errorMessage(cause) : null)
const realmFail = (cause: unknown) => (realmError.value = cause ? errorMessage(cause) : null)

const canSaveEmail = computed(() => Boolean(address.value.trim()) && categories.value.length > 0 && !busy.value)

function toggle(category: string, on: boolean) {
  categories.value = on ? [...new Set([...categories.value, category])] : categories.value.filter((entry) => entry !== category)
}

const saveEmail = () => run('email', emailFail, async () => {
  const stored = await setEmailOptIn({ address: address.value.trim(), categories: categories.value }, client())
  return () => {
    optIn.value = stored
    settle(['address', 'categories'])
  }
})
const stopEmail = () => run('email-off', emailFail, async () => {
  await deleteEmailOptIn(client())
  return () => (optIn.value = null)
})
const saveHook = () => run('hook', hookFail, async () => {
  const stored = await setWebhook(hookUrl.value.trim(), client())
  return () => {
    secret.value = stored.secret ?? ''
    const { secret: _shown, ...kept } = stored
    hook.value = kept
    settle(['hookUrl'])
  }
})
const removeHook = () => run('hook-off', hookFail, async () => {
  await deleteWebhook(client())
  return () => {
    hook.value = null
    secret.value = ''
    hookUrl.value = ''
    settle(['hookUrl'])
  }
})
const saveRealm = () => run('realm', realmFail, async () => {
  const user = username.value.trim()
  const profile = await setRealmEmail({
    host: host.value.trim(),
    port: port.value.trim() ? Number(port.value) : null,
    tls: tls.value,
    username: user || null,
    ...(password.value ? { password: password.value } : {}),
    from: from.value.trim(),
  }, client())
  return () => {
    realm.value = { configured: true, profile }
    password.value = ''
    fill(formOf(realm.value, optIn.value, hook.value), REALM_FIELDS)
  }
})
const removeRealm = () => run('realm-off', realmFail, async () => {
  await deleteRealmEmail(client())
  return () => {
    realm.value = { configured: false }
    password.value = ''
    fill(formOf(null, optIn.value, hook.value), REALM_FIELDS)
  }
})

// The node keeps a stored password only for the same username; a new one needs its password.
const storedUsername = computed(() => realm.value?.profile?.username ?? null)
const newUsername = computed(() => {
  const user = username.value.trim()
  return Boolean(user) && (user !== storedUsername.value || !realm.value?.profile?.has_password)
})
// A stored password would go to another mail server too, so a changed server needs it typed again.
const newServer = computed(() => {
  const profile = realm.value?.profile
  if (!profile || !username.value.trim()) return false
  return host.value.trim() !== profile.host || port.value.trim() !== (profile.port ? String(profile.port) : '') || tls.value !== profile.tls
})
const needsPassword = computed(() => {
  if (password.value) return null
  if (newUsername.value) return 'A new username needs its password.'
  return newServer.value ? 'A changed mail server needs the password.' : null
})
const passwordWithoutUser = computed(() => Boolean(password.value) && !username.value.trim())
const passwordHint = computed(() => {
  if (newUsername.value) return 'Required for this username'
  if (newServer.value) return 'Required for this mail server'
  return realm.value?.profile?.has_password ? 'Blank keeps saved password' : ''
})

const portInvalid = computed(() => {
  const value = port.value.trim()
  if (!value) return false
  if (!/^\d{1,5}$/.test(value)) return true
  const number = Number(value)
  return number < 1 || number > 65535
})
const canSaveRealm = computed(() => Boolean(host.value.trim() && from.value.trim()) && !portInvalid.value && !needsPassword.value && !passwordWithoutUser.value && !busy.value)
</script>

<template>
  <div>
    <SectionSkeleton v-if="loading && !realm" :lines="4" />
    <Notice v-else-if="loadError" tone="error" class="mb-6">The notification settings could not be read: {{ loadError }}</Notice>
    <template v-else-if="realm">
      <Notice v-if="onDevice" tone="info" title="Notifications use a realm server" class="mb-6">
        Set email and webhooks in the web portal.
      </Notice>
      <template v-else>
        <SectionRow id="notify-email-heading" title="Email" :note="optInReadError ? 'Unknown' : !realm.configured ? 'Off for this realm' : optIn ? 'On' : 'Off'" :icon="Mail">
          <template #actions>
            <Button v-if="realm.configured && !optInReadError" size="sm" variant="outline" :aria-expanded="emailOpen" @click="emailOpen = !emailOpen">{{ emailOpen ? 'Close' : optIn ? 'Edit' : 'Set up' }}</Button>
            <Button v-else-if="!realm.configured && isRealmAdmin" size="sm" variant="outline" @click="openRealmEmail">Set up realm email</Button>
          </template>
          <Notice v-if="optInReadError" tone="error" class="m-5">Your email notifications could not be read: {{ optInReadError }}</Notice>
          <!-- A kept opt-in can be turned off while the realm sends no email. -->
          <div v-else-if="realm.configured || optIn" :class="emailOpen || !realm.configured ? '' : 'hidden'">
            <div v-if="realm.configured" class="grid gap-5 p-5 md:grid-cols-2">
              <div>
                <label for="notify-email-address" class="text-xs font-medium text-foreground">Email address</label>
                <Input id="notify-email-address" v-model="address" type="email" class="mt-1" />
                <p v-if="addressError" role="alert" class="mt-1 text-xs text-destructive">{{ addressError }}</p>
                <p v-else class="mt-1 text-xs text-muted-foreground">Use your verified email address</p>
              </div>
              <fieldset>
                <legend class="text-xs font-medium text-foreground">Email me about</legend>
                <label v-for="category in EMAIL_CATEGORIES" :key="category" class="mt-2 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    class="accent-primary"
                    :checked="categories.includes(category)"
                    @change="toggle(category, ($event.target as HTMLInputElement).checked)"
                  />
                  {{ CATEGORY_LABELS[category] }}
                </label>
              </fieldset>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-3" :class="realm.configured ? 'border-t border-border-subtle' : ''">
              <p class="min-w-0 text-xs" :class="emailError ? 'text-destructive' : 'text-muted-foreground'">
                {{ emailError ?? (optIn ? `On since ${formatDateTime(optIn.created_at_ms)}` : '') }}
              </p>
              <div class="flex gap-2">
                <Button v-if="optIn" size="sm" variant="outline" :disabled="Boolean(busy)" @click="stopEmail">Turn off</Button>
                <Button v-if="realm.configured" size="sm" :disabled="!canSaveEmail" @click="saveEmail"><Save v-if="optIn" class="size-3.5" /> {{ optIn ? 'Save' : 'Turn on' }}</Button>
              </div>
            </div>
          </div>
        </SectionRow>

        <SectionRow id="notify-webhook-heading" title="Webhook" :note="hookReadError ? 'Unknown' : hook ? 'On' : 'Off'" :icon="Send">
          <template v-if="!hookReadError" #actions>
            <Button size="sm" variant="outline" :aria-expanded="hookOpen" @click="hookOpen = !hookOpen">{{ hookOpen ? 'Close' : hook ? 'Edit' : 'Set up' }}</Button>
          </template>
          <Notice v-if="hookReadError" tone="error" class="m-5">Your webhook could not be read: {{ hookReadError }}</Notice>
          <div v-else :class="hookOpen ? '' : 'hidden'">
            <div class="p-5">
              <label for="notify-webhook-url" class="text-xs font-medium text-foreground">URL</label>
              <Input id="notify-webhook-url" v-model="hookUrl" type="url" class="mt-1" placeholder="https://hooks.example.org/aruna" />
              <p class="mt-1 text-xs text-muted-foreground">{{ hook ? `Set since ${formatDateTime(hook.created_at_ms)}. Saving makes a new signing secret.` : 'Receives signed JSON for uploads through your shared links' }}</p>
            </div>
            <Notice v-if="secret" tone="success" class="mx-5 mb-4" title="Signing secret, shown only now">
              <div class="mt-2 flex items-center gap-2">
                <code class="min-w-0 flex-1 break-all font-mono text-xs">{{ secret }}</code>
                <CopyButton :value="secret" label="Copy the signing secret" />
              </div>
            </Notice>
            <div class="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
              <p class="min-w-0 text-xs text-destructive">{{ hookError }}</p>
              <div class="flex gap-2">
                <Button v-if="hook" size="sm" variant="outline" class="text-destructive hover:text-destructive" :disabled="Boolean(busy)" @click="removeHook">Remove</Button>
                <Button size="sm" :disabled="!hookUrl.trim() || Boolean(busy)" @click="saveHook"><Save class="size-3.5" /> Save</Button>
              </div>
            </div>
          </div>
        </SectionRow>
      </template>
    </template>
    <!-- What else stands in the same card, such as the watched resources. -->
    <slot />
    <SectionRow v-if="realm && isRealmAdmin && (realm.configured || realmOpen || onDevice)" id="notify-realm-heading" title="Realm email" :note="realm.configured ? 'On' : 'Off'" :icon="Server">
      <template #actions>
        <Button size="sm" variant="outline" :aria-expanded="realmOpen" @click="realmOpen = !realmOpen">{{ realmOpen ? 'Close' : realm.configured ? 'Edit' : 'Set up' }}</Button>
      </template>
      <div :class="realmOpen ? '' : 'hidden'">
        <div class="grid gap-5 p-5 md:grid-cols-3">
          <div class="md:col-span-2">
            <label for="notify-realm-host" class="text-xs font-medium text-foreground">Mail server</label>
            <Input id="notify-realm-host" v-model="host" class="mt-1" placeholder="smtp.example.org" />
          </div>
          <div>
            <label for="notify-realm-port" class="text-xs font-medium text-foreground">Port</label>
            <Input id="notify-realm-port" v-model="port" inputmode="numeric" class="mt-1" placeholder="587" />
          </div>
          <div>
            <span class="text-xs font-medium text-foreground">Encryption</span>
            <Select v-model="tls" :options="TLS_OPTIONS" aria-label="Encryption" class="mt-1" />
          </div>
          <div>
            <label for="notify-realm-user" class="text-xs font-medium text-foreground">Username</label>
            <Input id="notify-realm-user" v-model="username" class="mt-1" autocomplete="off" />
          </div>
          <div>
            <label for="notify-realm-password" class="text-xs font-medium text-foreground">Password</label>
            <Input
              id="notify-realm-password"
              v-model="password"
              type="password"
              class="mt-1"
              autocomplete="new-password"
              :placeholder="passwordHint"
            />
          </div>
          <div class="md:col-span-3">
            <label for="notify-realm-from" class="text-xs font-medium text-foreground">Sender</label>
            <Input id="notify-realm-from" v-model="from" class="mt-1" placeholder="Aruna <aruna@example.org>" />
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
          <p class="min-w-0 text-xs" :class="realmError ? 'text-destructive' : 'text-muted-foreground'">
            {{ realmError ?? (portInvalid ? 'Port must be 1 to 65535' : needsPassword ? needsPassword : passwordWithoutUser ? 'A password needs a username.' : '') }}
          </p>
          <div class="flex gap-2">
            <Button v-if="realm.configured" size="sm" variant="outline" class="text-destructive hover:text-destructive" :disabled="Boolean(busy)" @click="removeRealm">Remove</Button>
            <Button size="sm" :disabled="!canSaveRealm" @click="saveRealm"><Save class="size-3.5" /> Save</Button>
          </div>
        </div>
      </div>
    </SectionRow>
  </div>
</template>
