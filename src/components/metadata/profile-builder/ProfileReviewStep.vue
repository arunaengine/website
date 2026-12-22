<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import ProfileControlField from '@/components/metadata/ProfileControlField.vue'
import LiftNotesPanel from './LiftNotesPanel.vue'
import ProfileVisibility from './ProfileVisibility.vue'
import { CheckCircle2, AlertTriangle, ChevronDown, Download, Eye, FileCode2, Lightbulb, ListChecks } from '@lucide/vue'
import { controlsFromRules, defaultControlValues } from '@/lib/profiles/controls'
import { buildProfileArtifactTexts, parseProfileCrate } from '@/lib/profiles/rocrate'
import { PROFILE_ENTITY_SOURCE_LABELS, PROFILE_LEVEL_TEXT, PROFILE_OBLIGATION_LABELS, PROFILE_VALUE_KIND_LABELS } from '@/lib/profiles/labels'
import { entityTypeLabel, entityTypeWords } from '@/lib/profiles/entityTypes'
import { errorMessage } from '@/lib/utils'
import type { ProfilePropertyRule } from '@/lib/profiles/types'
import type { ProfileBlocker } from './state/blockers'
import type { ProfileBuilder } from './useProfileBuilder'

const props = withDefaults(
  // `warnings` read like blockers but gate nothing: saving stays allowed.
  defineProps<{ builder: ProfileBuilder; blockers?: ProfileBlocker[]; warnings?: string[] }>(),
  { blockers: () => [], warnings: () => [] },
)
// Every blocker is an empty field of the basics, so the list can be their names.
const FIELD = / required$/
const onlyFields = computed(() => props.blockers.every((blocker) => blocker.action?.direct && FIELD.test(blocker.message)))
// Missing fields stand in the order of the form.
const FORM_ORDER = ['Name', 'Path', 'Version', 'Date', 'License', 'Description']
const listed = computed(() => {
  const place = (message: string) => FORM_ORDER.findIndex((field) => message.startsWith(field))
  return onlyFields.value ? [...props.blockers].sort((a, b) => place(a.message) - place(b.message)) : props.blockers
})
const emit = defineEmits<{ (e: 'step', step: number): void }>()
const builder = props.builder

// Readable rule sentences (the plan 6.2 outline shape), leading the review so
// authors verify their intent before any raw artifact appears.
const ruleSentences = computed(() =>
  builder.normalizedEntities.map((entity) => ({
    key: entity.id,
    label: entity.label,
    type: entity.type,
    rules: entity.propertyRules.map((rule) => ({
      key: rule.id,
      obligation: rule.obligation,
      label: rule.label || rule.valueName,
      target:
        rule.kind === 'entity'
          ? (rule.entityTypes ?? []).map((type) => entityTypeWords(type)).filter(Boolean).join(' or ') || 'Any entity'
          : PROFILE_VALUE_KIND_LABELS[rule.kind] ?? rule.kind,
      repeatable: rule.kind === 'keyword-list' || Boolean(rule.multipleValues),
    })),
  })),
)

// All raw artifacts live under ONE collapsed disclosure (plan 6.1 Review);
// texts come from the same emitter the crate embeds, so they can never drift.
const generatedFilesOpen = ref(false)
const artifactTexts = computed(() =>
  buildProfileArtifactTexts({
    ...builder.profileBasics(),
    entityRules: builder.normalizedEntities,
    importedMode: builder.importedMode ?? undefined,
    customShapesText: builder.customShapesText.trim() ? builder.customShapesText : undefined,
  }),
)

// Per-artifact downloads: the same texts the crate embeds, saved as real files
// so a generated SHACL shape (or any artifact) is usable outside the portal.
function downloadText(text: string | undefined, filename: string, type: string) {
  if (!text) return
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

const fileSlug = computed(() => builder.slug.trim() || 'profile')
const artifactDownloads = computed(() => [
  { label: 'shapes.ttl', text: artifactTexts.value.shapes, filename: `${fileSlug.value}.shapes.ttl`, type: 'text/turtle' },
  { label: 'schema.json', text: artifactTexts.value.schema, filename: `${fileSlug.value}.schema.json`, type: 'application/json' },
  { label: 'mode.json', text: artifactTexts.value.mode, filename: `${fileSlug.value}.mode.json`, type: 'application/json' },
  { label: 'profile.html', text: artifactTexts.value.html, filename: `${fileSlug.value}.profile.html`, type: 'text/html' },
  { label: 'profile RO-Crate', text: builder.generatedCrateText, filename: `${fileSlug.value}.crate.json`, type: 'application/json' },
])

// Plain-English lines for every constraint the schema/mode preview cannot show at
// a glance: allowed URL sets, list cardinality, reference mode, required contents.
// Only rules that carry at least one such constraint appear, so a plain profile
// shows an empty summary (hidden).
function constraintLines(rule: ProfilePropertyRule): string[] {
  const lines: string[] = []
  if (rule.kind === 'select-url' && rule.valueOptions?.length) {
    lines.push(`Value must be one of ${rule.valueOptions.length} allowed URLs: ${(rule.valueOptions as string[]).join(', ')}.`)
  }
  if (rule.minItems !== undefined && rule.maxItems !== undefined) {
    lines.push(`Must have between ${rule.minItems} and ${rule.maxItems} entries.`)
  } else if (rule.minItems !== undefined) {
    lines.push(`Must have at least ${rule.minItems} ${rule.minItems === 1 ? 'entry' : 'entries'}.`)
  } else if (rule.maxItems !== undefined) {
    lines.push(`Must have at most ${rule.maxItems} ${rule.maxItems === 1 ? 'entry' : 'entries'}.`)
  }
  if (rule.entitySources?.length) {
    lines.push(`Allowed sources: ${rule.entitySources.map((source) => PROFILE_ENTITY_SOURCE_LABELS[source].label).join('; ')}.`)
  }
  for (const instance of rule.requiredInstances ?? []) {
    const match = instance.id !== undefined ? `@id ${instance.id}` : `name ${instance.name}`
    lines.push(`Must contain an entry matching ${match}${instance.hint ? `, ${instance.hint}` : ''}.`)
  }
  return lines
}

const constraintSummary = computed(() =>
  builder.normalizedEntities
    .map((entity) => ({
      label: entity.label,
      rules: entity.propertyRules
        .map((rule) => ({ label: rule.label || rule.valueName, obligation: rule.obligation, lines: constraintLines(rule) }))
        .filter((rule) => rule.lines.length),
    }))
    .filter((entity) => entity.rules.length),
)

// Preview honesty: the form preview is built from the ROUND-TRIPPED parse,
// the emitted crate (buildProfileCrate) parsed back the way the dataset editor
// will parse it, not from the in-memory rules. The round-trip is lossy by
// design in documented spots (e.g. a text rule with multiple values flattens to
// a keyword list); the preview showing that loss is the point.
const roundTrip = computed<{ parsed: ReturnType<typeof parseProfileCrate> | null; error: string | null }>(() => {
  try {
    return { parsed: parseProfileCrate(builder.generatedCrate), error: null }
  } catch (err) {
    return { parsed: null, error: errorMessage(err) }
  }
})
const controls = computed(() => {
  const parsed = roundTrip.value.parsed
  if (!parsed) return controlsFromRules(builder.datasetEntity?.propertyRules ?? [], builder.normalizedEntities)
  return controlsFromRules(parsed.datasetPropertyRules, parsed.entityRules)
})
const values = ref<Record<string, unknown>>({})
watch(controls, (list) => { values.value = defaultControlValues(list) }, { immediate: true })
</script>

<template>
  <!-- The parts of the review stand in the one card of the form, divided by lines. -->
  <section class="divide-y divide-border-subtle">
    <div class="space-y-3 p-5">
    <!-- Everything that keeps the Create button disabled, from the same list the
         button reads, each with the next step where one exists. -->
    <Notice v-if="blockers.length" tone="warning" class="rounded-lg p-3" data-tour="profile-review" data-tutorial="profile-review" :icon="false">
      <div class="flex items-center gap-2 text-sm font-medium">
        <AlertTriangle class="h-4 w-4" /> {{ onlyFields ? 'Missing fields' : `Fix before ${builder.isPublic ? 'publishing' : 'creating'}` }}
      </div>
      <!-- Missing fields are links by name; anything else says what is wrong and where to fix it. -->
      <ul class="mt-1.5" :class="onlyFields ? 'flex flex-wrap gap-x-4 gap-y-1' : 'space-y-1'">
        <li v-for="blocker in listed" :key="blocker.message" class="flex flex-wrap items-baseline gap-x-3">
          <template v-if="!blocker.action?.direct">{{ blocker.message }}</template>
          <button
            v-if="blocker.action?.step"
            type="button"
            class="font-medium underline underline-offset-2 hover:no-underline"
            :title="blocker.action.label"
            @click="emit('step', blocker.action.step)"
          >{{ blocker.action.direct ? (onlyFields ? blocker.message.replace(FIELD, '') : blocker.message) : blocker.action.label }}</button>
        </li>
      </ul>
    </Notice>
    <div v-else data-tour="profile-review" data-tutorial="profile-review" class="flex items-center gap-2 rounded-lg border border-status-ok-edge bg-status-ok-ground p-3 text-sm font-medium text-status-ok">
      <CheckCircle2 class="h-4 w-4" /> Ready to {{ builder.isPublic ? 'publish' : 'create' }}
    </div>

    <!-- What saving changes for someone else, in the same shape as the blockers
         above; the button stays enabled. -->
    <Notice v-if="warnings.length" tone="warning" :lines="warnings" class="rounded-lg p-3" :icon="false">
      <div class="flex items-center gap-2 text-sm font-medium">
        <AlertTriangle class="h-4 w-4" /> Check before saving
      </div>
    </Notice>

    <!-- Non-blocking authoring suggestions (e.g. prefer a schema.org term). -->
    <Notice v-if="builder.rulesHints.length" tone="warning" :lines="builder.rulesHints" class="rounded-lg p-3">
      <div class="flex items-center gap-2 text-sm font-medium">
        <Lightbulb class="h-4 w-4" /> Suggestions
      </div>
    </Notice>

    <!-- Imported SHACL that no rule below represents. Repeated from the Rules
         step so it is still in view at the point of committing. -->
    <LiftNotesPanel :notes="builder.liftNotes" :attached="Boolean(builder.customShapesText.trim())" />
    </div>

    <!-- Visibility is chosen once, on the basics step; here it is only stated. -->
    <div class="px-5 py-4"><ProfileVisibility :builder="builder" readonly @change="emit('step', 1)" /></div>

    <!-- What the profile requires, per entity. -->
    <section aria-labelledby="review-rules-heading" class="p-5">
      <SectionHeading id="review-rules-heading" title="Rules" :icon="ListChecks" :level="3" />
      <div class="-mb-3 divide-y divide-border-subtle">
        <div v-for="entity in ruleSentences" :key="entity.key" class="py-3 first:pt-0">
          <p class="pb-1 text-sm font-medium text-foreground">{{ entity.label }}</p>
          <p v-if="!entity.rules.length" class="text-[13px] text-muted-foreground">No property rules</p>
          <ul v-else>
            <li v-for="rule in entity.rules" :key="rule.key" class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-1 text-[13px] sm:grid-cols-[minmax(0,16rem)_minmax(0,16rem)_7.5rem]">
              <span class="min-w-0 truncate text-foreground">{{ rule.label }}</span>
              <span class="flex min-w-0 flex-wrap gap-x-3 text-muted-foreground max-sm:order-last max-sm:col-span-2">
                {{ rule.target }}
                <span v-if="rule.repeatable">Repeatable</span>
              </span>
              <span :class="PROFILE_LEVEL_TEXT[rule.obligation]">{{ PROFILE_OBLIGATION_LABELS[rule.obligation].label }}</span>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <!-- Human summary of the constraints the raw artifacts express tersely:
         allowed URL sets, list cardinality, reference mode, required contents. -->
    <section v-if="constraintSummary.length" aria-labelledby="review-constraints-heading" class="p-5">
      <SectionHeading id="review-constraints-heading" title="Constraints" :icon="ListChecks" :level="3" />
      <div class="-mt-2">
      <div v-for="entity in constraintSummary" :key="entity.label" class="mt-2">
        <div class="text-xs font-medium text-muted-foreground">{{ entity.label }}</div>
        <ul class="mt-1 space-y-1">
          <li v-for="rule in entity.rules" :key="rule.label" class="text-xs text-foreground">
            <span class="inline-flex items-center gap-1.5">
              <span class="font-medium">{{ rule.label }}</span>
              <span class="text-muted-foreground">{{ PROFILE_OBLIGATION_LABELS[rule.obligation].label }}</span>
            </span>
            <ul class="ml-4 list-disc space-y-0.5 text-muted-foreground">
              <li v-for="line in rule.lines" :key="line">{{ line }}</li>
            </ul>
          </li>
        </ul>
      </div>
      </div>
    </section>

    <!-- What stays closed until someone asks: the form the rules make and the files they write. -->
    <div>
    <details class="group/form">
      <summary class="flex cursor-pointer list-none items-center gap-3 px-5 py-3.5 text-sm font-medium text-foreground hover:bg-muted/40">
        <Eye class="size-4 text-muted-foreground" aria-hidden="true" /><span class="flex-1">Form preview</span>
        <ChevronDown class="size-4 text-muted-foreground transition-transform group-open/form:rotate-180" aria-hidden="true" />
      </summary>
      <div class="px-5 pb-5">
      <p v-if="roundTrip.error" class="mt-2 text-xs text-destructive">
        The emitted RO-Crate could not be parsed back ({{ roundTrip.error }}), the preview below falls back to the in-memory rules.
      </p>
      <div v-if="!controls.length" class="mt-3 text-xs text-muted-foreground">
        The dataset entity has no property rules yet, so no inputs are generated.
      </div>
      <div v-else class="mt-3 grid gap-3 sm:grid-cols-2">
        <!-- Entity references are linked entities in the dataset editor;
             the review preview just names the referenced types. -->
        <div
          v-for="control in controls.filter((c) => c.control === 'entity')"
          :key="control.property"
          class="sm:col-span-2"
        >
          <label class="flex items-center gap-2 text-xs font-medium text-foreground">
            {{ control.label }}
            <span v-if="control.obligation" class="font-normal text-muted-foreground">{{ PROFILE_OBLIGATION_LABELS[control.obligation].label }}</span>
          </label>
          <div class="mt-1 rounded-md border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            References
            <span class="font-medium text-foreground">{{ control.entityRule ? entityTypeLabel(control.entityRule.type) : entityTypeLabel(control.entityTypes?.[0] ?? '') || 'an entity' }}</span>{{ control.multiple ? ', one or more' : '' }}.
          </div>
        </div>
        <ProfileControlField
          v-for="control in controls.filter((c) => c.control !== 'entity')"
          :key="control.property"
          :control="control"
          :model-value="values[control.property]"
          disabled
          :class="control.control === 'textarea' || control.control === 'tags' ? 'sm:col-span-2' : ''"
        />
      </div>
      </div>
    </details>

    <!-- All raw artifacts under ONE disclosure (plan 6.1 Review): the rules
         above are the source of truth; these files are derived from them. -->
    <div class="border-t border-border-subtle">
      <button
        type="button"
        class="flex w-full items-center justify-between gap-2 px-5 py-3.5 text-left hover:bg-muted/40"
        :aria-expanded="generatedFilesOpen"
        @click="generatedFilesOpen = !generatedFilesOpen"
      >
        <span class="flex flex-wrap items-center gap-3 text-sm font-medium text-foreground">
          <FileCode2 class="size-4 text-muted-foreground" aria-hidden="true" />
          <Tooltip label="Your rules are written out as four files that travel inside the profile; the node validates against shapes.ttl.">
            <span>Generated files</span>
          </Tooltip>
          <span class="text-xs font-normal text-muted-foreground">4</span>
          <!-- Imported source shapes: read-only chip with count. -->
          <Badge v-if="builder.customShapesMeta" variant="secondary" size="sm" class="inline-flex items-center gap-1">
            <FileCode2 class="h-3 w-3" /> {{ builder.customShapesMeta.fileName }} merged into shapes.ttl<span v-if="builder.customShapesMeta.shapeCount !== undefined" class="ml-2">{{ builder.customShapesMeta.shapeCount }} {{ builder.customShapesMeta.shapeCount === 1 ? 'shape' : 'shapes' }}</span>
          </Badge>
        </span>
        <ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground transition-transform" :class="generatedFilesOpen ? 'rotate-180' : ''" />
      </button>
      <div v-if="generatedFilesOpen" class="px-5 pb-5">
        <p class="text-xs text-muted-foreground">
          Your rules generate these files inside the profile RO-Crate; the node validates datasets against
          <b class="text-foreground">shapes.ttl</b>.
          <DocsLink
            topic="build-a-profile"
            section="Generated files and what the node enforces"
            label="Learn how profiles work"
          />
        </p>
        <div class="mt-2 flex flex-wrap items-center gap-1.5">
          <span class="text-xs font-medium text-muted-foreground">Download:</span>
          <button
            v-for="artifact in artifactDownloads"
            :key="artifact.label"
            type="button"
            class="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-foreground transition-colors hover:border-primary/50 hover:bg-accent"
            @click="downloadText(artifact.text, artifact.filename, artifact.type)"
          >
            <Download class="size-3" /> {{ artifact.label }}
          </button>
        </div>
        <Tabs default-value="schema" class="mt-3">
          <TabsList>
            <TabsTrigger value="schema">Validation rules</TabsTrigger>
            <TabsTrigger value="mode">Mode file</TabsTrigger>
            <TabsTrigger value="html">Description</TabsTrigger>
            <TabsTrigger value="shapes">SHACL shapes</TabsTrigger>
            <TabsTrigger value="crate">Profile RO-Crate</TabsTrigger>
          </TabsList>

          <TabsContent value="schema">
            <p class="mb-2 text-xs text-muted-foreground">Validation rules (<code>schema.json</code>), value constraints plus which properties are required (MUST) and recommended (SHOULD).</p>
            <pre class="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs text-foreground/80">{{ artifactTexts.schema }}</pre>
          </TabsContent>

          <TabsContent value="mode">
            <p class="mb-2 text-xs text-muted-foreground">Describo/Crate-O-compatible mode file (<code>mode.json</code>), form structure only, usable directly in those editors.</p>
            <pre class="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs text-foreground/80">{{ artifactTexts.mode }}</pre>
          </TabsContent>

          <TabsContent value="html">
            <p class="mb-2 text-xs text-muted-foreground">Human-readable specification (<code>profile.html</code>), the RFC-2119 wording of the rules.</p>
            <pre class="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs text-foreground/80">{{ artifactTexts.html }}</pre>
          </TabsContent>

          <TabsContent value="shapes">
            <p class="mb-2 text-xs text-muted-foreground">
              Unified generated and imported SHACL shapes (<code>shapes.ttl</code>), used by the node to validate datasets.
            </p>
            <pre class="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs text-foreground/80">{{ artifactTexts.shapes }}</pre>
          </TabsContent>

          <TabsContent value="crate">
            <p class="mb-2 text-xs text-muted-foreground">The complete profile that is saved, all generated files travel inside it.</p>
            <pre class="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs text-foreground/80">{{ builder.generatedCrateText }}</pre>
          </TabsContent>
        </Tabs>
      </div>
    </div>
    </div>
  </section>
</template>
