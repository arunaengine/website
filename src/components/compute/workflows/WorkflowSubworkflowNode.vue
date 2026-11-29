<script setup lang="ts">
// A step whose tool is a whole workflow: drawn like a step, with a dashed frame and its label.
import WorkflowStepNode from './WorkflowStepNode.vue'
import type { StepNodeData } from './nodeData'

defineProps<{ data: StepNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <WorkflowStepNode :data="data" subworkflow @configure="(id: string) => emit('configure', id)" />
</template>
