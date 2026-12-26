<script setup lang="ts">
// Grants or removes everyone's read access for files, folders or a bucket by
// editing the group's "public" role; the change lands as one role replacement.
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { Globe, Users } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { endpointForNode } from '@/composables/s3/endpoints'
import type { PublicAccess } from '@/composables/usePublicAccess'
import { literalPath } from '@/lib/permissionGlob'
import { coveringRules, publicUrl, targetLabel, type PublicTarget } from '@/lib/publicAccess'
import { errorMessage } from '@/lib/utils'

const props = defineProps<{
  open: boolean
  access: PublicAccess
  nodeId: string | null
  targets: readonly PublicTarget[]
  /** Opened from another dialog, so it must sit above that one. */
  raised?: boolean
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'changed'): void }>()

const busy = ref(false)
const submitError = ref<string | null>(null)

watch(
  () => props.open,
  (open) => {
    if (open) submitError.value = null
  },
)

const rows = computed(() => {
  const own = props.access.role.value
  const others = props.access.roles.value.filter((role) => role.public && role.role_id !== own?.role_id)
  return props.targets.map((target) => {
    const path = props.access.pathOf(props.nodeId, target)
    const rules = props.access.rulesFor(props.nodeId, target)
    // Removal drops only the target's own rule in the "public" role, so a parent
    // rule there or a rule in another public role keeps the target public.
    const inherited = own ? coveringRules([own], path).filter((rule) => rule !== path && rule !== literalPath(path)) : []
    const otherRole = others.find((role) => coveringRules([role], path).length)?.name ?? null
    const endpoint = rules.length ? endpointForNode(props.nodeId) : null
    return {
      target,
      label: targetLabel(target),
      isPublic: rules.length > 0,
      inherited,
      otherRole,
      removable: rules.length > 0 && !inherited.length && !otherRole,
      url: endpoint ? publicUrl(endpoint, target) : null,
    }
  })
})

// Without the group's roles every row is unknown, never group only.
const known = computed(() => Boolean(props.access.detail.value))
const anyPrivate = computed(() => known.value && rows.value.some((row) => !row.isPublic))
const anyRemovable = computed(() => rows.value.some((row) => row.removable))
const keptPublic = computed(() => rows.value.filter((row) => row.isPublic && !row.removable).length)
const growing = computed(() => rows.value.filter((row) => !row.isPublic && row.target.kind !== 'file'))
const growingNote = computed(() =>
  growing.value.length === 1
    ? `All current and future files in this ${growing.value[0].target.kind} become public.`
    : 'All current and future files in these folders become public.',
)
const rolesLink = computed(() => {
  const groupId = props.access.detail.value?.group_id
  return groupId ? { name: 'group', params: { id: groupId }, query: { tab: 'roles' } } : null
})
const blocked = computed(() =>
  props.access.loading.value
    ? null
    : props.access.error.value
      ? `The group's roles could not be loaded: ${props.access.error.value}`
      : !props.access.canManage.value
        ? 'Only group admins can change public access.'
        : null,
)

function ruleName(rule: string): string {
  const inside = literalPath(rule.slice(props.access.root(props.nodeId).length + 1))
  return inside.endsWith('/**') ? `${inside.slice(0, -3)}/` : inside
}

async function apply(action: 'grant' | 'revoke') {
  if (busy.value || blocked.value) return
  busy.value = true
  submitError.value = null
  try {
    if (action === 'grant') await props.access.grant(props.nodeId, props.targets)
    else await props.access.revoke(props.nodeId, rows.value.filter((row) => row.removable).map((row) => row.target))
    emit('changed')
    emit('update:open', false)
  } catch (err) {
    submitError.value = errorMessage(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-lg" :class="raised ? 'z-[var(--z-assistant-modal)]' : undefined">
      <DialogHeader>
        <DialogTitle :icon="Globe">Public access</DialogTitle>
        <DialogDescription>
          Everyone, signed in or not, can read what is public. Managed through the group role
          <RouterLink v-if="rolesLink && access.role.value" :to="rolesLink" class="font-medium text-primary hover:underline">public</RouterLink>
          <template v-else><span class="font-medium text-foreground">public</span>, created when needed</template>.
          <DocsLink icon topic="data-and-deletion" section="Public access" class="ml-0.5" />
        </DialogDescription>
      </DialogHeader>

      <div class="min-w-0 space-y-3">
        <ul class="min-w-0 divide-y divide-border-subtle rounded-md border border-border/60 text-xs">
          <li v-for="row in rows" :key="row.label" class="min-w-0 space-y-1 px-3 py-2">
            <div class="flex items-center justify-between gap-3">
              <span class="min-w-0 break-all">{{ row.label }}</span>
              <Badge v-if="!known" variant="secondary" size="sm" class="shrink-0">
                {{ access.loading.value ? 'Checking' : 'Unknown' }}
              </Badge>
              <Badge v-else :variant="row.isPublic ? 'success' : 'secondary'" size="sm" class="shrink-0">
                <Globe v-if="row.isPublic" class="mr-0.5 size-3" aria-hidden="true" />
                <Users v-else class="mr-0.5 size-3" aria-hidden="true" />
                {{ row.isPublic ? 'Public' : 'Group only' }}
              </Badge>
            </div>
            <p v-if="row.inherited.length" class="text-xs text-muted-foreground">
              Through the rule on {{ ruleName(row.inherited[0]) }}
            </p>
            <p v-else-if="row.otherRole" class="text-xs text-muted-foreground">
              Through the public role {{ row.otherRole }}
            </p>
            <p v-if="row.url" class="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <span class="min-w-0 truncate font-mono" :title="row.url">{{ row.url }}</span>
              <CopyButton :value="row.url" label="Copy the public address" />
            </p>
          </li>
        </ul>
        <Spinner v-if="access.loading.value" show-label label="Loading the group's roles…" />
        <Notice v-else-if="blocked" tone="warning">{{ blocked }}</Notice>
        <Notice v-if="anyPrivate && growing.length">{{ growingNote }}</Notice>
        <Notice v-if="keptPublic && rows.length > 1">
          {{ keptPublic }} of {{ rows.length }} stay public through a folder rule or another public role.
        </Notice>
        <Notice v-if="submitError" tone="error">{{ submitError }}</Notice>
      </div>

      <DialogFooter>
        <DialogClose as-child><Button variant="outline" :disabled="busy">Cancel</Button></DialogClose>
        <Button
          variant="outline"
          :disabled="busy || Boolean(blocked) || !anyRemovable"
          @click="apply('revoke')"
        >
          Remove public access
        </Button>
        <Button :disabled="busy || Boolean(blocked) || !anyPrivate" @click="apply('grant')">
          <Spinner v-if="busy" label="Saving…" />
          <Globe v-else class="h-4 w-4" /> Make public
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
