<script setup lang="ts">
// A person's initials in a circle; the color follows the user id, as in the top bar.
import { computed } from 'vue'
import Avatar from '@/components/ui/Avatar.vue'
import { personColor, initials } from '@/composables/aruna/format'

const props = withDefaults(defineProps<{ id: string; name?: string; size?: 'xs' | 'sm' | 'md' | 'lg' }>(), { name: '', size: 'md' })
const user = computed(() => ({ name: props.name, initials: initials(props.name), avatarColor: personColor(props.id) }))
</script>

<template>
  <Avatar :user="user" :size="size" aria-hidden="true" />
</template>
