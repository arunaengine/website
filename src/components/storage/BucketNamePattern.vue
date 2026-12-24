<script setup lang="ts">
// How the S3 buckets of new buckets are named, in words: the part that differs stands as "bucket name".
import { computed } from 'vue'

const props = defineProps<{ template: string; group?: string }>()

const NAMES: Record<string, string> = { '{bucket}': 'bucket name', '{group}': 'group name' }
const parts = computed(() =>
  props.template.trim().split(/(\{bucket\}|\{group\})/).filter(Boolean).map((part) =>
    part === '{group}' && props.group ? { text: props.group, stands: false } : { text: NAMES[part] ?? part, stands: part in NAMES }))
</script>

<template>
  <span class="font-mono text-foreground [overflow-wrap:anywhere]"><template v-for="(part, index) in parts" :key="index"><span v-if="part.stands" class="chip mx-0.5 whitespace-nowrap font-sans">{{ part.text }}</span><template v-else>{{ part.text }}</template></template></span>
</template>
