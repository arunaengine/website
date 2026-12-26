<script setup lang="ts">
// The Versions tab: every version with its state, commit and who made and approved it, Release static
// files and Request approval above, and a menu per version to show its changes, ask for it, roll back
// to it or take it down. A person who may only read sees the list without any changing step.
import { computed, ref, watch } from 'vue'
import { Ban, CircleCheck, Ellipsis, Eye, GitCompare, Pencil, RotateCcw, Send, Tag, History } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ListPager from '@/components/ui/ListPager.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import KindTile from '@/components/compute/KindTile.vue'
import { usePersonName } from '@/components/plugins/usePlugins'
import { useAruna } from '@/composables/useAruna'
import { rollbackVersion, takeDown, type AppletVersion } from '@/lib/api/applets'
import { noPreviewWhy, previewAddress, previewedVersion } from '@/lib/applets/preview'
import { mayPreview, mayRelease, mayRequest } from '@/lib/applets/rights'
import { versionState } from '@/lib/applets/states'
import { askedVersion, commitText, KEPT_TEXT, REQUEST_LABELS, takeDownText, versionActions, type VersionActions } from '@/lib/applets/versions'
import { formatDateTime } from '@/lib/utils'
import { useWorkspace } from '../workspace'
import ChangesDialog from './ChangesDialog.vue'
import ReleaseDialog from './ReleaseDialog.vue'
import RequestDialog from './RequestDialog.vue'

const { applet, access, features, record, change } = useWorkspace()
const personName = usePersonName()
const hosting = computed(() => Boolean(record.settings.value?.hosting))
const canRelease = computed(() => hosting.value && mayRelease(applet.value, access.value, features.value))
const canAsk = computed(() => hosting.value && !applet.value.pending && askedVersion(applet.value) !== null && mayRequest(applet.value, access.value, features.value))
const building = computed(() => Boolean(record.settings.value?.building))

const ordered = computed(() => [...applet.value.versions].sort((left, right) => right.version - left.version))
const page = ref(1)
const size = ref(10)
const shownRows = computed(() => (ordered.value.length > 10 ? ordered.value.slice((page.value - 1) * size.value, page.value * size.value) : ordered.value))
watch(() => ordered.value.length, (count) => {
  const last = Math.max(1, Math.ceil(count / size.value))
  if (page.value > last) page.value = last
})

const steps = (version: AppletVersion): VersionActions => versionActions(applet.value, version, access.value, features.value, hosting.value)
const anyStep = (version: AppletVersion) => Object.values(steps(version)).some(Boolean)
const state = (version: AppletVersion) => versionState(version, applet.value)

// Preview opens the applet's own address in a new tab, on the one version a preview shows there.
const { userInfo } = useAruna()
const previewer = computed(() => mayPreview(applet.value, userInfo.value?.user.user_id ?? null, access.value, record.settings.value))
const previewed = computed(() => (previewer.value ? previewedVersion(applet.value) : null))
const previewWhy = computed(() => {
  const other = previewer.value ? applet.value.versions.find((entry) => entry.state === 'private' && entry.version !== previewed.value) : null
  return other ? noPreviewWhy(applet.value, other.version) : null
})

const releasing = ref(false)
const asking = ref(false)
const askedFor = ref<number | null>(null)
function ask(version: number | null) {
  askedFor.value = version
  asking.value = true
}
const showing = ref(false)
const shownVersion = ref(0)
function show(version: number) {
  shownVersion.value = version
  showing.value = true
}

// Roll back and take down ask first; the confirmation shows its own failure.
const confirming = ref<{ kind: 'rollback' | 'takedown'; version: number } | null>(null)
const confirmError = ref<string | null>(null)
const confirmBusy = computed(() => Boolean(confirming.value && record.acting.value === `${confirming.value.kind}:${confirming.value.version}`))
function confirmStep(kind: 'rollback' | 'takedown', version: number) {
  confirmError.value = null
  confirming.value = { kind, version }
}
async function confirmed() {
  const asked = confirming.value
  if (!asked) return
  confirmError.value = null
  const { kind, version } = asked
  const result = kind === 'rollback'
    ? await change(`rollback:${version}`, (client, current) => rollbackVersion(current.applet_id, version, current.revision, client), (next) => (next.lifecycle === 'paused' ? `Version ${version} is chosen. ${next.name} is paused and serves it once it is resumed.` : `${next.name} serves version ${version} again.`), 'version', 'dialog')
    : await change(`takedown:${version}`, (client, current) => takeDown(current.applet_id, version, current.revision, client), () => `Version ${version} is taken down.`, 'version', 'dialog')
  if (result.ok) confirming.value = null
  else confirmError.value = result.text
}
const confirmTitle = computed(() => (confirming.value?.kind === 'rollback' ? `Roll back to version ${confirming.value.version}?` : `Take version ${confirming.value?.version} down?`))
const confirmText = computed(() => {
  const asked = confirming.value
  if (!asked) return ''
  return asked.kind === 'rollback' ? `It serves version ${asked.version}${applet.value.lifecycle === 'paused' ? ' once it is resumed,' : ''} with the access and grants approved now.` : takeDownText(applet.value, asked.version)
})
</script>

<template>
  <section data-applet-versions>
    <SectionHeading title="Versions" :icon="History" :count="String(applet.versions.length)" :info="KEPT_TEXT">
      <template v-if="canRelease || canAsk" #actions>
        <Button v-if="canAsk" variant="outline" size="sm" data-versions-ask @click="ask(askedVersion(applet))"><Send class="h-3.5 w-3.5" /> Request approval</Button>
        <Button v-if="canRelease" variant="outline" size="sm" data-versions-release @click="releasing = true"><Tag class="h-3.5 w-3.5" /> Release static files</Button>
      </template>
    </SectionHeading>
    <div class="surface overflow-hidden">
      <EmptyState
        v-if="!ordered.length"
        compact
        class="rounded-none border-0 shadow-none"
        title="No versions yet"
        :description="applet.repository === null ? 'This applet has no source repository, so it takes no new versions here.' : building ? 'Build a draft and keep it, or release the static files of a commit.' : 'Release the static files of a commit. This node builds nothing.'"
      />
      <div v-else class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="hidden w-12 pl-5 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th>
              <th class="pl-5">Version</th>
              <th>State</th>
              <th class="hidden md:table-cell">Commit</th>
              <th class="hidden lg:table-cell">Created by</th>
              <th class="hidden whitespace-nowrap lg:table-cell">Created at</th>
              <th class="hidden xl:table-cell">Approved by</th>
              <th class="text-right"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="version in shownRows" :key="version.version" :data-version-row="version.version">
              <td class="hidden w-12 pl-5 pr-0 sm:table-cell"><KindTile :icon="History" :tone="version.state === 'approved' ? 'neutral' : 'muted'" label="Version" /></td>
              <td class="whitespace-nowrap pl-5 font-medium text-foreground">Version&nbsp;{{ version.version }}</td>
              <td class="whitespace-nowrap">
                <StatusPill v-if="state(version).tone === 'done'" :state="state(version).label" tone="done" />
                <StatusPill v-else :state="state(version).label" :tone="state(version).tone" />
              </td>
              <td class="hidden whitespace-nowrap font-mono text-xs md:table-cell" :title="version.commit ?? undefined">{{ commitText(version.commit) }}</td>
              <td class="hidden whitespace-nowrap text-[13px] lg:table-cell">{{ personName(version.created_by) }}</td>
              <td class="hidden whitespace-nowrap text-[13px] tabular-nums lg:table-cell">{{ formatDateTime(version.created_at) }}</td>
              <td class="hidden whitespace-nowrap text-[13px] xl:table-cell">{{ version.approved_by ? personName(version.approved_by) : 'Not approved' }}</td>
              <td class="whitespace-nowrap pr-4 text-right">
                <Button v-if="version.version === previewed" variant="outline" size="sm" class="mr-1.5" as-child>
                  <a :href="previewAddress(applet)" target="_blank" rel="noopener noreferrer" :aria-label="`Preview version ${version.version} in a new tab`" data-version-preview><Eye class="h-3.5 w-3.5" /> Preview</a>
                </Button>
                <DropdownMenu v-if="anyStep(version)">
                  <DropdownMenuTrigger as-child>
                    <Button variant="outline" size="icon" class="h-8 w-8" :title="`More for version ${version.version}`" :aria-label="`More for version ${version.version}`" data-version-menu><Ellipsis class="size-3.5" /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem v-if="steps(version).changes" @click="show(version.version)"><GitCompare class="h-3.5 w-3.5" /> Show changes</DropdownMenuItem>
                    <DropdownMenuItem v-if="steps(version).request" @click="ask(version.version)"><component :is="steps(version).request === 'ask' ? Send : Pencil" class="h-3.5 w-3.5" /> {{ REQUEST_LABELS[steps(version).request!] }}</DropdownMenuItem>
                    <DropdownMenuItem v-if="steps(version).rollback" @click="confirmStep('rollback', version.version)"><RotateCcw class="h-3.5 w-3.5" /> Roll back to this version</DropdownMenuItem>
                    <template v-if="steps(version).takeDown">
                      <DropdownMenuSeparator />
                      <DropdownMenuItem class="text-destructive focus:text-destructive" @click="confirmStep('takedown', version.version)"><Ban class="h-3.5 w-3.5" /> Take this version down</DropdownMenuItem>
                    </template>
                  </DropdownMenuContent>
                </DropdownMenu>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="ordered.length > 10" class="border-t border-border-subtle px-4 py-2"><ListPager v-model:page="page" v-model:page-size="size" :total="ordered.length" /></div>
    </div>
    <p v-if="previewWhy" class="mt-3 text-xs text-muted-foreground" data-versions-no-preview>{{ previewWhy }}</p>

    <ReleaseDialog v-model:open="releasing" />
    <RequestDialog v-model:open="asking" :version="askedFor" />
    <ChangesDialog v-model:open="showing" :applet="applet" :version="shownVersion" />
    <ConfirmDialog
      :open="Boolean(confirming)"
      :title="confirmTitle"
      :description="confirmText"
      :confirm-label="confirming?.kind === 'rollback' ? 'Roll back' : 'Take down'"
      :busy="confirmBusy"
      :error="confirmError"
      @update:open="(open: boolean) => { if (!open) confirming = null }"
      @confirm="confirmed"
    />
  </section>
</template>
