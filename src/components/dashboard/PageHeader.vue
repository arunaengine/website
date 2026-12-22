<script setup lang="ts">
// The top of every page: the section's icon, the way back to the pages above it, the title, one
// subtitle line, and the actions at the right. A top page has no way back, the top bar already names the realm.
// A phone keeps the nearest parent, the title and the actions; the manual is in its More menu.
import { computed, provide, type Component } from 'vue'
import { RouterLink, useRoute, type RouteLocationRaw } from 'vue-router'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import { IN_PAGE_HEADER } from '@/components/ui/pageHeader'
import { navEntries, navItemActive, navTone, type NavItem } from '@/components/layout/nav'
import { isDesktop } from '@/lib/desktop'
import { cn } from '@/lib/utils'

export interface Crumb {
  label: string
  to?: RouteLocationRaw
}

// `eyebrow` names the section the page belongs to when the navigation does not; `crumbs` follow it.
const props = withDefaults(
  defineProps<{
    title: string
    description?: string
    eyebrow?: string
    crumbs?: Crumb[]
    class?: string
    /** Classes for the inner column, such as a centered reading width. */
    contentClass?: string
    /** The page's own icon and tone; without them it wears those of its section. */
    icon?: Component
    tone?: TileTone
    /** The manual page this surface belongs to. */
    docs?: { topic: string; section?: string; label?: string }
  }>(),
  { description: undefined, eyebrow: undefined, crumbs: () => [], class: undefined, contentClass: undefined, icon: undefined, tone: undefined, docs: undefined },
)

provide(IN_PAGE_HEADER, true)

const route = useRoute()
const navItem = computed(() => navEntries({ desktop: isDesktop(), isRealmAdmin: true, canInspectUsers: true })
  .find((entry): entry is NavItem => !('separator' in entry) && navItemActive(entry, route?.path ?? '')))
const section = computed<Crumb | null>(() => {
  if (props.eyebrow) return { label: props.eyebrow }
  return navItem.value ? { label: navItem.value.label, to: navItem.value.to } : null
})
const tile = computed(() => props.icon ?? (navItem.value?.icon as Component | undefined))
// The last crumb is the page itself, which the title names.
const parents = computed(() => [...(section.value ? [section.value] : []), ...props.crumbs].slice(0, -1))
</script>

<template>
  <header
    :class="
      cn('relative overflow-hidden border-b border-border-subtle bg-background/70 backdrop-blur', $props.class)
    "
  >
    <!-- The landing hero's grid and wash, dimmed to a page accent. -->
    <div
      aria-hidden="true"
      class="grid-faint pointer-events-none absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_at_50%_0%,black_20%,transparent_75%)]"
    />
    <div aria-hidden="true" class="wash-primary pointer-events-none absolute inset-0 opacity-60" />
    <div :class="cn('w-full px-4 sm:px-6 relative flex items-center gap-3 py-4 sm:gap-4 sm:py-5', contentClass)">
      <slot name="leading"><IconTile v-if="tile" :icon="tile" :tone="tone ?? (navItem ? navTone(navItem) : undefined)" size="xl" class="self-start" :class="description || $slots.description || parents.length ? 'sm:mt-0.5' : ''" /></slot>
      <div class="flex min-w-0 flex-1 flex-col gap-1">
      <nav v-if="parents.length || $slots.breadcrumbs" aria-label="Breadcrumb" class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] leading-[18px] text-muted-foreground">
        <span
          v-for="(crumb, index) in parents"
          :key="`${index}:${crumb.label}`"
          class="inline-flex min-w-0 items-center gap-1.5"
          :class="index < parents.length - 1 ? 'max-sm:hidden' : ''"
        >
          <ChevronLeft class="size-3.5 shrink-0" :class="index ? 'sm:hidden' : ''" aria-hidden="true" />
          <ChevronRight v-if="index" class="size-3.5 shrink-0 max-sm:hidden" aria-hidden="true" />
          <RouterLink v-if="crumb.to" :to="crumb.to" class="truncate hover:text-foreground hover:underline">{{ crumb.label }}</RouterLink>
          <span v-else class="truncate">{{ crumb.label }}</span>
        </span>
        <span v-if="$slots.breadcrumbs" class="ml-1 inline-flex flex-wrap items-center gap-1.5"><slot name="breadcrumbs" /></span>
      </nav>
      <!-- The title takes the room and wraps; below 1024 px a row of actions that does not fit beside it goes below. -->
      <div class="flex items-start justify-between gap-x-4 gap-y-3 max-lg:flex-wrap">
        <div class="min-w-0 flex-1 max-lg:basis-auto">
          <h1 class="type-page-title">
            <slot name="title">{{ title }}</slot>
          </h1>
          <p v-if="description || $slots.description" class="mt-1 text-sm leading-5 text-muted-foreground" :class="$slots.description ? '' : 'max-w-2xl max-sm:hidden'">
            <slot name="description">{{ description }}</slot>
          </p>
        </div>
        <div v-if="$slots.actions || docs" :class="$slots.actions ? '' : 'max-sm:hidden'" class="page-actions flex shrink-0 flex-wrap items-center gap-2 max-sm:max-w-full">
          <slot name="actions" />
          <span v-if="docs" class="inline-flex max-sm:hidden"><DocsLink :topic="docs.topic" :section="docs.section" :label="docs.label ?? 'Read the docs'" button /></span>
        </div>
      </div>
      </div>
    </div>
  </header>
</template>
