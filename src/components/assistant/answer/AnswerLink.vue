<script setup lang="ts">
// A link of an answer into this portal: the icon of the thing it leads to and its name. A file opens
// over the chat where the surface offers that; any other place opens in the portal itself.
import { computed } from 'vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import { useAssistantObject } from '@/composables/useAssistantObject'
import type { PortalLink } from '@/lib/assistant/answer'
import { THING_ICONS } from '@/lib/assistant/thingLooks'

/** `bare`: the row the link stands in already shows the icon. */
const props = defineProps<{ link: PortalLink; bare?: boolean }>()

const { follow } = useAssistantObject()
const icon = computed(() => (props.link.thing && !props.bare ? THING_ICONS[props.link.thing.kind] : null))

function onClick(event: MouseEvent) {
  const { href, bucket, key } = props.link
  follow(event, href, key ? { bucket, key } : undefined)
}
</script>

<template>
  <a
    :href="link.href"
    class="relative rounded-sm font-medium text-primary hover:underline"
    :class="icon ? 'pl-[1.4em]' : ''"
    :data-thing="link.thing?.kind"
    :data-bucket="link.bucket || undefined"
    :data-object="link.key || undefined"
    @click="onClick"
  ><ObjectIcon v-if="icon && link.key" :name="link.key" class="absolute left-0 top-[0.1em] size-[1.1em]" /><component :is="icon" v-else-if="icon" class="absolute left-0 top-[0.1em] size-[1.1em]" aria-hidden="true" /><slot /></a>
</template>
