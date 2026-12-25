import { ref, watch, type Ref } from 'vue'

// Shared Tree|Table preference for the container-data editors (quick run and
// the full task wizard), persisted per browser.
const STORAGE_KEY = 'aruna.computeDataView'

export type ComputeDataView = 'tree' | 'table'

export function useComputeDataView(): Ref<ComputeDataView> {
  let stored: string | null = null
  try {
    stored = localStorage.getItem(STORAGE_KEY)
  } catch {
    stored = null
  }
  const dataView = ref<ComputeDataView>(stored === 'table' ? 'table' : 'tree')
  watch(dataView, (view) => {
    try {
      localStorage.setItem(STORAGE_KEY, view)
    } catch {
      // The choice still applies until the page closes.
    }
  })
  return dataView
}
