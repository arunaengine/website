<script setup lang="ts">
import Input from '@/components/ui/Input.vue'
import IconTile from '@/components/ui/IconTile.vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Select from '@/components/ui/Select.vue'
import Pagination from '@/components/ui/Pagination.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import DatasetMap from '@/components/docs/DatasetMap.vue'
import DocsPicture from '@/components/docs/DocsPicture.vue'
import WhereDataLivesFigure from '@/components/docs/WhereDataLivesFigure.vue'
import { Activity, ArrowLeftRight, ArrowRight, BadgeCheck, Bot, Box, Braces, ChevronDown, CircleCheck, CirclePlus, ClipboardList, Clock, Compass, Copy, Database, Eraser, Eye, File, FileJson, FileJson2, Files, FileText, Fingerprint, Gauge, GitBranch, Globe, HardDrive, Hash, History, IdCard, Import, KeyRound, LayoutDashboard, Library, Lightbulb, Link2, List, ListChecks, MapPin, MapPinCheck, NotebookPen, Package, PanelLeft, PencilLine, Play, Plug, RefreshCw, Rocket, Route, Scale, Search, Send, Server, Settings, Share2, Shield, ShieldCheck, Smartphone, Sparkles, Split, SquareTerminal, Tag, Tags, Trash2, Upload, Users, Waypoints, Workflow, Wrench, BookOpen, BookOpenCheck, BookText } from '@lucide/vue'
import { useTheme } from '@/composables/useTheme'
import { computed, defineComponent, h, ref, watch, type Component } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { PAGE_MIN } from '@/composables/usePagedList'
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
  ArrowLeftRight,
  BadgeCheck,
  Bot,
  Box,
  Braces,
  CircleCheck,
  CirclePlus,
  ClipboardList,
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
  Library,
  Lightbulb,
  Link2,
  ListChecks,
  MapPin,
  MapPinCheck,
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
// Each picture of the portal exists in both themes, the light one as <name>-light.jpg.
const { isDark } = useTheme()
// A light one that is missing falls back to the dark one, and a missing picture takes its
// caption along.
const missing = ref(new Set<string>())
const picture = (src = '') => {
  const light = src.replace(/\.jpg$/, '-light.jpg')
  return isDark.value || missing.value.has(light) ? src : light
}
const lost = (src: string) => (missing.value = new Set(missing.value).add(src))
// A long page lists its sections beside the text; on a narrow window, or with very many of them,
// in a menu above it.
const outline = computed(() => (topic.value && topic.value.sections.length > 3 ? topic.value.sections.map((section) => ({ value: sectionId(section.title), label: section.title })) : []))
const beside = computed(() => outline.value.length > 0 && outline.value.length <= 16)
const tour = computed(() => topic.value?.tour ?? [])
// A guide either narrates its controls or hands over to an interactive tutorial.
const tutorial = computed(() => topic.value?.tutorial ?? null)
const topicGroups = computed(() => {
  // Guides lead: they are the way in. The concept wiki sits below them.
  const groups: Array<{ kind: DocsTopicKind; label: string; icon: Component; topics: typeof docsTopics }> = [
    {
      kind: 'Guide',
      label: 'How-to guides',
      icon: BookOpenCheck,
      topics: docsTopics.filter((entry) => entry.kind === 'Guide'),
    },
    {
      kind: 'Concept',
      label: 'Concepts',
      icon: BookText,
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
// A long group shows ten topics a page and opens on the page of the open topic.
type TopicGroup = (typeof topicGroups.value)[number]
const pages = ref<Partial<Record<DocsTopicKind, number>>>({})
watch(topicSlug, () => (pages.value = {}))
const paged = (group: TopicGroup) => !docsQuery.value.trim() && group.topics.length > PAGE_MIN
const pageOf = (group: TopicGroup) =>
  pages.value[group.kind] ?? Math.floor(Math.max(0, group.topics.findIndex((entry) => entry.slug === topicSlug.value)) / PAGE_MIN) + 1
const listed = (group: TopicGroup) =>
  paged(group) ? group.topics.slice((pageOf(group) - 1) * PAGE_MIN, pageOf(group) * PAGE_MIN) : group.topics.filter(matchesQuery)
// The usual ways in; the tour leads and takes a row of its own on a phone.
const STARTS: Array<{ slug: string; title: string; icon: Component }> = [
  { slug: 'portal-tour', title: 'Take the tour', icon: Compass },
  { slug: 'upload-data', title: 'Upload files', icon: Upload },
  { slug: 'first-dataset', title: 'Describe a dataset', icon: FileJson2 },
  { slug: 'compute-run', title: 'Run an analysis', icon: Workflow },
  { slug: 'first-group', title: 'Create a group', icon: Users },
]
const CHOOSER = 'h-11 rounded-xl border-border-subtle bg-card px-2 font-medium shadow-[var(--surface-shadow)]'
const topicOptions = computed(() => [{ value: '', label: 'All topics', icon: BookOpen }, ...topicGroups.value.flatMap((group) => group.topics.map((entry) => ({ value: entry.slug, label: entry.title })))])
// The two choosers of a topic wear the look of the section chooser of the other pages.
const outlineOptions = computed(() => [{ value: '', label: 'On this page', icon: List }, ...outline.value])
</script>

<template>
  <div>
    <PageHeader
      :title="topic?.title ?? 'Docs'"
      :crumbs="topic ? [{ label: topic.title }] : []"
    >
      <template #actions>
        <Button size="sm" variant="outline" as-child>
          <RouterLink :to="{ name: 'api-reference' }"><Braces class="h-4 w-4" /> API reference</RouterLink>
        </Button>
      </template>
    </PageHeader>

    <div class="w-full page-x py-6">
      <div class="grid min-w-0 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <!-- The list stands flat beside the page. On a phone the start page opens with the search and ends with the
             list, which moves up to the search while someone types; a topic has its trail and a menu instead. -->
        <nav class="h-fit max-lg:contents" :class="topic ? 'max-lg:!hidden' : ''" aria-label="Docs topics">
          <Input v-model="docsQuery" type="search" placeholder="Search the docs" aria-label="Search the docs" class="max-lg:order-1" />
          <div :class="docsQuery.trim() ? 'max-lg:order-2' : 'max-lg:order-4'">
            <p v-if="docsQuery.trim() && !docsTopics.some(matchesQuery)" class="px-2.5 pt-3 text-sm text-muted-foreground">No matching topics</p>
            <div v-for="group in topicGroups" v-show="group.topics.some(matchesQuery)" :key="group.kind" class="mt-4 max-lg:mt-0 max-lg:[&+div]:mt-4">
              <h2>
                <button type="button" class="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left font-display text-sm font-semibold text-foreground hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-expanded="groupOpen(group.kind)" @click="toggleGroup(group.kind)">
                  <IconTile :icon="group.icon" size="xs" />
                  <span class="min-w-0 flex-1">{{ group.label }}</span>
                  <span class="font-sans text-xs font-normal tabular-nums text-muted-foreground">{{ group.topics.length }}</span>
                  <ChevronDown class="size-4 text-muted-foreground transition-transform" :class="groupOpen(group.kind) ? 'rotate-180' : ''" aria-hidden="true" />
                </button>
              </h2>
              <ul v-show="groupOpen(group.kind)" class="mt-1 space-y-0.5">
                <li v-for="entry in listed(group)" :key="entry.slug">
                  <RouterLink
                    :to="{ name: 'docs', params: { topic: entry.slug } }"
                    class="flex min-h-8 items-center rounded-lg px-2.5 py-1.5 text-[13px] leading-[18px] transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    :class="topicSlug === entry.slug ? 'nav-current font-semibold text-foreground' : 'text-muted-foreground hover:bg-foreground/[0.04]'"
                    :aria-current="topicSlug === entry.slug ? 'page' : undefined"
                  >
                    {{ entry.title }}
                  </RouterLink>
                </li>
                <!-- Ten at a time; a search shows every match. -->
                <li v-if="paged(group)" class="flex items-center justify-between px-2.5 pt-1 text-xs tabular-nums text-muted-foreground">
                  <span>{{ (pageOf(group) - 1) * PAGE_MIN + 1 }}-{{ Math.min(pageOf(group) * PAGE_MIN, group.topics.length) }} of {{ group.topics.length }}</span>
                  <Pagination :page="pageOf(group)" :page-count="Math.ceil(group.topics.length / PAGE_MIN)" :has-next="pageOf(group) * PAGE_MIN < group.topics.length" @update:page="(value: number) => (pages = { ...pages, [group.kind]: value })" />
                </li>
              </ul>
            </div>
          </div>
        </nav>

        <main class="min-w-0 max-lg:order-3">
          <template v-if="topic">
            <!-- Below 1024 px the list of topics is a menu above the page. -->
            <div class="mb-5 grid gap-3 sm:grid-cols-2" :class="!outline.length ? 'lg:hidden' : beside ? 'xl:hidden' : ''">
              <Select model-value="" :options="topicOptions" aria-label="All topics" :class="`${CHOOSER} lg:hidden`" @update:model-value="(slug: string) => router.push({ name: 'docs', params: { topic: slug } })" />
              <Select v-if="outline.length" model-value="" :options="outlineOptions" aria-label="On this page" :class="CHOOSER" @update:model-value="(id: string) => router.push({ name: 'docs', params: { topic: topicSlug }, hash: id ? `#${id}` : '' })" />
            </div>
            <div :class="beside ? 'grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_12rem]' : ''">
            <div class="min-w-0 space-y-5">
            <!-- A guide either narrates the real controls or offers the tutorial. -->
            <div v-if="tour.length || tutorial" class="surface surface-guide flex flex-wrap items-center gap-4 p-4">
              <IconTile :icon="tutorial ? Play : Compass" />
              <div class="min-w-0 flex-1 basis-48">
                <p class="font-display text-sm font-semibold text-foreground">
                  {{ tutorial ? 'Practice without creating data' : 'Guided tour' }}
                </p>
                <p v-if="!tutorial" class="text-xs text-muted-foreground">{{ tour.length }} steps</p>
              </div>
              <Button v-if="tutorial" as-child>
                <RouterLink :to="{ name: `tutorial-${tutorial}` }"><Play class="h-4 w-4" /> Start tutorial</RouterLink>
              </Button>
              <Button v-else @click="startTour(tour)"><Play class="h-4 w-4" /> Start tour</Button>
            </div>
            <article class="surface overflow-hidden">
              <section
                v-for="(section, sectionIndex) in topic.sections"
                :id="sectionId(section.title)"
                :key="section.title"
                class="group/section px-5 py-5 sm:px-7"
                :class="sectionIndex ? 'border-t border-border-subtle' : ''"
              >
                <!-- A drawn figure says it first, over the whole width of the page. -->
                <figure v-if="section.image?.figure" class="-mx-5 -mt-5 mb-5 border-b border-border-subtle sm:-mx-7"><component :is="docsFigures[section.image.figure]" /></figure>
                <h2 class="flex items-center gap-2.5 type-section-title">
                  <IconTile :icon="sectionIcon(section.icon)" size="xs" />
                  <RouterLink :to="{ name: 'docs', params: { topic: topic.slug }, hash: `#${sectionId(section.title)}` }" class="min-w-0 hover:underline" title="Link to this section">{{ section.title }}</RouterLink>
                </h2>
                <DocsPicture
                  v-if="section.image?.src && section.image.lead && !missing.has(section.image.src)"
                  :src="picture(section.image.src)"
                  :phone="picture(section.image.src).replace(/(-light)?\.jpg$/, '-phone$1.jpg')"
                  :alt="section.image.alt"
                  :title="section.title"
                  :caption="section.image.caption"
                  class="mt-4"
                  @lost="lost(picture(section.image.src))"
                />
                <div v-if="section.paragraphs" class="mt-3 max-w-prose space-y-3 text-sm leading-relaxed text-foreground/85">
                  <p v-for="paragraph in section.paragraphs" :key="paragraph"><DocsInline :text="paragraph" /></p>
                </div>
                <ul v-if="section.bullets" class="mt-3 max-w-prose list-disc space-y-2 pl-5 text-sm leading-relaxed text-foreground/85 marker:text-muted-foreground">
                  <li v-for="bullet in section.bullets" :key="bullet"><DocsInline :text="bullet" /></li>
                </ul>
                <dl v-if="section.terms" class="mt-3 max-w-prose divide-y divide-border-subtle text-sm leading-relaxed">
                  <div v-for="entry in section.terms" :key="entry.term" class="gap-x-4 py-2.5 first:pt-0 last:pb-0 sm:grid sm:grid-cols-[8rem_minmax(0,1fr)]">
                    <dt class="font-medium text-foreground">{{ entry.term }}</dt>
                    <dd class="text-foreground/85"><DocsInline :text="entry.text" /></dd>
                  </div>
                </dl>
                <ol v-if="section.steps" class="mt-3 max-w-prose space-y-2 text-sm leading-relaxed text-foreground/85">
                  <li v-for="(step, stepIndex) in section.steps" :key="step" class="flex items-start gap-3">
                    <span
                      class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-tone-neutral-edge bg-tone-neutral-ground text-xs font-medium tabular-nums text-tone-neutral"
                    >
                      {{ stepIndex + 1 }}
                    </span>
                    <span class="min-w-0"><DocsInline :text="step" /></span>
                  </li>
                </ol>
                <div v-if="section.table" class="mt-3 min-w-0 overflow-x-auto rounded-md border border-border">
                  <table class="w-full min-w-max text-sm">
                    <thead class="text-xs text-muted-foreground">
                      <tr>
                        <th v-for="column in section.table.columns" :key="column" class="px-3 py-2 text-left font-medium">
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
                <DocsPicture
                  v-if="section.image?.src && !section.image.lead && !missing.has(section.image.src)"
                  :src="picture(section.image.src)"
                  :phone="picture(section.image.src).replace(/(-light)?\.jpg$/, '-phone$1.jpg')"
                  :alt="section.image.alt"
                  :title="section.title"
                  :caption="section.image.caption"
                  class="mt-4"
                  @lost="lost(picture(section.image.src))"
                />
              </section>
            </article>
            </div>
            <nav v-if="beside" class="sticky top-20 max-xl:hidden" aria-label="On this page">
              <p class="type-label pb-1.5">On this page</p>
              <ul class="space-y-0.5 border-l border-border-subtle">
                <li v-for="entry in outline" :key="entry.value">
                  <RouterLink :to="{ name: 'docs', params: { topic: topicSlug }, hash: `#${entry.value}` }" class="block rounded-r-lg py-1 pl-3 text-[13px] leading-[18px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{{ entry.label }}</RouterLink>
                </li>
              </ul>
            </nav>
            </div>
          </template>

          <EmptyState
            v-else-if="topicSlug"
            title="Docs topic not found"
          >
            <Button variant="outline" as-child><RouterLink :to="{ name: 'docs' }">Browse Docs</RouterLink></Button>
          </EmptyState>

          <template v-else>
            <!-- The ways in look like those of the dashboard; the tour leads. Three stand above two. -->
            <ul class="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-6">
              <li v-for="(start, index) in STARTS" :key="start.slug" class="first:max-xl:col-span-2" :class="index < 3 ? 'xl:col-span-2' : 'xl:col-span-3'">
                <RouterLink :to="{ name: 'docs', params: { topic: start.slug } }" class="surface surface-link group/start flex h-full items-center gap-2.5 p-2.5 sm:gap-3 sm:p-4">
                  <IconTile :icon="start.icon" class="max-sm:size-8" />
                  <span class="min-w-0 flex-1 text-sm font-medium text-foreground">{{ start.title }}</span>
                  <ArrowRight class="size-4 shrink-0 text-muted-foreground transition-transform max-sm:hidden group-hover/start:translate-x-0.5 group-hover/start:text-primary" aria-hidden="true" />
                </RouterLink>
              </li>
            </ul>

            <!-- The core idea, drawn: data + metadata become a dataset, datasets form a graph. -->
            <section class="mt-8" aria-label="Files and metadata">
              <SectionHeading title="Files and metadata" :icon="Waypoints" />
              <DatasetMap class="surface overflow-hidden" />
            </section>
          </template>
        </main>
      </div>
    </div>
  </div>
</template>
