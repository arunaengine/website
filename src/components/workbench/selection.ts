// The files and folders a person selected on the Desk: the Files window sets them, Start reads them.
import { computed, effectScope, shallowRef, watch, type ComputedRef } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import type { FileRef } from './types'

// One selection for the whole Desk.
const held = shallowRef<FileRef[]>([])
let installed = false

// A selection of an older session or another group is gone for good, also after switching back.
function install() {
  if (installed) return
  installed = true
  effectScope(true).run(() => {
    const { sessionEpoch } = useAruna()
    watch([sessionEpoch, activeGroupId], () => (held.value = []), { flush: 'sync' })
  })
}

/** The Desk's one selection of files and folders. */
export interface DeskSelection {
  /** The selection; empty once the session changes or another group is chosen in the top bar. */
  files: ComputedRef<FileRef[]>
  /** Replaces the selection. */
  set: (files: FileRef[]) => void
  clear: () => void
}

/** The selection shared by every window of the Desk. */
export function useDeskSelection(): DeskSelection {
  install()
  return {
    files: computed(() => held.value),
    set(next) {
      held.value = [...next]
    },
    clear() {
      held.value = []
    },
  }
}
