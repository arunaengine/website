// The size of an element in pixels as it changes, for windows that show as much as fits.
import { onScopeDispose, ref, watch, type Ref } from 'vue'

/**
 * The height in px the parts of a window need together. A part with `data-scroll` counts with all it
 * holds, whatever room it has now; null where nothing can be measured.
 */
export function naturalHeight(root: HTMLElement | null): number | null {
  if (!root || typeof getComputedStyle === 'undefined') return null
  let total = 0
  for (const part of root.children) {
    const style = getComputedStyle(part)
    const whole = (part.hasAttribute('data-scroll') ? part.firstElementChild : null) ?? part
    total += (whole as HTMLElement).offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom)
  }
  return Number.isFinite(total) ? Math.ceil(total) : null
}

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
