<script setup lang="ts">
import Input from '@/components/ui/Input.vue'
import { iconTone } from '@/lib/iconTone'
import IconTile from '@/components/ui/IconTile.vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Select from '@/components/ui/Select.vue'
import WhereDataLivesFigure from '@/components/docs/WhereDataLivesFigure.vue'
import { Activity, ArrowRight, BadgeCheck, BookMarked, Bot, Box, Braces, ChevronDown, CircleCheck, CirclePlus, Clock, Compass, Copy, Database, Eraser, Eye, File, FileJson, FileJson2, Files, FileText, Fingerprint, Gauge, GitBranch, Globe, HardDrive, Hash, History, IdCard, Import, KeyRound, LayoutDashboard, Link2, ListChecks, MapPin, NotebookPen, Package, PanelLeft, PencilLine, Play, Plug, RefreshCw, Rocket, Route, Scale, Search, Send, Server, Settings, Share2, Shield, ShieldCheck, Smartphone, Sparkles, Split, SquareTerminal, Tag, Tags, Trash2, Upload, Users, Waypoints, Workflow, Wrench } from '@lucide/vue'
import { computed, defineComponent, h, ref, watch, type Component } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { startTour } from '@/composables/useTour'
import { parseInline } from '@/docs/inline'
import {
  docsTopicBySlug,
  docsTopics,
  sectionId,
  type DocsFigure,
  type DocsTopicKind,
} from '@/docs/v1'

/** Inline figures a section image may name instead of a file. */
const docsFigures: Record<DocsFigure, Component> = {
  'where-data-lives': WhereDataLivesFigure,
}

// Renders docs copy with its inline links as real vnodes; never raw HTML.
const inlineLinkClass =
  'font-medium text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:decoration-primary'
const DocsInline = defineComponent({
  props: { text: { type: String, required: true } },
  setup(props) {
    return () =>
      parseInline(props.text).map((segment, index) => {
        if ('to' in segment)
          return h(RouterLink, { key: index, to: segment.to, class: inlineLinkClass }, () => segment.label)
        if ('href' in segment)
          return h(
            'a',
            { key: index, href: segment.href, target: '_blank', rel: 'noopener noreferrer', class: inlineLinkClass },
            segment.label,
          )
        if ('code' in segment)
          return h('code', { key: index, class: 'rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground' }, segment.code)
        return segment.text
      })
  },
})

/** Every icon name docs sections may declare; unknown names fall back. */
const sectionIcons: Record<string, Component> = {
  Activity,
  BadgeCheck,
  Bot,
  Box,
  Braces,
  CircleCheck,
  CirclePlus,
  Clock,
  Copy,
  Database,
  Eraser,
  Eye,
  File,
  FileJson,
  FileText,
  Files,
  Fingerprint,
  Gauge,
  GitBranch,
  Globe,
  HardDrive,
  Hash,
  History,
  IdCard,
  Import,
  KeyRound,
  LayoutDashboard,
  Link2,
  ListChecks,
  MapPin,
  NotebookPen,
  Package,
  PanelLeft,
  PencilLine,
  Play,
  Plug,
  RefreshCw,
  Rocket,
  Route,
  Scale,
  Search,
  Send,
  Server,
  Settings,
  Share2,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Split,
  SquareTerminal,
  Tag,
  Tags,
  Trash2,
  Upload,
  Users,
  Waypoints,
  Wrench,
}

function sectionIcon(name?: string): Component {
  return (name && sectionIcons[name]) || FileText
}

const route = useRoute()
const router = useRouter()

const topicSlug = computed(() => {
  const value = route.params.topic
  return Array.isArray(value) ? value[0] ?? '' : typeof value === 'string' ? value : ''
})
const topic = computed(() => docsTopicBySlug(topicSlug.value))
const tour = computed(() => topic.value?.tour ?? [])
// A guide either narrates its controls or hands over to an interactive tutorial.
const tutorial = computed(() => topic.value?.tutorial ?? null)
const topicGroups = computed(() => {
  // Guides lead: they are the way in. The concept wiki sits below them.
  const groups: Array<{ kind: DocsTopicKind; label: string; blurb: string; topics: typeof docsTopics }> = [
    {
      kind: 'Guide',
      label: 'How-to guides',
      blurb: 'Step-by-step walkthroughs: create a group, upload data, build a dataset, and run compute next to it.',
      topics: docsTopics.filter((entry) => entry.kind === 'Guide'),
    },
    {
      kind: 'Concept',
      label: 'Concepts & glossary',
      blurb: 'How datasets, storage, replication, and compute placement work, with a glossary that defines every term.',
      topics: docsTopics.filter((entry) => entry.kind === 'Concept'),
    },
  ]
  return groups
})
// One group stands open, the one of the page or else the guides; a search opens both.
const flipped = ref(new Set<DocsTopicKind>())
const groupOpen = (kind: DocsTopicKind) => Boolean(docsQuery.value.trim()) || ((topic.value?.kind ?? 'Guide') === kind) !== flipped.value.has(kind)
function toggleGroup(kind: DocsTopicKind) {
  const next = new Set(flipped.value)
  if (!next.delete(kind)) next.add(kind)
  flipped.value = next
}
watch(() => topic.value?.kind, () => (flipped.value = new Set()))
// The list of topics narrows to those whose title, summary or section titles hold every word.
const docsQuery = ref('')
function matchesQuery(entry: (typeof docsTopics)[number]): boolean {
  const text = [entry.title, entry.summary, ...entry.sections.map((section) => section.title)].join(' ').toLowerCase()
  return docsQuery.value.toLowerCase().split(/\s+/).every((word) => text.includes(word))
}
// The usual ways in, in the colors of the welcome panel on the dashboard.
const STARTS: Array<{ slug: string; title: string; text: string; icon: Component }> = [
  { slug: 'upload-data', title: 'Upload files', text: 'Create a bucket and bring your files in.', icon: Upload },
  { slug: 'first-dataset', title: 'Describe a dataset', text: 'Say what the files are and publish it.', icon: FileJson2 },
  { slug: 'compute-run', title: 'Run an analysis', text: 'Start a tool or workflow and follow it.', icon: Workflow },
  { slug: 'first-group', title: 'Work as a group', text: 'Invite people and share the storage.', icon: Users },
]
const topicOptions = computed(() => topicGroups.value.flatMap((group) => group.topics.map((entry) => ({ value: entry.slug, label: entry.title }))))

// The home diagram's nodes deep-link into the glossary entry for each term.
function glossaryLink(anchor: string) {
  return { name: 'docs', params: { topic: 'glossary' }, hash: `#${anchor}` }
}
</script>

<template>
  <div>
    <PageHeader
      :title="topic?.title ?? 'Docs'"
      :crumbs="topic ? [{ label: topic.title }] : []"
      :description="topic?.summary ?? 'Guides for the common workflows and a wiki for every term the portal uses.'"
    >
      <template #actions>
        <Button v-if="topic" size="sm" variant="outline" as-child>
          <RouterLink :to="{ name: 'api-reference' }"><Braces class="h-4 w-4" /> API reference</RouterLink>
        </Button>
      </template>
    </PageHeader>

    <!-- A guide either narrates the real controls or offers the tutorial. -->
    <div v-if="tour.length || tutorial" class="w-full px-4 sm:px-6 pt-6">
      <div
        class="flex flex-wrap items-center gap-4 rounded-lg border border-primary/25 bg-gradient-to-r from-primary/10 via-primary/[0.04] to-transparent px-4 py-3.5"
      >
        <span class="grid size-9 shrink-0 place-items-center rounded-md bg-primary/15 text-primary">
          <Play class="h-4 w-4" />
        </span>
        <div class="min-w-0 flex-1 basis-48">
          <p class="font-display text-sm font-semibold text-foreground">
            {{ tutorial ? 'Interactive tutorial' : 'Guided tour' }}
          </p>
          <p class="text-xs text-muted-foreground">
            {{
              tutorial
                ? 'You drive the real screens against made-up data. Nothing is created.'
                : `${tour.length} steps, highlighted on the real controls. Esc ends the tour.`
            }}
          </p>
        </div>
        <Button v-if="tutorial" as-child>
          <RouterLink :to="{ name: `tutorial-${tutorial}` }"><Play class="h-4 w-4" /> Show me in the portal</RouterLink>
        </Button>
        <Button v-else @click="startTour(tour)"><Play class="h-4 w-4" /> Show me in the portal</Button>
      </div>
    </div>

    <div class="w-full px-4 sm:px-6 py-6">
      <div class="grid min-w-0 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <!-- On a phone the page comes first: the trail of a topic leads back, the start page lists the topics below. -->
        <nav class="surface h-fit p-3" :class="topic ? 'max-lg:hidden' : 'max-lg:order-last'" aria-label="Docs topics">
          <RouterLink
            :to="{ name: 'docs' }"
            class="flex min-h-10 items-center gap-2 rounded-md px-2.5 py-2 text-sm font-medium transition-colors hover:bg-muted"
            :class="!topicSlug ? 'bg-primary/10 text-primary' : 'text-foreground'"
          >
            Docs home
          </RouterLink>
          <Input v-model="docsQuery" type="search" placeholder="Search the docs" aria-label="Search the docs" class="mt-2 h-8 text-xs" />
          <p v-if="docsQuery.trim() && !docsTopics.some(matchesQuery)" class="px-2.5 pt-3 text-xs text-muted-foreground">No topic matches.</p>
          <div v-for="group in topicGroups" v-show="group.topics.some(matchesQuery)" :key="group.kind" class="mt-4">
            <h2>
              <button type="button" class="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1 text-left font-display text-sm font-semibold text-foreground hover:bg-muted" :aria-expanded="groupOpen(group.kind)" @click="toggleGroup(group.kind)">
                <span class="min-w-0 flex-1">{{ group.label }}</span>
                <span class="font-sans text-xs font-normal tabular-nums text-muted-foreground">{{ group.topics.length }}</span>
                <ChevronDown class="size-4 text-muted-foreground transition-transform" :class="groupOpen(group.kind) ? '' : '-rotate-90'" aria-hidden="true" />
              </button>
            </h2>
            <ul v-show="groupOpen(group.kind)" class="mt-1 space-y-0.5">
              <li v-for="entry in group.topics.filter(matchesQuery)" :key="entry.slug">
                <RouterLink
                  :to="{ name: 'docs', params: { topic: entry.slug } }"
                  class="flex min-h-8 items-center rounded-md px-2.5 py-1.5 text-[13px] leading-[18px] transition-colors hover:bg-muted hover:text-foreground"
                  :class="topicSlug === entry.slug ? 'bg-primary/10 text-primary' : 'text-muted-foreground'"
                  :aria-current="topicSlug === entry.slug ? 'page' : undefined"
                >
                  {{ entry.title }}
                </RouterLink>
              </li>
            </ul>
          </div>
          <!-- The API reference is a reference surface, not a docs topic. -->
          <div class="mt-4 border-t border-border-subtle pt-3">
            <h2 class="px-2.5 font-display text-sm font-semibold text-foreground">Reference</h2>
            <RouterLink
              :to="{ name: 'api-reference' }"
              class="mt-1 flex min-h-8 items-center rounded-md px-2.5 py-1.5 text-[13px] leading-[18px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              API reference
            </RouterLink>
          </div>
        </nav>

        <main class="min-w-0">
          <template v-if="topic">
            <!-- Below 1024 px the list of topics is a menu above the page. -->
            <Select :model-value="topic.slug" :options="topicOptions" label="Topic" aria-label="Topic" class="mb-4 lg:hidden" @update:model-value="(slug: string) => router.push({ name: 'docs', params: { topic: slug } })" />
            <article class="surface overflow-hidden">
              <section
                v-for="(section, sectionIndex) in topic.sections"
                :id="sectionId(section.title)"
                :key="section.title"
                class="group/section px-5 py-5 sm:px-7"
                :class="sectionIndex ? 'border-t border-border-subtle' : ''"
              >
                <h2 class="flex items-center gap-2.5 font-display text-lg font-semibold text-foreground">
                  <IconTile :icon="sectionIcon(section.icon)" :tone="iconTone(sectionIcon(section.icon)) ?? 'plain'" size="xs" />
                  <span class="min-w-0">{{ section.title }}</span>
                  <RouterLink
                    :to="{ name: 'docs', params: { topic: topic.slug }, hash: `#${sectionId(section.title)}` }"
                    class="font-sans text-base font-normal text-muted-foreground/60 transition-colors hover:text-primary"
                    aria-label="Link to this section"
                    >#</RouterLink
                  >
                </h2>
                <div v-if="section.paragraphs" class="mt-3 max-w-prose space-y-3 text-sm leading-relaxed text-foreground/85">
                  <p v-for="paragraph in section.paragraphs" :key="paragraph"><DocsInline :text="paragraph" /></p>
                </div>
                <ul v-if="section.bullets" class="mt-3 max-w-prose list-disc space-y-2 pl-5 text-sm leading-relaxed text-foreground/85 marker:text-primary/60">
                  <li v-for="bullet in section.bullets" :key="bullet"><DocsInline :text="bullet" /></li>
                </ul>
                <ol v-if="section.steps" class="mt-3 max-w-prose space-y-2 text-sm leading-relaxed text-foreground/85">
                  <li v-for="(step, stepIndex) in section.steps" :key="step" class="flex items-start gap-3">
                    <span
                      class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold tabular-nums text-primary"
                    >
                      {{ stepIndex + 1 }}
                    </span>
                    <span class="min-w-0"><DocsInline :text="step" /></span>
                  </li>
                </ol>
                <div v-if="section.table" class="mt-3 min-w-0 overflow-x-auto rounded-md border border-border">
                  <table class="w-full min-w-max text-sm">
                    <thead class="bg-muted/20 text-xs text-muted-foreground">
                      <tr>
                        <th v-for="column in section.table.columns" :key="column" class="px-3 py-2 text-left font-semibold">
                          {{ column }}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(row, rowIndex) in section.table.rows" :key="rowIndex" class="border-t border-border-subtle align-top">
                        <td
                          v-for="(cell, cellIndex) in row"
                          :key="cellIndex"
                          class="px-3 py-2 text-xs leading-relaxed text-foreground/85"
                        >
                          <DocsInline :text="cell" />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <!-- A drawing needs the width of a tablet; a phone leaves it out with its caption. -->
                <figure v-if="section.image" class="mt-4" :class="section.image.figure ? 'max-sm:hidden' : ''">
                  <component
                    :is="docsFigures[section.image.figure]"
                    v-if="section.image.figure"
                    class="w-full rounded-md border border-border"
                  />
                  <a v-else :href="section.image.src" target="_blank" rel="noopener" title="Open the picture in full size">
                    <img :src="section.image.src" :alt="section.image.alt" loading="lazy" class="w-full rounded-md border border-border" />
                  </a>
                  <figcaption v-if="section.image.caption" class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    {{ section.image.caption }}
                  </figcaption>
                </figure>
              </section>
            </article>
          </template>

          <EmptyState
            v-else-if="topicSlug"
            title="Docs topic not found"
            description="This topic is not part of the current versioned guide."
          >
            <Button variant="outline" as-child><RouterLink :to="{ name: 'docs' }">Browse Docs</RouterLink></Button>
          </EmptyState>

          <template v-else>
            <p class="max-w-prose text-sm leading-relaxed text-foreground/85">
              The Aruna portal is where your research data lives: upload files, describe them as
              datasets, and run compute next to them. These docs get you working quickly and define
              every term the portal uses.
            </p>

            <RouterLink
              :to="{ name: 'docs', params: { topic: 'portal-tour' } }"
              class="surface surface-focus mt-5 flex flex-wrap items-center gap-4 p-5"
            >
              <IconTile :icon="Compass" tone="aqua" />
              <span class="min-w-0 flex-1">
                <span class="block font-display text-base font-semibold text-foreground">Find your way around</span>
                <span class="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">
                  New here? Start with the tour: the dashboard, the top bar, the sidebar, and search.
                </span>
              </span>
              <ArrowRight class="h-4 w-4 shrink-0 text-primary" />
            </RouterLink>

            <ul class="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <li v-for="start in STARTS" :key="start.slug">
                <RouterLink :to="{ name: 'docs', params: { topic: start.slug } }" class="surface surface-link flex h-full flex-col p-4">
                  <span class="flex items-start justify-between"><IconTile :icon="start.icon" :tone="iconTone(start.icon)" /><ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" /></span>
                  <span class="mt-3 block text-sm font-medium text-foreground">{{ start.title }}</span>
                  <span class="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{{ start.text }}</span>
                </RouterLink>
              </li>
            </ul>

            <!-- The core idea, drawn: data + metadata become a dataset, datasets form a graph. -->
            <section class="surface mt-4 overflow-hidden max-sm:hidden" aria-label="How Aruna organizes your work">
              <div class="overflow-x-auto">
                <div class="min-w-[560px] px-6 pb-4 pt-6">
                  <svg viewBox="0 0 720 208" role="img" aria-labelledby="docs-map-title" class="h-auto w-full font-sans">
                    <title id="docs-map-title">
                      Data plus metadata become a dataset, stored as an RO-Crate, and every dataset joins a graph you
                      can query, validate, and share.
                    </title>
                    <!-- data chip -->
                    <RouterLink v-slot="{ href, navigate }" :to="glossaryLink('data')" custom>
                      <a :href="href" role="link" aria-label="Data: open glossary entry" class="group/gnode cursor-pointer" @click="navigate">
                        <title>Data: open glossary entry</title>
                        <rect x="20" y="34" width="152" height="52" rx="10" class="fill-card stroke-border transition-colors group-hover/gnode:stroke-primary" stroke-width="1.5" />
                        <rect x="30" y="44" width="30" height="32" rx="8" class="fill-aruna-sky/10 stroke-aruna-sky/30" />
                        <path
                          d="M39 50 h8 l5 5 v15 h-13 z M47 50 v5 h5"
                          fill="none"
                          class="stroke-sky-700 dark:stroke-aruna-sky"
                          stroke-width="1.5"
                          stroke-linejoin="round"
                        />
                        <text x="71" y="57" font-size="13" font-weight="600" class="fill-foreground transition-colors group-hover/gnode:fill-primary">Data</text>
                        <text x="71" y="73" font-size="10.5" class="fill-muted-foreground">your files</text>
                      </a>
                    </RouterLink>
                    <!-- plus -->
                    <circle cx="96" cy="104" r="11" class="fill-primary/10" />
                    <path d="M96 99 v10 M91 104 h10" class="stroke-primary" stroke-width="1.5" stroke-linecap="round" />
                    <!-- metadata chip -->
                    <RouterLink v-slot="{ href, navigate }" :to="glossaryLink('metadata')" custom>
                      <a :href="href" role="link" aria-label="Metadata: open glossary entry" class="group/gnode cursor-pointer" @click="navigate">
                        <title>Metadata: open glossary entry</title>
                        <rect x="20" y="122" width="152" height="52" rx="10" class="fill-card stroke-border transition-colors group-hover/gnode:stroke-primary" stroke-width="1.5" />
                        <rect x="30" y="132" width="32" height="32" rx="8" class="fill-aruna-aqua/15 stroke-aruna-aqua/40" />
                        <path
                          d="M37 149 l9 -9 h10 v10 l-9 9 z"
                          fill="none"
                          class="stroke-cyan-700 dark:stroke-aruna-aqua"
                          stroke-width="1.5"
                          stroke-linejoin="round"
                        />
                        <circle cx="52.5" cy="143.5" r="1.5" class="fill-cyan-700 dark:fill-aruna-aqua" />
                        <text x="73" y="145" font-size="13" font-weight="600" class="fill-foreground transition-colors group-hover/gnode:fill-primary">Metadata</text>
                        <text x="73" y="161" font-size="10.5" class="fill-muted-foreground">the description</text>
                      </a>
                    </RouterLink>
                    <!-- converging connectors -->
                    <path d="M172 60 C 218 60 224 104 264 104" fill="none" class="stroke-primary/50" stroke-width="1.5" />
                    <path d="M172 148 C 218 148 224 104 264 104" fill="none" class="stroke-primary/50" stroke-width="1.5" />
                    <path d="M258 98 l8 6 l-8 6" fill="none" class="stroke-primary" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                    <!-- dataset -->
                    <RouterLink v-slot="{ href, navigate }" :to="glossaryLink('dataset')" custom>
                      <a :href="href" role="link" aria-label="Dataset: open glossary entry" class="group/gnode cursor-pointer" @click="navigate">
                        <title>Dataset: open glossary entry</title>
                        <rect x="272" y="68" width="184" height="72" rx="12" class="fill-aruna-aqua/10 stroke-aruna-aqua transition-[stroke-width] group-hover/gnode:[stroke-width:2.5]" stroke-width="1.5" />
                        <path
                          d="M294 90 h13 l7 7 v21 h-20 z M307 90 v7 h7 M299 104 h10 M299 111 h10"
                          fill="none"
                          class="stroke-aruna-aqua"
                          stroke-width="1.5"
                          stroke-linejoin="round"
                        />
                        <text x="326" y="100" font-size="14" font-weight="600" class="fill-foreground">Dataset</text>
                        <text x="326" y="117" font-size="10.5" class="fill-muted-foreground">one RO-Crate bundle</text>
                      </a>
                    </RouterLink>
                    <!-- arrow to the graph -->
                    <path d="M456 104 H 508" fill="none" class="stroke-primary/50" stroke-width="1.5" />
                    <path d="M502 98 l8 6 l-8 6" fill="none" class="stroke-primary" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                    <!-- graph -->
                    <RouterLink v-slot="{ href, navigate }" :to="glossaryLink('graph')" custom>
                      <a :href="href" role="link" aria-label="Graph: open glossary entry" class="group/gnode cursor-pointer" @click="navigate">
                        <title>Graph: open glossary entry</title>
                        <g class="stroke-aruna-indigo/50 group-hover/gnode:stroke-aruna-indigo dark:stroke-indigo-300/50" stroke-width="1.5">
                          <path d="M597 96 L 556 56" />
                          <path d="M597 96 L 664 62" />
                          <path d="M597 96 L 549 140" />
                          <path d="M597 96 L 657 142" />
                          <path d="M556 56 L 664 62" />
                        </g>
                        <circle cx="597" cy="96" r="9" class="fill-aruna-indigo dark:fill-indigo-300" />
                        <circle cx="556" cy="56" r="6" class="fill-card stroke-aruna-indigo dark:stroke-indigo-300" stroke-width="1.5" />
                        <circle cx="664" cy="62" r="6" class="fill-card stroke-aruna-indigo dark:stroke-indigo-300" stroke-width="1.5" />
                        <circle cx="549" cy="140" r="6" class="fill-card stroke-aruna-indigo dark:stroke-indigo-300" stroke-width="1.5" />
                        <circle cx="657" cy="142" r="6" class="fill-card stroke-aruna-indigo dark:stroke-indigo-300" stroke-width="1.5" />
                        <text x="606" y="178" font-size="13" font-weight="600" text-anchor="middle" class="fill-foreground transition-colors group-hover/gnode:fill-primary">A graph</text>
                        <text x="606" y="195" font-size="10.5" text-anchor="middle" class="fill-muted-foreground">
                          query, validate, share
                        </text>
                      </a>
                    </RouterLink>
                  </svg>
                </div>
              </div>
              <p class="border-t border-border-subtle px-6 py-2.5 text-center text-xs text-muted-foreground">
                Select any step to open its glossary entry.
              </p>
            </section>

            <div class="mt-4 grid gap-4 sm:grid-cols-2">
              <RouterLink
                v-for="group in topicGroups"
                :key="group.kind"
                :to="{ name: 'docs', params: { topic: group.topics[0]?.slug } }"
                class="surface surface-link group/card flex flex-col gap-3 p-5"
              >
                <div class="flex items-center gap-2.5">
                  <IconTile :icon="group.kind === 'Guide' ? ListChecks : BookMarked" :tone="group.kind === 'Guide' ? 'indigo' : 'aqua'" />
                  <h2 class="font-display text-base font-semibold text-foreground">{{ group.label }}</h2>
                  <ArrowRight
                    class="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover/card:translate-x-0.5 group-hover/card:text-primary"
                  />
                </div>
                <p class="text-sm leading-relaxed text-muted-foreground">{{ group.blurb }}</p>
                <span class="text-xs font-medium text-primary">
                  {{ group.topics.length }} {{ group.kind === 'Guide' ? 'guides' : 'topics' }}
                </span>
              </RouterLink>
            </div>

            <RouterLink
              :to="{ name: 'api-reference' }"
              class="surface surface-link mt-4 flex flex-wrap items-center gap-4 p-5"
            >
              <IconTile :icon="Braces" />
              <span class="min-w-0 flex-1">
                <span class="block font-display text-base font-semibold text-foreground">API reference</span>
                <span class="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  Every REST endpoint of this node, styled and searchable, straight from its OpenAPI document.
                </span>
              </span>
              <ArrowRight class="h-4 w-4 shrink-0 text-primary" />
            </RouterLink>
          </template>
        </main>
      </div>
    </div>
  </div>
</template>
