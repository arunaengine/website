<script setup lang="ts">
import DateField from '@/components/ui/DateField.vue'
import { computed, nextTick, ref, watch } from 'vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Textarea from '@/components/ui/Textarea.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import Notice from '@/components/ui/Notice.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import ProfileVisibility from './ProfileVisibility.vue'
import { ChevronDown, FileCode2, FolderOpen, Globe, PencilLine, Scale, X } from '@lucide/vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useArtifactFetch } from './useArtifactFetch'
import { sameSchemaOrgType } from '@/lib/profiles/uri'
import { errorMessage, spaced } from '@/lib/utils'
import type { ProfileEntityRule } from '@/lib/profiles/types'
import type { ProfileReferenceWarning } from '@/composables/useProfileReferences'
import type { ProfileBuilder } from './useProfileBuilder'

// `locked` freezes the profile's stored identity (owning group and slug/path)
// while editing an existing document; all other fields stay editable.
const props = defineProps<{
  builder: ProfileBuilder
  locked?: boolean
  referenceWarning?: ProfileReferenceWarning | null
  opens?: 'bucket' | 'folder'
}>()
const builder = props.builder
const groupName = computed(() => builder.groupOptions.find((option) => option.value === builder.groupId)?.label ?? 'None')

// A field names what it lacks once the person changed it or an import filled it, so an untouched form shows no red.
const touched = ref(new Set<string>())
const FIELDS: Record<string, () => unknown> = {
  group: () => builder.groupId, name: () => builder.name, slug: () => builder.slug, version: () => builder.version,
  datePublished: () => builder.datePublished, license: () => builder.license, description: () => builder.description,
}
for (const [id, read] of Object.entries(FIELDS)) watch(read, () => (touched.value = new Set(touched.value).add(id)))

// Inline error per basics input, from the same field-keyed validation that
// gates the step's Next button (basicsFieldErrors), so the two never drift.
function fieldError(fieldId: string): string {
  if (fieldId in FIELDS && !touched.value.has(fieldId) && !builder.importSummary) return ''
  return builder.basicsFieldErrors.find((error) => error.fieldId === fieldId)?.message ?? ''
}

// A known license shows its name; its address opens for editing with the pencil.
const licenseOpen = ref(false)
async function editLicense() {
  licenseOpen.value = true
  await nextTick()
  document.getElementById('profile-license')?.focus()
}

// --- SHACL shapes: merge/replace/remove imported source shapes. The
// generated and imported sections are exported together as shapes.ttl. Turtle
// parsing goes through a dynamic import
// of lift.ts so n3 never enters the main bundle.
const shapesOpen = ref(false)
const shapesFileInput = ref<HTMLInputElement | null>(null)
const shapesUrl = ref('')
const shapesBusy = ref(false)
const shapesError = ref('')
const { fetchArtifactText } = useArtifactFetch()

function mergeEntityRules(current: ProfileEntityRule[], incoming: ProfileEntityRule[]): ProfileEntityRule[] {
  const merged = current.map((entity) => ({ ...entity, propertyRules: [...entity.propertyRules] }))
  for (const entity of incoming) {
    const existing = merged.find((candidate) => sameSchemaOrgType(candidate.type, entity.type))
    if (!existing) {
      merged.push(entity)
      continue
    }
    for (const property of entity.propertyRules) {
      const index = existing.propertyRules.findIndex((candidate) => sameSchemaOrgType(candidate.propertyUri, property.propertyUri))
      if (index >= 0) existing.propertyRules[index] = property
      else existing.propertyRules.push(property)
    }
  }
  return merged
}

async function attachShapesText(text: string, fileName: string) {
  shapesError.value = ''
  shapesBusy.value = true
  try {
    const { liftShapes } = await import('@/lib/shacl/lift')
    let lift
    try {
      lift = liftShapes(text)
    } catch (err) {
      shapesError.value = `Not parseable as Turtle: ${errorMessage(err)}`
      return
    }
    if (!lift.shapeCount) {
      shapesError.value = 'That file parses as Turtle but contains no SHACL node shapes.'
      return
    }
    if (lift.fieldCount) {
      builder.applyImport({
        entityRules: mergeEntityRules(builder.normalizedEntities, lift.entities),
        mode: builder.importedMode,
        kind: 'shacl',
        customShapesText: text,
        customShapesName: fileName,
        liftNotes: lift.notes,
      })
    } else {
      builder.setCustomShapes(text, { fileName, shapeCount: lift.shapeCount })
    }
    shapesUrl.value = ''
  } finally {
    shapesBusy.value = false
  }
}

function onShapesFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => { void attachShapesText(String(reader.result), file.name) }
  reader.onerror = () => { shapesError.value = 'Could not read that file.' }
  reader.readAsText(file)
  input.value = ''
}

async function shapesFromUrl() {
  const target = shapesUrl.value.trim()
  if (!target) return
  shapesBusy.value = true
  shapesError.value = ''
  try {
    const text = await fetchArtifactText(target)
    await attachShapesText(text, target.split('?')[0].split('/').pop() || 'shapes.ttl')
  } catch (err) {
    shapesError.value = err instanceof TypeError
      ? 'Could not fetch that URL. If it is hosted on another server (or redirects to one, like a w3id.org id), that server does not allow browser (cross-origin) access. Download the file and upload it instead.'
      : errorMessage(err)
  } finally {
    shapesBusy.value = false
  }
}

// An attachment arriving without a shape count (crate import, edit re-open)
// gets one counted lazily, so the chip can say how many shapes it carries.
watch(
  () => builder.customShapesText,
  (text) => {
    const meta = builder.customShapesMeta
    if (!text.trim() || !meta || meta.shapeCount !== undefined) return
    void (async () => {
      try {
        const { liftShapes } = await import('@/lib/shacl/lift')
        const { shapeCount } = liftShapes(text)
        if (builder.customShapesText === text) builder.setCustomShapes(text, { ...meta, shapeCount })
      } catch {
        // Unparseable attachment from an imported crate: keep it verbatim, the
        // chip just shows no count.
      }
    })()
  },
  { immediate: true },
)
</script>

<template>
  <section class="space-y-4">
    <Notice v-if="builder.needsToken" tone="warning">
      Add a bearer token in Settings before creating profiles.
    </Notice>

    <!-- The top bar names the group of a new profile; a stored one may belong to another. -->
    <p v-if="locked" class="text-sm"><span class="mr-3 text-muted-foreground">Group</span><span class="font-medium text-foreground">{{ groupName }}</span></p>
    <p v-if="fieldError('group')" class="text-xs text-destructive">{{ fieldError('group') }}</p>

    <div data-tour="profile-basics" data-tutorial="profile-basics" class="grid gap-4 sm:grid-cols-6">
      <div class="sm:col-span-3">
        <label for="profile-name" class="text-xs font-medium text-foreground">Name <span class="font-normal text-muted-foreground">Required</span></label>
        <Input id="profile-name" v-model="builder.name" class="mt-1" :invalid="fieldError('name') ? 'error' : undefined" />
        <p v-if="fieldError('name')" class="mt-1 text-xs text-destructive">{{ fieldError('name') }}</p>
      </div>
      <div class="sm:col-span-3">
        <Tooltip label="The short name in the profile's path and in the w3id address datasets point at. It cannot change once the profile is stored.">
          <label for="profile-slug" class="text-xs font-medium text-foreground">Path <span class="font-normal text-muted-foreground">Required</span></label>
        </Tooltip>
        <div class="relative mt-1">
          <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground" aria-hidden="true">profiles/</span>
          <Input
            id="profile-slug"
            :model-value="builder.slug"
            class="pl-[4.25rem]"
            :disabled="locked"
            :invalid="fieldError('slug') ? 'error' : undefined"
            @update:model-value="(value: string | number) => builder.setSlug(value)"
          />
        </div>
        <p v-if="locked" class="mt-1 text-xs text-muted-foreground">Fixed while editing</p>
        <p v-if="fieldError('slug')" class="mt-1 text-xs text-destructive">{{ fieldError('slug') }}</p>
      </div>
      <div class="sm:col-span-1">
        <label for="profile-version" class="text-xs font-medium text-foreground">Version</label>
        <Input id="profile-version" v-model="builder.version" class="mt-1" placeholder="0.1.0" :invalid="fieldError('version') ? 'error' : undefined" />
        <p v-if="fieldError('version')" class="mt-1 text-xs text-destructive">{{ fieldError('version') }}</p>
      </div>
      <div class="sm:col-span-2">
        <label for="profile-datePublished" class="text-xs font-medium text-foreground">Date published</label>
        <DateField id="profile-datePublished" v-model="builder.datePublished" class="mt-1" :invalid="fieldError('datePublished') ? 'error' : undefined" />
        <p v-if="fieldError('datePublished')" class="mt-1 text-xs text-destructive">{{ fieldError('datePublished') }}</p>
      </div>
      <div class="sm:col-span-3">
        <label for="profile-license" class="text-xs font-medium text-foreground">License</label>
        <div v-if="builder.licenseName && !licenseOpen" class="mt-1 flex min-h-9 items-center gap-2 rounded-md border border-border bg-muted/30 pl-3 pr-0.5" :title="builder.license">
          <Scale class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />
          <span class="min-w-0 flex-1 py-1.5 text-sm leading-5 text-foreground">{{ builder.licenseName }}</span>
          <IconButton id="profile-license" label="Edit the license address" @click="editLicense"><PencilLine class="size-4" /></IconButton>
        </div>
        <Input
          v-else
          id="profile-license"
          v-model="builder.license"
          class="mt-1"
          placeholder="https://"
          :invalid="fieldError('license') ? 'error' : undefined"
          @focus="licenseOpen = true"
          @blur="licenseOpen = false"
        />
        <p v-if="fieldError('license')" class="mt-1 text-xs text-destructive">{{ fieldError('license') }}</p>
      </div>
    </div>

    <div>
      <label for="profile-description" class="text-xs font-medium text-foreground">Description <span class="font-normal text-muted-foreground">Required</span></label>
      <Textarea id="profile-description" v-model="builder.description" class="mt-1 font-sans" rows="2" :invalid="fieldError('description') ? 'error' : undefined" />
      <p v-if="fieldError('description')" class="mt-1 text-xs text-destructive">{{ fieldError('description') }}</p>
    </div>

    <ProfileVisibility :builder="builder" :reference-warning="referenceWarning" :opens="opens" />

    <!-- SHACL shapes: optional expert attachment, collapsed by default. -->
    <div class="-mx-5 -mb-5 border-t border-border-subtle">
      <button
        type="button"
        class="flex w-full items-center justify-between gap-2 rounded-b-xl px-5 py-3.5 text-left hover:bg-muted/40"
        :aria-expanded="shapesOpen"
        @click="shapesOpen = !shapesOpen"
      >
        <span class="flex items-center gap-2 text-sm font-medium text-foreground">
          SHACL shapes
          <Badge v-if="builder.customShapesMeta" variant="secondary">
            {{ spaced([`${builder.customShapesMeta.fileName} merged into shapes.ttl`, builder.customShapesMeta.shapeCount !== undefined && `${builder.customShapesMeta.shapeCount} ${builder.customShapesMeta.shapeCount === 1 ? 'shape' : 'shapes'}`]) }}
          </Badge>
        </span>
        <ChevronDown class="h-4 w-4 text-muted-foreground transition-transform" :class="shapesOpen ? 'rotate-180' : ''" />
      </button>
      <div v-if="shapesOpen" class="space-y-3 px-5 pb-5">
        <p class="text-xs text-muted-foreground">
          Uploading SHACL shapes adds supported properties to the editable form rules. The original constraints are preserved in the same unified <code>shapes.ttl</code>, including constraints without a form equivalent.
        </p>

        <div v-if="builder.customShapesMeta" class="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
          <FileCode2 class="h-3.5 w-3.5 shrink-0 text-primary" />
          <span class="font-medium text-foreground">{{ builder.customShapesMeta.fileName }}</span>
          <span v-if="builder.customShapesMeta.shapeCount !== undefined" class="text-muted-foreground">
            {{ builder.customShapesMeta.shapeCount }} {{ builder.customShapesMeta.shapeCount === 1 ? 'node shape' : 'node shapes' }}, valid Turtle
          </span>
          <span class="flex-1"></span>
          <Button type="button" variant="outline" size="sm" :disabled="shapesBusy" @click="shapesFileInput?.click()">Replace</Button>
          <Button type="button" variant="ghost" size="sm" @click="builder.clearCustomShapes()">
            <X class="size-3.5" /> Remove
          </Button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <input ref="shapesFileInput" type="file" accept=".ttl,text/turtle" class="hidden" @change="onShapesFile" />
          <Button v-if="!builder.customShapesMeta" type="button" variant="outline" size="sm" :disabled="shapesBusy" @click="shapesFileInput?.click()">
            <FolderOpen class="size-3.5" /> Browse
          </Button>
          <span v-if="!builder.customShapesMeta" class="text-xs text-muted-foreground">or</span>
          <div class="flex min-w-[220px] flex-1 items-center gap-2">
            <Input v-model="shapesUrl" placeholder="https://…/shapes.ttl" @keydown.enter="shapesFromUrl" />
            <Button type="button" variant="outline" size="sm" :disabled="shapesBusy || !shapesUrl.trim()" @click="shapesFromUrl">
              <Spinner v-if="shapesBusy" class="text-current" aria-hidden="true" />
              <Globe v-else class="size-3.5" /> Fetch
            </Button>
          </div>
        </div>

        <p v-if="shapesError" class="text-xs text-destructive">{{ shapesError }}</p>
      </div>
    </div>
  </section>
</template>
