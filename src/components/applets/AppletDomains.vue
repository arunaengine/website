<script setup lang="ts">
// The Domains tab: custom domains with the records to set at the domain's registrar, a check now and
// removal. A domain another applet serves is taken when it is added; its check then fails.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { addDomain, removeDomain, verifyDomain, type CustomDomain } from '@/lib/api/applets'
import { DOMAIN_NOTES } from '@/lib/applets/access'
import { checkText } from '@/lib/applets/outcome'
import { mayAddDomain } from '@/lib/applets/rights'
import { domainState } from '@/lib/applets/states'
import { formatDateTime } from '@/lib/utils'
import { CircleCheck, Globe, Plus, ShieldCheck, Trash2 } from '@lucide/vue'
import { useWorkspace } from './workspace'

const { applet, access, features, record, change } = useWorkspace()
const hosting = computed(() => record.settings.value?.hosting ?? null)
const alive = computed(() => applet.value.lifecycle !== 'taken_down')
const writes = computed(() => alive.value && access.value.write === true)
const canAdd = computed(() => alive.value && mayAddDomain(access.value, features.value, record.settings.value))
const records = (domain: CustomDomain) => [
  { label: 'TXT record name', value: `_aruna-verify.${domain.host}` },
  { label: 'TXT record value', value: domain.txt_value },
  { label: 'CNAME target', value: applet.value.host },
]

// The node answers the state the check left; the line above the tabs says what it found.
async function verify(host: string) {
  await change(`verify:${host}`, async (client, current) => {
    await verifyDomain(current.applet_id, host, client)
    return null
  }, (next) => `${host}: ${checkText(next.domains.find((domain) => domain.host === host)?.state ?? 'pending')}`, 'domain')
}

const adding = ref(false)
const host = ref('')
const addError = ref<string | null>(null)
const added = ref<CustomDomain | null>(null)
const addedCheck = ref<string | null>(null)
function openAdd() {
  host.value = ''
  addError.value = null
  added.value = null
  addedCheck.value = null
  adding.value = true
}
async function saveAdd() {
  const asked = host.value.trim().toLowerCase()
  if (!asked) return
  addError.value = null
  let answer: CustomDomain | null = null
  const result = await change('domain-add', async (client, current) => {
    answer = await addDomain(current.applet_id, asked, client)
    return null
  }, () => `${asked} waits for its check.`, 'domain', 'dialog')
  if (result.ok) added.value = answer
  else addError.value = result.text
}
async function checkAdded() {
  const domain = added.value
  if (!domain) return
  let found: CustomDomain | null = null
  const result = await change(`verify:${domain.host}`, async (client, current) => {
    found = await verifyDomain(current.applet_id, domain.host, client)
    return null
  }, () => `${domain.host} was checked.`, 'domain', 'dialog')
  addedCheck.value = result.ok && found ? checkText((found as CustomDomain).state) : result.text
  if (result.ok && (found as CustomDomain | null)?.state === 'active') adding.value = false
}

const removing = ref<string | null>(null)
const removeError = ref<string | null>(null)
async function confirmRemove() {
  const target = removing.value
  if (!target) return
  removeError.value = null
  const result = await change(`remove:${target}`, async (client, current) => {
    await removeDomain(current.applet_id, target, client)
    return null
  }, () => `${target} was removed. It serves nothing from now on.`, 'domain', 'dialog')
  if (result.ok) removing.value = null
  else removeError.value = result.text
}
</script>

<template>
  <section data-applet-domains>
    <SectionHeading title="Custom domains" :icon="Globe" :count="String(applet.domains.length)">
      <template v-if="canAdd" #actions>
        <Button variant="outline" size="sm" data-applet-domain-add @click="openAdd"><Plus class="h-3.5 w-3.5" /> Add a domain</Button>
      </template>
    </SectionHeading>
    <Notice v-if="hosting && !hosting.custom_domains" tone="warning" class="mb-3">This node does not serve custom domains now, so the domains below serve nothing.</Notice>
    <div v-if="applet.domains.length" class="space-y-4">
      <div v-for="domain in applet.domains" :key="domain.host" class="surface" :data-applet-domain="domain.host">
        <div class="flex flex-wrap items-center gap-2 px-5 py-3">
          <span class="min-w-0 break-all font-mono text-sm font-semibold text-foreground">{{ domain.host }}</span>
          <StatusPill v-if="domainState(domain).tone === 'done'" :state="domainState(domain).label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
          <StatusPill v-else :state="domainState(domain).label" :tone="domainState(domain).tone" />
          <span class="flex-1" />
          <Button v-if="writes" variant="outline" size="sm" :disabled="record.acting.value === `verify:${domain.host}`" data-applet-domain-verify @click="verify(domain.host)">
            <Spinner v-if="record.acting.value === `verify:${domain.host}`" label="Checking" class="text-current" /><ShieldCheck v-else class="h-3.5 w-3.5" /> Check now
          </Button>
          <Button v-if="writes" variant="ghost" size="sm" :aria-label="`Remove ${domain.host}`" @click="removeError = null; removing = domain.host"><Trash2 class="h-3.5 w-3.5" /> Remove</Button>
        </div>
        <div class="space-y-3 border-t border-border-subtle px-5 py-4">
          <dl v-if="domain.state !== 'active'" class="grid gap-3 sm:grid-cols-3">
            <div v-for="entry in records(domain)" :key="entry.label" class="min-w-0">
              <dt class="type-label">{{ entry.label }}</dt>
              <dd class="mt-1 flex items-start gap-1"><span class="min-w-0 break-all font-mono text-[12.5px] text-foreground">{{ entry.value }}</span><CopyButton :value="entry.value" :label="`Copy the ${entry.label}`" /></dd>
            </div>
          </dl>
          <p class="text-xs text-muted-foreground" data-applet-domain-note>
            Last check {{ formatDateTime(domain.checked_at) }}. {{ DOMAIN_NOTES[domain.state] }}
          </p>
        </div>
      </div>
    </div>
    <div v-else class="surface">
      <EmptyState compact class="rounded-none border-0 shadow-none" title="No custom domains" :description="`It answers at ${applet.host}. A custom domain is a second address that you prove with a DNS record.`" />
    </div>

    <Dialog :open="adding" @update:open="(open: boolean) => (adding = open)">
      <DialogContent class="max-w-xl">
        <DialogHeader>
          <DialogTitle :icon="Globe">{{ added ? `Set the records of ${added.host}` : 'Add a domain' }}</DialogTitle>
          <DialogDescription v-if="added">Add both records where the DNS of {{ added.host }} is kept, then check. It serves once a check passes.</DialogDescription>
          <DialogDescription v-else>A subdomain you control, outside {{ hosting?.applet_domain ?? "the applets' own domain" }}. Sign-in always happens on the applet's own address.</DialogDescription>
        </DialogHeader>
        <template v-if="added">
          <dl class="grid gap-3">
            <div v-for="entry in records(added)" :key="entry.label" class="min-w-0">
              <dt class="type-label">{{ entry.label }}</dt>
              <dd class="mt-1 flex items-start gap-1"><span class="min-w-0 break-all font-mono text-[12.5px] text-foreground" :data-applet-record="entry.label">{{ entry.value }}</span><CopyButton :value="entry.value" :label="`Copy the ${entry.label}`" /></dd>
            </div>
          </dl>
          <Notice v-if="addedCheck" tone="info" data-applet-added-check>{{ addedCheck }}</Notice>
        </template>
        <template v-else>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Domain</span>
            <Input v-model="host" class="mt-1" placeholder="reads.lab.example.org" aria-label="Domain" spellcheck="false" data-applet-domain-input />
          </label>
          <Notice v-if="addError" tone="error">{{ addError }}</Notice>
        </template>
        <DialogFooter>
          <template v-if="added">
            <DialogClose as-child><Button variant="outline">Check later</Button></DialogClose>
            <Button :disabled="record.acting.value === `verify:${added.host}`" @click="checkAdded"><Spinner v-if="record.acting.value === `verify:${added.host}`" label="Checking" class="text-current" /> Check now</Button>
          </template>
          <template v-else>
            <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
            <Button :disabled="!host.trim() || record.acting.value === 'domain-add'" data-applet-domain-save @click="saveAdd"><Spinner v-if="record.acting.value === 'domain-add'" label="Adding" class="text-current" /> Add</Button>
          </template>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog
      :open="Boolean(removing)"
      :title="`Remove ${removing ?? 'the domain'}?`"
      description="It stops serving at once. Adding it again needs a new check."
      confirm-label="Remove"
      :busy="Boolean(removing && record.acting.value === `remove:${removing}`)"
      :error="removeError"
      @update:open="(open: boolean) => { if (!open) removing = null }"
      @confirm="confirmRemove"
    />
  </section>
</template>
