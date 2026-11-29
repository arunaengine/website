// The size of an element in pixels as it changes, for windows that show as much as fits.
import { onScopeDispose, ref, watch, type Ref } from 'vue'

/** Width and height of `target`; both stay 0 until it is shown and where nothing measures them. */
export function useBoxSize(target: Ref<HTMLElement | null>) {
  const width = ref(0)
  const height = ref(0)
  let observer: ResizeObserver | null = null
  watch(target, (element) => {
    observer?.disconnect()
    observer = null
    if (!element || typeof ResizeObserver === 'undefined') return
    observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      width.value = Math.floor(entry.contentRect.width)
      height.value = Math.floor(entry.contentRect.height)
    })
    observer.observe(element)
  }, { immediate: true, flush: 'post' })
  onScopeDispose(() => observer?.disconnect())
  return { width, height }
}
