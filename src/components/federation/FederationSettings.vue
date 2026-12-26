<script setup lang="ts">
// Realm federation settings: who can find this realm and who may log in from other realms.
// A save replaces all settings, so it names the loaded ones by their ETag; the node refuses
// it when they changed meanwhile.
import { computed, onMounted, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Switch from '@/components/ui/Switch.vue'
import RealmTag from '@/components/federation/RealmTag.vue'
import { useAruna } from '@/composables/useAruna'
import {
  ApiError,
  apiErrorMessage,
  getRealmFederation,
  setRealmFederation,
  type RealmFederationSettings,
  type StoredFederation,
} from '@/lib/api'
import { checkRealm, knownRealm } from '@/lib/federation/realms'
import { assertCurrentSession, federationName, refreshContext, sessionEpoch } from '@/composables/aruna/state'
import { Plus, Save, X } from '@lucide/vue'

const { realm } = useAruna()

const name = ref('')
const apiUrl = ref('')
const portalUrl = ref('')
const registryUrl = ref('')
const listed = ref(true)
const mode = ref<'none' | 'only' | 'any'>('none')
const realms = ref<string[]>([])
const address = ref('')
const loading = ref(true)
// Saving needs the loaded settings' ETag, or a realm without settings (the first setup).
const etag = ref<string | null>(null)
// A save sends back the stored values this form does not show.
const kept = ref<Partial<RealmFederationSettings>>({})
const firstSetup = ref(false)
const editable = computed(() => Boolean(etag.value) || firstSetup.value)
const saving = ref(false)
const adding = ref(false)
const conflict = ref(false)
const failure = ref<string | null>(null)
const saved = ref(false)

const ready = computed(() => Boolean(name.value.trim() && apiUrl.value.trim() && portalUrl.value.trim()))

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : undefined)

async function load(context = refreshContext()) {
  const current = () => context.epoch === sessionEpoch.value
  try {
    const stored = await getRealmFederation(context.client)
    if (current()) apply(stored)
  } catch (error) {
    if (!current()) return
    if (codeOf(error) === 'federation_unset') firstSetup.value = true
    else if (codeOf(error) === 'realm_config_missing') failure.value = 'No realm configuration'
    else failure.value = apiErrorMessage(error)
  } finally {
    loading.value = false
  }
}

async function reload() {
  loading.value = true
  conflict.value = false
  failure.value = null
  saved.value = false
  await load()
}

onMounted(() => load())

function apply({ settings: stored, etag: version }: StoredFederation) {
  kept.value = { description: stored.description, contact: stored.contact, login_providers: stored.login_providers }
  name.value = stored.name
  apiUrl.value = stored.api_url
  portalUrl.value = stored.portal_url
  registryUrl.value = stored.registry_url ?? ''
  listed.value = stored.registration === 'enabled'
  mode.value = stored.accepted_realms.mode
  realms.value = stored.accepted_realms.mode === 'only' ? [...stored.accepted_realms.realms] : []
  etag.value = version
  firstSetup.value = false
  conflict.value = false
  if (!version) failure.value = 'Missing settings version. Editing unavailable.'
}

async function addRealm() {
  const value = address.value.trim()
  if (!value) return
  adding.value = true
  failure.value = null
  const result = await checkRealm(value)
  adding.value = false
  if (result.status !== 'ok') {
    failure.value = result.message
    return
  }
  if (result.realm.realmId === realm.value.id) failure.value = 'This is this realm.'
  else if (!realms.value.includes(result.realm.realmId)) realms.value = [...realms.value, result.realm.realmId]
  address.value = ''
}

async function save() {
  if (!editable.value) return
  saving.value = true
  conflict.value = false
  failure.value = null
  saved.value = false
  const context = refreshContext()
  try {
    const stored = await setRealmFederation(
      {
        ...kept.value,
        name: name.value.trim(),
        api_url: apiUrl.value.trim(),
        portal_url: portalUrl.value.trim(),
        registry_url: registryUrl.value.trim() || null,
        registration: listed.value ? 'enabled' : 'disabled',
        accepted_realms: mode.value === 'only' ? { mode: 'only', realms: realms.value } : { mode: mode.value },
      },
      etag.value,
      context.client,
    )
    assertCurrentSession(context.epoch)
    apply(stored)
    // The top bar shows the new name at once; others see it when their page reads it again.
    federationName.value = stored.settings.name.trim()
    saved.value = true
  } catch (error) {
    if (context.epoch !== sessionEpoch.value) return
    if (codeOf(error) === 'settings_changed') {
      conflict.value = true
      failure.value = 'Not saved. Settings changed elsewhere. Reload loads the current values.'
      return
    }
    failure.value = apiErrorMessage(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section aria-label="Federation">
    <div class="surface overflow-hidden">
    <Spinner v-if="loading" show-label label="Loading…" class="p-5 text-sm" />
    <fieldset v-else :disabled="!editable" class="min-w-0 divide-y divide-border-subtle">
      <div class="grid gap-4 p-5 sm:grid-cols-2">
        <div>
          <label for="federation-name" class="text-xs font-medium text-foreground">Realm name <span class="ml-1 font-normal text-muted-foreground">Public</span></label>
          <Input id="federation-name" v-model="name" placeholder="Example research realm" class="mt-1" />
        </div>
        <div>
          <label for="federation-portal" class="text-xs font-medium text-foreground">Portal address</label>
          <Input id="federation-portal" v-model="portalUrl" placeholder="https://portal.example.org" class="mt-1" />
        </div>
        <div>
          <label for="federation-api" class="text-xs font-medium text-foreground">Public API address</label>
          <Input id="federation-api" v-model="apiUrl" placeholder="https://api.example.org/api/v1" class="mt-1" />
        </div>
        <div>
          <label for="federation-registry" class="text-xs font-medium text-foreground">Registry address</label>
          <Input id="federation-registry" v-model="registryUrl" placeholder="No registry" class="mt-1" />
        </div>
      </div>
      <label class="flex items-center justify-between gap-6 px-5 py-3">
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">List in registry</span>
          <span v-if="!registryUrl.trim()" class="block type-secondary">Registry address required</span>
        </span>
        <Switch
          :checked="listed && Boolean(registryUrl.trim())"
          :disabled="!registryUrl.trim()"
          aria-label="List this realm in the registry"
          @update:checked="listed = $event"
        />
      </label>
      <div class="space-y-2 p-5" role="radiogroup" aria-labelledby="federation-sign-in">
        <p id="federation-sign-in" class="pb-1 text-sm font-medium text-foreground">External realm sign-in</p>
        <label class="flex items-center gap-3 rounded-lg border px-4 py-3 text-sm" :class="mode === 'none' ? 'border-chosen-edge bg-chosen' : 'border-border hover:bg-muted/40'"><input v-model="mode" type="radio" value="none" /> No realms</label>
        <label class="flex items-center gap-3 rounded-lg border px-4 py-3 text-sm" :class="mode === 'only' ? 'border-chosen-edge bg-chosen' : 'border-border hover:bg-muted/40'"><input v-model="mode" type="radio" value="only" /> Selected realms</label>
        <div v-if="mode === 'only'" class="space-y-2 py-1 pl-11">
          <div v-for="realmId in realms" :key="realmId" class="flex items-center gap-2">
            <RealmTag :realm-id="realmId" :name="knownRealm(realmId)?.name" />
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground"
              :aria-label="`Remove ${knownRealm(realmId)?.name ?? realmId}`"
              @click="realms = realms.filter((entry) => entry !== realmId)"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
          <form class="flex gap-2" @submit.prevent="addRealm">
            <label for="federation-realm-address" class="sr-only">Realm address</label>
            <Input id="federation-realm-address" v-model="address" placeholder="https://realm.example.org" />
            <Button type="submit" variant="outline" :disabled="!address.trim() || adding">
              <Spinner v-if="adding" class="text-current" aria-hidden="true" /><Plus v-else class="h-4 w-4" /> Add
            </Button>
          </form>
        </div>
        <label class="flex items-start gap-3 rounded-lg border px-4 py-3 text-sm" :class="mode === 'any' ? 'border-chosen-edge bg-chosen' : 'border-border hover:bg-muted/40'">
          <input v-model="mode" type="radio" value="any" class="mt-0.5" />
          <span>Any realm<span v-if="mode === 'any'" class="block type-secondary">Anyone with a realm can sign in here</span></span>
        </label>
      </div>
    </fieldset>
    <footer class="flex items-center justify-between gap-6 border-t border-border-subtle px-5 py-3">
      <p class="min-w-0 text-[13px] leading-[18px]" :class="failure ? 'text-destructive' : 'text-status-ok'" role="status">{{ failure ?? (saved ? 'Saved' : '') }}</p>
      <div class="flex shrink-0 items-center gap-2">
        <Button v-if="conflict" variant="outline" size="sm" :disabled="saving || loading" @click="reload">Reload</Button>
        <Button size="sm" :disabled="!editable || !ready || saving || loading" @click="save">
          <Spinner v-if="saving" class="text-current" aria-hidden="true" /><Save v-else class="h-4 w-4" /> Save
        </Button>
      </div>
    </footer>
    </div>
  </section>
</template>
