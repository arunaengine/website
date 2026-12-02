<script setup lang="ts">
// Fills one value from a readable secret of your own. The list is read when the menu opens and the
// value only when you pick a field, so nothing is read back unless you ask for it.
import { ref } from 'vue'
import { Key } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '@/components/ui/DropdownMenuLabel.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { apiErrorMessage } from '@/lib/api/client'
import { listUserSecrets, readUserSecretValue } from '@/lib/api/secrets'

const props = withDefaults(defineProps<{ target?: string }>(), { target: 'this value' })
const emit = defineEmits<{ (e: 'fill', value: string): void }>()

interface Choice {
  name: string
  field: string
  label: string
}

const choices = ref<Choice[] | null>(null)
const failure = ref('')

async function opened(open: boolean) {
  if (!open) return
  choices.value = null
  failure.value = ''
  try {
    const secrets = await listUserSecrets(await nodeClientReady(null, sessionEpoch.value))
    choices.value = secrets.filter((secret) => secret.readable && !secret.incomplete).flatMap((secret) => secret.fields.map((field) => ({
      name: secret.name,
      field,
      label: secret.fields.length > 1 ? `${secret.name}, ${field}` : secret.name,
    })))
  } catch (cause) {
    choices.value = []
    failure.value = apiErrorMessage(cause)
  }
}

async function fill(choice: Choice) {
  failure.value = ''
  try {
    const value = await readUserSecretValue(choice.name, await nodeClientReady(null, sessionEpoch.value))
    const text = value.fields[choice.field]
    if (text === undefined) failure.value = 'That field is gone from the secret.'
    else emit('fill', text)
  } catch (cause) {
    failure.value = apiErrorMessage(cause)
  }
}
</script>

<template>
  <div class="inline-flex flex-col items-start gap-1">
    <DropdownMenu @update:open="opened">
      <DropdownMenuTrigger as-child>
        <Button type="button" variant="ghost" size="sm" class="h-7 px-2 text-xs" :aria-label="`Fill ${props.target} from My Secrets`" data-fill-trigger>
          <Key class="size-3.5" /> Fill from My Secrets
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel v-if="choices === null">Reading your secrets</DropdownMenuLabel>
        <DropdownMenuLabel v-else-if="!choices.length">No readable secrets</DropdownMenuLabel>
        <DropdownMenuItem v-for="choice in choices ?? []" :key="`${choice.name}/${choice.field}`" class="font-mono text-xs" @click="fill(choice)">{{ choice.label }}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <span v-if="failure" class="text-xs text-destructive" data-fill-error>{{ failure }}</span>
  </div>
</template>
