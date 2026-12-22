<script setup lang="ts">
// A person's initials in a quiet circle, as groups show theirs; your own is blue, as in the top bar.
import { computed } from 'vue'
import Avatar from '@/components/ui/Avatar.vue'
import { personColor, initials } from '@/composables/aruna/format'

const props = withDefaults(defineProps<{ id: string; name?: string; size?: 'xs' | 'sm' | 'md' | 'lg'; own?: boolean }>(), { name: '', size: 'md' })
const user = computed(() => ({ name: props.name, initials: initials(props.name), avatarColor: props.own ? personColor(props.id) : '' }))
</script>

<template>
  <Avatar :user="user" :size="size" :class="own ? '' : 'border border-tone-neutral-edge bg-tone-neutral-ground font-medium text-tone-neutral ring-0'" aria-hidden="true" />
</template>
