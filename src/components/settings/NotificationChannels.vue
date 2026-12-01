<script setup lang="ts">
// Where notices go besides the bell: the caller's notification emails and webhook, and for realm
// admins the mail server the realm sends with. The bell's inbox stays the full record.
import { computed, ref, watch } from 'vue'
import { Mail, Send, Server } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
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

const props = defineProps<{ refreshRevision?: number }>()
const { apiBaseUrl, authToken, currentUser, isRealmAdmin, sessionEpoch } = useAruna()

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
const emailError = ref<string | null>(null)
const hookError = ref<string | null>(null)
const realmError = ref<string | null>(null)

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

function fillProfile(state: RealmEmailState | null) {
  const profile = state?.profile
  host.value = profile?.host ?? ''
  port.value = profile?.port ? String(profile.port) : ''
  tls.value = profile?.tls ?? 'starttls'
  username.value = profile?.username ?? ''
  password.value = ''
  from.value = profile?.from ?? ''
}

// Answers of an earlier account or API base are dropped.
async function load() {
  if (!currentUser.value) return
  const epoch = sessionEpoch.value
  loading.value = true
  loadError.value = null
  try {
    const [nextRealm, nextOptIn, nextHook] = await Promise.all([
      getRealmEmail(client()),
      orNone(getEmailOptIn(client())),
      orNone(getWebhook(client())),
    ])
    if (epoch !== sessionEpoch.value) return
    realm.value = nextRealm
    optIn.value = nextOptIn
    hook.value = nextHook
    categories.value = nextOptIn ? [...nextOptIn.categories] : ['share.upload']
    address.value = currentUser.value?.email ?? ''
    hookUrl.value = nextHook?.url ?? ''
    fillProfile(nextRealm)
  } catch (cause) {
    if (epoch === sessionEpoch.value) loadError.value = errorMessage(cause)
  } finally {
    if (epoch === sessionEpoch.value) loading.value = false
  }
}

// A shown secret belongs to the account that set it.
watch([() => currentUser.value?.id, sessionEpoch], ([id]) => {
  secret.value = ''
  if (id) void load()
}, { immediate: true })
watch(() => props.refreshRevision, () => void load())

// One write at a time; its failure shows beside its own section.
async function run(name: string, fail: (message: string | null) => void, write: () => Promise<void>) {
  const epoch = sessionEpoch.value
  busy.value = name
  fail(null)
  try {
    await write()
  } catch (cause) {
    if (epoch === sessionEpoch.value) fail(errorMessage(cause))
  } finally {
    if (epoch === sessionEpoch.value) busy.value = ''
  }
}

const emailFail = (message: string | null) => (emailError.value = message)
const hookFail = (message: string | null) => (hookError.value = message)
const realmFail = (message: string | null) => (realmError.value = message)

const canSaveEmail = computed(() => Boolean(address.value.trim()) && categories.value.length > 0 && !busy.value)

function toggle(category: string, on: boolean) {
  categories.value = on ? [...new Set([...categories.value, category])] : categories.value.filter((entry) => entry !== category)
}

const saveEmail = () => run('email', emailFail, async () => {
  optIn.value = await setEmailOptIn({ address: address.value.trim(), categories: categories.value }, client())
})
const stopEmail = () => run('email-off', emailFail, async () => {
  await deleteEmailOptIn(client())
  optIn.value = null
})
const saveHook = () => run('hook', hookFail, async () => {
  const stored = await setWebhook(hookUrl.value.trim(), client())
  secret.value = stored.secret ?? ''
  const { secret: _shown, ...kept } = stored
  hook.value = kept
})
const removeHook = () => run('hook-off', hookFail, async () => {
  await deleteWebhook(client())
  hook.value = null
  secret.value = ''
  hookUrl.value = ''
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
  realm.value = { configured: true, profile }
  fillProfile(realm.value)
})
const removeRealm = () => run('realm-off', realmFail, async () => {
  await deleteRealmEmail(client())
  realm.value = { configured: false }
  fillProfile(null)
})

const portInvalid = computed(() => {
  const value = port.value.trim()
  if (!value) return false
  if (!/^\d{1,5}$/.test(value)) return true
  const number = Number(value)
  return number < 1 || number > 65535
})
const canSaveRealm = computed(() => Boolean(host.value.trim() && from.value.trim()) && !portInvalid.value && !busy.value)
</script>

<template>
  <div class="space-y-8">
    <SectionSkeleton v-if="loading && !realm" :lines="4" />
    <Notice v-else-if="loadError" tone="error">The notification settings could not be read: {{ loadError }}</Notice>
    <template v-else-if="realm">
      <section aria-labelledby="notify-email-heading">
        <SectionHeading id="notify-email-heading" title="Email notifications" :icon="Mail" info="An email only says that a notice arrived. The bell keeps the details." />
        <div class="surface">
          <p v-if="!realm.configured" class="px-5 py-4 text-sm text-muted-foreground">
            This realm sends no email.{{ isRealmAdmin ? ' Set up the realm email below to turn it on.' : '' }}
          </p>
          <template v-else>
            <div class="grid gap-5 p-5 md:grid-cols-2">
              <div>
                <label for="notify-email-address" class="text-xs font-medium text-foreground">Your verified email</label>
                <Input id="notify-email-address" v-model="address" type="email" class="mt-1" />
                <p class="mt-1 text-xs text-muted-foreground">The address your sign-in provider confirmed.</p>
              </div>
              <fieldset>
                <legend class="text-xs font-medium text-foreground">Send an email for</legend>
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
            <div class="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
              <p class="min-w-0 text-xs" :class="emailError ? 'text-destructive' : 'text-muted-foreground'">
                {{ emailError ?? (optIn ? `On since ${formatDateTime(optIn.created_at_ms)}` : 'Off') }}
              </p>
              <div class="flex gap-2">
                <Button v-if="optIn" size="sm" variant="outline" :disabled="Boolean(busy)" @click="stopEmail">Turn off</Button>
                <Button size="sm" :disabled="!canSaveEmail" @click="saveEmail">{{ optIn ? 'Save' : 'Turn on' }}</Button>
              </div>
            </div>
          </template>
        </div>
      </section>

      <section aria-labelledby="notify-webhook-heading">
        <SectionHeading id="notify-webhook-heading" title="Webhook" :icon="Send" info="Each upload through one of your shared links is sent to this URL as signed JSON." />
        <div class="surface">
          <div class="p-5">
            <label for="notify-webhook-url" class="text-xs font-medium text-foreground">Webhook URL</label>
            <Input id="notify-webhook-url" v-model="hookUrl" type="url" class="mt-1" placeholder="https://hooks.example.org/aruna" />
            <p v-if="hook" class="mt-1 text-xs text-muted-foreground">Set since {{ formatDateTime(hook.created_at_ms) }}. Saving makes a new signing secret.</p>
          </div>
          <Notice v-if="secret" tone="success" class="mx-5 mb-4" title="Signing secret, shown only now">
            <div class="mt-2 flex items-center gap-2">
              <code class="min-w-0 flex-1 break-all font-mono text-xs">{{ secret }}</code>
              <CopyButton :value="secret" label="Copy the signing secret" />
            </div>
          </Notice>
          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
            <p class="min-w-0 text-xs" :class="hookError ? 'text-destructive' : 'text-muted-foreground'">{{ hookError ?? (hook ? 'On' : 'Off') }}</p>
            <div class="flex gap-2">
              <Button v-if="hook" size="sm" variant="outline" :disabled="Boolean(busy)" @click="removeHook">Remove</Button>
              <Button size="sm" :disabled="!hookUrl.trim() || Boolean(busy)" @click="saveHook">Save</Button>
            </div>
          </div>
        </div>
      </section>

      <section v-if="isRealmAdmin" aria-labelledby="notify-realm-heading">
        <SectionHeading id="notify-realm-heading" title="Realm email" :icon="Server" info="The mail server every server node sends notification emails with." />
        <div class="surface">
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
                :placeholder="realm.profile?.has_password ? 'Stored, leave empty to keep it' : ''"
              />
            </div>
            <div class="md:col-span-3">
              <label for="notify-realm-from" class="text-xs font-medium text-foreground">Sender</label>
              <Input id="notify-realm-from" v-model="from" class="mt-1" placeholder="Aruna <aruna@example.org>" />
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
            <p class="min-w-0 text-xs" :class="realmError ? 'text-destructive' : 'text-muted-foreground'">
              {{ realmError ?? (portInvalid ? 'The port is a number from 1 to 65535.' : realm.configured ? 'On' : 'Off') }}
            </p>
            <div class="flex gap-2">
              <Button v-if="realm.configured" size="sm" variant="outline" :disabled="Boolean(busy)" @click="removeRealm">Remove</Button>
              <Button size="sm" :disabled="!canSaveRealm" @click="saveRealm">Save</Button>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
