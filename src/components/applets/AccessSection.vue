<script setup lang="ts">
// Who may open an applet and whether guests may send its forms. The node knows three kinds of
// access; a change goes live with a request for approval. Guests are set by a group admin.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Switch from '@/components/ui/Switch.vue'
import { requestApproval, setGuests, type AppletAccess, type GuestPolicy } from '@/lib/api/applets'
import { ACCESS_ORDER, ACCESS_WORDS, guestWords } from '@/lib/applets/access'
import { askRequest } from '@/lib/applets/asking'
import { mayGuests, mayRequest } from '@/lib/applets/rights'
import { formatDate, formatNumber } from '@/lib/utils'
import { Users } from '@lucide/vue'
import GuestsDialog from './GuestsDialog.vue'
import { useWorkspace } from './workspace'

const { applet, access, features, record, change } = useWorkspace()
const hosting = computed(() => record.settings.value?.hosting ?? null)
const alive = computed(() => applet.value.lifecycle !== 'taken_down')
const words = computed(() => ACCESS_WORDS[applet.value.access])
const pending = computed(() => applet.value.pending)
const asked = computed(() => (pending.value && pending.value.access !== applet.value.access ? ACCESS_WORDS[pending.value.access] : null))
const canAsk = computed(() => Boolean(hosting.value) && mayRequest(applet.value, access.value, features.value))

// Guests matter for an applet that takes in files or starts work, or once they are set.
const takes = computed(() => {
  const grants = [applet.value.grants, pending.value?.grants]
  return applet.value.guests !== null || grants.some((entry) => Boolean(entry?.submissions || entry?.start))
})
const guestsSet = computed(() => mayGuests(access.value, record.settings.value))
// Turning guests off needs a group admin; the node takes it also where it no longer allows guests.
const guestsOff = computed(() => access.value.write === true && access.value.admin === true && applet.value.guests !== null)
const guestLines = computed(() => guestWords(applet.value.guests, applet.value.guest_deletion_at))
const deletedFrom = computed(() => formatDate(applet.value.guest_deletion_at ?? ''))
// What becomes of the files that guests sent before, once guests are turned off.
const filesAfter = computed(() => {
  if (deletedFrom.value) return `Files they sent before are still deleted, not before ${deletedFrom.value}.`
  const days = applet.value.guests?.expiry_days
  return days ? `Files they sent before are kept ${formatNumber(days)} ${days === 1 ? 'day' : 'days'}.` : 'What they sent stays.'
})

const choosing = ref(false)
const choice = ref<AppletAccess>('private')
const chooseError = ref<string | null>(null)
function openChoice() {
  choice.value = pending.value?.access ?? applet.value.access
  chooseError.value = null
  choosing.value = true
}
const target = computed(() => askRequest(applet.value, { access: choice.value }))
async function saveChoice() {
  const request = target.value
  if (!request) return
  chooseError.value = null
  const label = ACCESS_WORDS[choice.value].label.toLowerCase()
  const result = await change('access', (client, current) => requestApproval(current.applet_id, request, current.revision, client), () => `Version ${request.version} waits for approval with access for ${label}.`, 'version', 'dialog')
  if (result.ok) choosing.value = false
  else chooseError.value = result.text
}

const editing = ref(false)
// The form keeps the settings it was opened with, so it is saved only over that revision.
let guestsRevision = 0
watch(editing, (open) => {
  if (open) guestsRevision = applet.value?.revision ?? 0
}, { flush: 'sync' })
const turningOff = ref(false)
const offError = ref<string | null>(null)
function toggleGuests(on: boolean) {
  if (on) editing.value = true
  else {
    offError.value = null
    turningOff.value = true
  }
}
async function saveGuests(policy: GuestPolicy, done: (text: string | null) => void) {
  const result = await change('guests', (client, current) => setGuests(current.applet_id, policy, guestsRevision, client), (next) => `Guests may send the forms of ${next.name} now, within their caps.`, 'applet', 'dialog')
  if (result.ok) editing.value = false
  done(result.ok ? null : result.text)
}
async function confirmOff() {
  const result = await change('guests', (client, current) => setGuests(current.applet_id, null, current.revision, client), (next) => `Guests can no longer send the forms of ${next.name}.`, 'applet', 'dialog')
  if (result.ok) turningOff.value = false
  else offError.value = result.text
}
</script>

<template>
  <section data-applet-access>
    <SectionHeading title="Access" :icon="Users" info="A change of access goes live with a request for approval." />
    <div class="surface px-5 py-1">
      <ul class="divide-y divide-border-subtle">
        <li class="flex flex-wrap items-center gap-4 py-3">
          <div class="min-w-0 flex-1">
            <div class="text-sm font-medium text-foreground" data-applet-access-now>{{ words?.label ?? 'Not known' }}</div>
            <div v-if="words" class="text-xs text-muted-foreground">{{ words.visitors }} {{ words.submissions }}</div>
            <div v-if="asked && pending" class="mt-0.5 text-xs text-foreground" data-applet-access-asked>Version {{ pending.version }} waits for approval for {{ asked.label.toLowerCase() }}.</div>
          </div>
          <Button v-if="canAsk && alive" variant="outline" size="sm" @click="openChoice">Change</Button>
        </li>
        <li v-if="takes || deletedFrom" class="py-3" data-applet-guests>
          <div class="flex flex-wrap items-center gap-4">
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium text-foreground">Guests without an account</div>
              <div v-if="!applet.guests" class="text-xs text-muted-foreground">
                <template v-if="takes">{{ hosting && !hosting.guests ? 'This node takes no guest submissions.' : 'Off. Visitors sign in to send forms and files.' }}</template>
                <template v-if="takes && access.admin !== true && (!hosting || hosting.guests)"> A group admin sets this.</template>
                <template v-if="deletedFrom"> Files that guests sent before are deleted, not before {{ deletedFrom }}.</template>
              </div>
            </div>
            <Button v-if="applet.guests && guestsSet && alive" variant="outline" size="sm" @click="editing = true">Change caps</Button>
            <Switch
              v-if="takes && alive && (applet.guests ? guestsOff : guestsSet)"
              :checked="applet.guests !== null"
              aria-label="Guests may send forms"
              :disabled="record.acting.value === 'guests'"
              @update:checked="toggleGuests"
            />
          </div>
          <dl v-if="applet.guests" class="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
            <template v-for="[label, text] in guestLines" :key="label">
              <dt class="text-muted-foreground">{{ label }}</dt>
              <dd class="text-foreground">{{ text }}</dd>
            </template>
          </dl>
        </li>
      </ul>
    </div>

    <Dialog :open="choosing" @update:open="(open: boolean) => (choosing = open)">
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="Users">Who may open {{ applet.name }}</DialogTitle>
          <DialogDescription v-if="target">This asks for approval of version {{ target.version }}. Until it is approved, it stays as it is now.</DialogDescription>
        </DialogHeader>
        <fieldset>
          <legend class="sr-only">Access</legend>
          <div class="grid gap-1.5">
            <label
              v-for="kind in ACCESS_ORDER"
              :key="kind"
              class="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-sm"
              :class="choice === kind ? 'border-chosen-edge bg-chosen' : 'border-input hover:bg-muted/50'"
            >
              <input type="radio" name="applet-access" class="accent-primary" :checked="choice === kind" @change="choice = kind" />
              <span class="min-w-0 flex-1">
                <span class="block font-medium text-foreground">{{ ACCESS_WORDS[kind].label }}</span>
                <span class="block text-xs text-muted-foreground">{{ ACCESS_WORDS[kind].visitors }} {{ ACCESS_WORDS[kind].submissions }}</span>
              </span>
            </label>
          </div>
        </fieldset>
        <Notice v-if="chooseError" tone="error">{{ chooseError }}</Notice>
        <DialogFooter>
          <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
          <Button :disabled="!target || record.acting.value === 'access'" data-applet-access-save @click="saveChoice">
            <Spinner v-if="record.acting.value === 'access'" label="Asking for approval" class="text-current" /> Ask for approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <GuestsDialog :open="editing" :guests="applet.guests" :busy="record.acting.value === 'guests'" @update:open="(open: boolean) => (editing = open)" @save="saveGuests" />
    <ConfirmDialog
      :open="turningOff"
      title="Turn guest submissions off"
      :description="`People without an account can no longer send forms and files. ${filesAfter}`"
      confirm-label="Turn off"
      :busy="record.acting.value === 'guests'"
      :error="offError"
      @update:open="(open: boolean) => (turningOff = open)"
      @confirm="confirmOff"
    />
  </section>
</template>
