<script setup lang="ts">
// Draws the scene of a chart in pixels. It only shows; the chart around it reads the pointer and keys.
import { computed, useId } from 'vue'
import type { Scene, SceneText } from '@/lib/charts/scene'
import { toneOf } from '@/lib/charts/tones'

const props = defineProps<{ scene: Scene; active: number | null; center?: { value: string; caption: string } }>()

const id = useId()
const LOOKS: Record<SceneText['look'], string> = {
  tick: 'fill-muted-foreground tabular-nums',
  caption: 'fill-muted-foreground',
  label: 'fill-foreground',
  value: 'fill-foreground font-medium tabular-nums',
}
const slot = computed(() => (props.active === null ? null : (props.scene.slots[props.active] ?? null)))
const striped = computed(() => [...new Set([...props.scene.bars, ...props.scene.areas].map((mark) => mark.tone))].filter((tone) => toneOf(tone).striped))
const fill = (tone: number) => (toneOf(tone).striped ? `url(#${id}-${tone})` : toneOf(tone).color)
</script>

<template>
  <svg :width="scene.width" :height="scene.height" :viewBox="`0 0 ${scene.width} ${scene.height}`" class="block max-w-full select-none overflow-visible text-xs" aria-hidden="true" data-scene>
    <defs v-if="striped.length">
      <pattern v-for="tone in striped" :id="`${id}-${tone}`" :key="tone" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="5" height="5" :fill="toneOf(tone).color" fill-opacity="0.35" /><rect width="2.5" height="5" :fill="toneOf(tone).color" />
      </pattern>
    </defs>
    <rect v-if="slot && (scene.find === 'row' || (scene.find === 'column' && scene.bars.length))" :x="slot.x" :y="slot.y" :width="slot.width" :height="slot.height" rx="6" class="fill-muted" fill-opacity="0.7" data-live />
    <line v-for="(line, index) in scene.grid" :key="`g${index}`" :x1="line.x1" :x2="line.x2" :y1="line.y1" :y2="line.y2" :class="line.base ? 'stroke-input' : 'stroke-border-subtle'" stroke-width="1" shape-rendering="crispEdges" />
    <path v-for="(area, index) in scene.areas" :key="`a${index}`" :d="area.path" :fill="area.solid ? fill(area.tone) : toneOf(area.tone).color" :fill-opacity="area.solid ? 0.85 : 0.1" />
    <line v-if="slot && scene.lines.length" :x1="slot.tipX" :x2="slot.tipX" y1="4" :y2="scene.grid[0]?.y1 ?? scene.height" class="stroke-muted-foreground" stroke-width="1" data-live />
    <path v-for="(line, index) in scene.lines" :key="`l${index}`" :d="line.path" fill="none" :stroke="toneOf(line.tone).color" stroke-width="2" :stroke-dasharray="toneOf(line.tone).dash || undefined" stroke-linejoin="round" stroke-linecap="round" />
    <path v-for="(bar, index) in scene.bars" :key="`b${index}`" :d="bar.path" :fill="fill(bar.tone)" :data-tone="bar.tone" data-bar />
    <path v-for="arc in scene.arcs" :key="`r${arc.slot}`" :d="arc.path" :fill="fill(arc.tone)" fill-rule="evenodd" :fill-opacity="active === null || active === arc.slot ? 1 : 0.4" :data-arc="arc.slot" />
    <template v-for="(dot, index) in scene.dots" :key="`d${index}`">
      <circle v-if="!dot.quiet || dot.slot === active" :cx="dot.x" :cy="dot.y" :r="dot.slot === active ? 5.5 : 4" :fill="toneOf(dot.tone).color" class="stroke-card" stroke-width="2" :data-tone="dot.tone" data-dot />
    </template>
    <text v-for="(text, index) in scene.texts" :key="`t${index}`" :x="text.x" :y="text.y" :text-anchor="text.anchor" :class="LOOKS[text.look]" :data-look="text.look">{{ text.text }}<title v-if="text.full">{{ text.full }}</title></text>
    <template v-if="center">
      <text :x="scene.width / 2" :y="scene.height / 2 + 2" text-anchor="middle" class="fill-foreground font-display text-lg font-semibold" data-center>{{ center.value }}</text>
      <text :x="scene.width / 2" :y="scene.height / 2 + 20" text-anchor="middle" class="fill-muted-foreground">{{ center.caption }}</text>
    </template>
  </svg>
</template>
