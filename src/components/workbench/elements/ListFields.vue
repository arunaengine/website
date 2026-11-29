<script setup lang="ts">
// The List's part of the settings form: the order of its rows and how many of them show.
import type { Fields, Model, Naming } from '../expression'
import OrderFields from './OrderFields.vue'

// `settings` is part of every kind's contract; a List keeps its options under "More settings".
defineProps<{ model: Model; fields: Fields; naming: Naming; settings?: unknown }>()
const emit = defineEmits<{ change: [model: Model] }>()
</script>

<template>
  <OrderFields :model="model" :fields="fields" :naming="naming" @change="(next: Model) => emit('change', next)" />
</template>
