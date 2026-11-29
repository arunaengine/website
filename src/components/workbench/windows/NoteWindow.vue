<script setup lang="ts">
// A Note on the Desk: a text field at once, rendered Markdown when not editing. Where it is kept is
// asked at the first save (NoteSave.vue); from then on the window keeps the file and saves to it.
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { Check, Pencil, Save } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { getObjectText, headObject, putTextObject } from '@/composables/s3/objects'
import { referenceForNode } from '@/composables/s3/session'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { truncateMiddle } from '@/lib/utils'
import { useDeskWindow } from '../frame'
import type { FileRef } from '../types'
import { useNoteFile, writesBelow, type NoteIo, type NotePlace } from './note'
import NoteSave from './NoteSave.vue'

const MarkdownPreview = defineAsyncComponent({ loader: () => import('@/components/preview/MarkdownPreview.vue'), onError: asyncChunkError })

const win = useDeskWindow()
const { userInfo, sessionEpoch, apiBaseUrl, myGroups } = useAruna()
const { displayName } = useRealmNodes()

const stored = computed(() => win.spec.value.settings as { file?: FileRef; group?: string })
const place = computed<NotePlace | null>(() => {
  const file = stored.value.file
  return file?.nodeId ? { nodeId: file.nodeId, bucket: file.bucket, key: file.key } : null
})
// A saved note belongs to the group it was saved in; it is read only while that group is chosen.
const noteGroup = computed(() => stored.value.group ?? win.groupId.value)
const elsewhere = computed(() => Boolean(place.value && stored.value.group && stored.value.group !== win.groupId.value))
const userId = computed(() => userInfo.value?.user.user_id ?? null)
const scope = computed(() => (userId.value && noteGroup.value && !elsewhere.value ? `${apiBaseUrl.value}|${userId.value}|${sessionEpoch.value}|${noteGroup.value}` : null))
const draftKey = computed(() => (userId.value ? `aruna.workbench.note:${apiBaseUrl.value}:${userId.value}:${win.spec.value.id}` : null))

const group = () => noteGroup.value ?? ''
const io: NoteIo = {
  head: async (at) => {
    const head = await headObject(at.bucket, at.key, at.nodeId, undefined, await referenceForNode(at.nodeId, group()))
    return { version: head.versionId ?? null, etag: head.etag ?? null }
  },
  read: async (at) => getObjectText(at.bucket, at.key, at.nodeId, undefined, await referenceForNode(at.nodeId, group())),
  write: async (at, text) => {
    const written = await putTextObject(at.bucket, at.key, text, 'text/markdown; charset=utf-8', at.nodeId, await referenceForNode(at.nodeId, group()))
    return { version: written.versionId }
  },
}
const note = useNoteFile({
  place,
  scope,
  draftKey,
  io,
  placed: (at) => win.setSettings({ file: { nodeId: at.nodeId, bucket: at.bucket, key: at.key }, group: win.groupId.value }),
})
const { text, stage, failure, sending, outcome, restored, dirty } = note

const realmId = computed(() => userInfo.value?.realm.realm_id ?? '')
const roles = computed(() => userInfo.value?.groups.find((entry) => entry.group_id === noteGroup.value)?.roles ?? [])
const groupName = computed(() => myGroups.value.find((entry) => entry.id === noteGroup.value)?.name ?? 'this group')
// Before the first save: whether any bucket of the group may be written. After it: this file.
const mayWrite = computed(() => {
  if (!noteGroup.value) return false
  const at = place.value
  if (at) return ownRolesWrite(roles.value, `/${realmId.value}/g/${noteGroup.value}/data/${at.nodeId}/${at.bucket}/${at.key}`)
  return writesBelow(roles.value, `/${realmId.value}/g/${noteGroup.value}/data`)
})

const editing = ref(!place.value)
const asking = ref(false)
const taken = ref(false)
const field = ref<InstanceType<typeof Textarea> | null>(null)
const fileName = computed(() => place.value?.key.split('/').pop() ?? null)
const nodeName = computed(() => (place.value ? displayName(place.value.nodeId) : ''))

function focusField() {
  void nextTick(() => (field.value?.$el as HTMLTextAreaElement | undefined)?.focus())
}
onMounted(() => {
  if (editing.value) focusField()
})

async function save() {
  if (!place.value) {
    taken.value = false
    asking.value = true
    return
  }
  const result = await note.save()
  if (result?.kind === 'saved') editing.value = false
}

async function saveAt(at: NotePlace) {
  const result = await note.save(at)
  taken.value = result?.kind === 'taken'
  if (result && result.kind !== 'taken') asking.value = false
  if (result?.kind === 'saved') editing.value = false
}

function edit() {
  editing.value = true
  focusField()
}

watch([editing, dirty, mayWrite, stage, elsewhere], () => {
  const shown = !elsewhere.value && (stage.value === 'new' || stage.value === 'ready')
  if (!shown || !mayWrite.value) win.header.value = []
  else if (!editing.value) win.header.value = [{ label: 'Edit', icon: Pencil, run: edit }]
  else win.header.value = [dirty.value || !place.value ? { label: 'Save', icon: Save, run: () => void save() } : { label: 'Done', icon: Check, run: () => (editing.value = false) }]
}, { immediate: true })
watch([fileName, place], () => {
  win.fallback.value = fileName.value
  win.subtitle.value = place.value ? truncateMiddle(`${place.value.bucket}/${place.value.key.split('/').slice(0, -1).join('/')}`, 14, 14) : null
}, { immediate: true })

const problem = computed(() => {
  const found = failure.value
  if (!found || !place.value) return null
  if (found.kind === 'gone') return `${fileName.value} is no longer in ${place.value.bucket}.`
  if (found.kind === 'denied') return `You may no longer read ${place.value.bucket}.`
  if (found.kind === 'offline') return `${nodeName.value} does not answer, so this note cannot be read now.`
  return found.message
})
const said = computed(() => {
  const found = outcome.value
  if (!found) return null
  if (found.kind === 'saved') return dirty.value ? null : { text: 'Saved.', tone: 'quiet' }
  if (found.kind === 'refused') return { text: `${found.message} Your text is kept here.`, tone: 'error' }
  if (found.kind === 'unsent') return { text: found.failure === 'offline' ? `${nodeName.value} does not answer. Nothing was saved; your text is kept here.` : `${found.message} Nothing was saved; your text is kept here.`, tone: 'error' }
  if (found.kind === 'unconfirmed') return { text: `${nodeName.value} did not confirm the save. Your text is kept here; save again to check.`, tone: 'error' }
  if (found.kind === 'conflict') return { text: 'This file changed elsewhere since you opened it. Your text is kept here.', tone: 'error' }
  if (found.kind === 'deleted') return { text: 'This file was deleted elsewhere. Your text is kept here.', tone: 'error' }
  return null
})
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-2 px-4 pb-3" data-note>
    <p v-if="elsewhere" class="text-sm text-muted-foreground" data-note-line="elsewhere">Kept in {{ myGroups.find((entry) => entry.id === stored.group)?.name ?? 'another group' }}. Choose that group in the top bar to read it.</p>
    <Spinner v-else-if="stage === 'loading'" label="Loading the note" show-label />
    <template v-else-if="stage === 'unreadable'">
      <p class="text-sm text-muted-foreground" :data-note-line="failure?.kind">{{ problem }}</p>
      <div><Button variant="outline" size="sm" @click="note.load()">Try again</Button></div>
    </template>
    <template v-else>
      <Textarea
        v-if="editing && (mayWrite || !place)"
        ref="field"
        v-model="text"
        class="min-h-24 resize-none font-sans [field-sizing:content]"
        aria-label="Text of the note"
        placeholder="Write here. Markdown works: # starts a heading, - a list."
        data-note-text
      />
      <div v-else-if="text.trim()" data-note-shown>
        <MarkdownPreview :text="text" class="max-h-none! overflow-visible! rounded-none! border-0! bg-transparent! p-0!" />
      </div>
      <p v-else class="text-sm text-muted-foreground">This note is empty.</p>
      <p v-if="!mayWrite && !place" class="text-xs text-muted-foreground" data-note-line="reader">You may only read in {{ groupName }}, so this note cannot be saved.</p>
      <p v-else-if="said" class="text-xs" :class="said.tone === 'error' ? 'text-destructive' : 'text-muted-foreground'" :data-note-said="outcome?.kind">{{ said.text }}</p>
      <p v-else-if="restored" class="text-xs text-muted-foreground" data-note-line="restored">Your text from before is not saved yet.</p>
      <p v-else-if="sending" class="flex items-center gap-1.5 text-xs text-muted-foreground"><Spinner label="Saving" /> Saving…</p>
      <p v-else-if="dirty && place" class="text-xs text-muted-foreground" data-note-line="unsaved">Not saved yet.</p>
      <div v-if="outcome?.kind === 'conflict' || outcome?.kind === 'deleted'" class="flex flex-wrap gap-2">
        <Button size="sm" :disabled="sending" data-note-keep @click="note.keepMine()">{{ outcome.kind === 'conflict' ? 'Save mine over it' : 'Save mine again' }}</Button>
        <Button v-if="outcome.kind === 'conflict'" variant="outline" size="sm" data-note-theirs @click="note.takeTheirs()">Show the saved text</Button>
      </div>
    </template>
    <NoteSave
      v-if="noteGroup"
      v-model:open="asking"
      :group-id="noteGroup"
      :text="text"
      :taken="taken"
      :busy="sending"
      @save="saveAt"
    />
  </div>
</template>
