<script setup lang="ts">
// Which other sites may show the applet in a frame. The switch and removing a site take effect at
// once; a new site needs a request for approval, as the node keeps only approved sites.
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
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import Switch from '@/components/ui/Switch.vue'
import { requestApproval, setEmbedding } from '@/lib/api/applets'
import { addressOf } from '@/lib/applets/access'
import { askRequest, siteOrigin, waitingSites } from '@/lib/applets/asking'
import { mayEmbed, mayRequest } from '@/lib/applets/rights'
import { Frame, Globe, Plus, Trash2 } from '@lucide/vue'
import { useWorkspace } from './workspace'

const { applet, access, features, record, change } = useWorkspace()
const hosting = computed(() => record.settings.value?.hosting ?? null)
const alive = computed(() => applet.value.lifecycle !== 'taken_down')
const embedding = computed(() => applet.value.embedding)
const writes = computed(() => access.value.write === true && alive.value)
// Switching it on needs a node that allows embedding; switching it off is always open to an editor.
const canSwitch = computed(() => alive.value && (embedding.value.enabled ? writes.value : mayEmbed(access.value, record.settings.value)))
const canAdd = computed(() => alive.value && Boolean(hosting.value?.embedding) && mayRequest(applet.value, access.value, features.value))
const waiting = computed(() => waitingSites(applet.value))
const nodeRefuses = computed(() => hosting.value !== null && !hosting.value.embedding)
const snippet = computed(() => `<iframe src="${addressOf(applet.value.host)}" title="${applet.value.name.replace(/"/g, '')}" width="100%" height="600" style="border:0"></iframe>`)

function toggle(on: boolean) {
  void change('embed', (client, current) => setEmbedding(current.applet_id, { enabled: on, origins: current.embedding.origins }, current.revision, client), (next) => (next.embedding.enabled ? `Approved sites may show ${next.name} in a frame now.` : `No other site may show ${next.name} in a frame now.`))
}

const removing = ref<string | null>(null)
const removeError = ref<string | null>(null)
async function confirmRemove() {
  const site = removing.value
  if (!site) return
  removeError.value = null
  const result = await change('embed', (client, current) => setEmbedding(current.applet_id, { enabled: current.embedding.enabled, origins: current.embedding.origins.filter((entry) => entry !== site) }, current.revision, client), () => `${site} may no longer show it in a frame.`, 'applet', 'dialog')
  if (result.ok) removing.value = null
  else removeError.value = result.text
}

const adding = ref(false)
const site = ref('')
const addError = ref<string | null>(null)
const origin = computed(() => siteOrigin(site.value))
const target = computed(() => {
  if (!origin.value) return null
  const current = applet.value.pending?.origins ?? embedding.value.origins
  return askRequest(applet.value, { origins: current.includes(origin.value) ? current : [...current, origin.value] })
})
function openAdd() {
  site.value = ''
  addError.value = null
  adding.value = true
}
async function saveAdd() {
  const request = target.value
  const asked = origin.value
  if (!request || !asked) return
  addError.value = null
  const result = await change('site', (client, current) => requestApproval(current.applet_id, request, current.revision, client), () => `${asked} waits for approval with version ${request.version}.`, 'version', 'dialog')
  if (result.ok) adding.value = false
  else addError.value = result.text
}
</script>

<template>
  <section data-applet-embedding>
    <SectionHeading title="On other sites" :icon="Frame">
      <template v-if="canAdd" #actions>
        <Button variant="outline" size="sm" data-applet-site-add @click="openAdd"><Plus class="h-3.5 w-3.5" /> Add a site</Button>
      </template>
    </SectionHeading>
    <div class="surface px-5 py-1">
      <ul class="divide-y divide-border-subtle">
        <li class="flex items-center gap-4 py-3">
          <div class="min-w-0 flex-1">
            <div class="text-sm font-medium text-foreground">Other sites may show it in a frame</div>
            <div class="text-xs text-muted-foreground">
              <template v-if="nodeRefuses && !embedding.enabled">This node does not let other sites frame applets.</template>
              <template v-else-if="embedding.enabled">Yes, the approved sites below.</template>
              <template v-else>No. Turned on, only approved sites may.</template>
            </div>
          </div>
          <Switch v-if="canSwitch" :checked="embedding.enabled" aria-label="Other sites may show it in a frame" :disabled="record.acting.value === 'embed'" data-applet-embed-switch @update:checked="toggle" />
        </li>
        <li class="py-3">
          <div class="text-sm font-medium text-foreground">Approved sites</div>
          <p v-if="!embedding.origins.length && !waiting.length" class="text-xs text-muted-foreground">None yet. A new site needs a request for approval.</p>
          <ul v-else class="mt-1 space-y-1">
            <li v-for="entry in embedding.origins" :key="entry" class="flex min-h-8 items-center gap-2" data-applet-site>
              <span class="min-w-0 flex-1 break-all font-mono text-[12.5px] text-foreground">{{ entry }}</span>
              <Button v-if="writes" variant="ghost" size="sm" :aria-label="`Remove ${entry}`" @click="removeError = null; removing = entry"><Trash2 class="h-3.5 w-3.5" /> Remove</Button>
            </li>
            <li v-for="entry in waiting" :key="`waiting-${entry}`" class="flex min-h-8 flex-wrap items-center gap-2" data-applet-site-waiting>
              <span class="min-w-0 flex-1 break-all font-mono text-[12.5px] text-foreground">{{ entry }}</span>
              <StatusPill state="Waiting for approval" tone="attention" />
            </li>
          </ul>
        </li>
        <li v-if="embedding.enabled && embedding.origins.length" class="py-3">
          <div class="flex items-center gap-2">
            <span class="flex-1 text-sm font-medium text-foreground">Snippet for those sites</span>
            <CopyButton :value="snippet" label="Copy the snippet" />
          </div>
          <pre class="mt-1 whitespace-pre-wrap break-all rounded-md bg-muted px-3 py-2 font-mono text-[12px] text-foreground">{{ snippet }}</pre>
        </li>
      </ul>
    </div>

    <Dialog :open="adding" @update:open="(open: boolean) => (adding = open)">
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="Globe">Add a site</DialogTitle>
          <DialogDescription>The site may show {{ applet.name }} in a frame once it is approved.<template v-if="target"> This asks for approval of version {{ target.version }}, with everything else as it is.</template></DialogDescription>
        </DialogHeader>
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Site address</span>
          <Input v-model="site" class="mt-1" placeholder="https://wiki.example.org" aria-label="Site address" spellcheck="false" data-applet-site-input />
        </label>
        <p v-if="site.trim() && !origin" class="text-xs text-destructive">Use https:// and the host only, without a path.</p>
        <Notice v-if="addError" tone="error">{{ addError }}</Notice>
        <DialogFooter>
          <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
          <Button :disabled="!target || record.acting.value === 'site'" data-applet-site-save @click="saveAdd">
            <Spinner v-if="record.acting.value === 'site'" label="Asking for approval" class="text-current" /> Ask for approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog
      :open="Boolean(removing)"
      :title="`Remove ${removing ?? 'the site'}?`"
      description="Pages on that site can no longer show the applet in a frame. Adding it back needs a new approval."
      confirm-label="Remove"
      :busy="record.acting.value === 'embed'"
      :error="removeError"
      @update:open="(open: boolean) => { if (!open) removing = null }"
      @confirm="confirmRemove"
    />
  </section>
</template>
