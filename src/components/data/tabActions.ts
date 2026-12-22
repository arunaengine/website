import { provide, ref, type InjectionKey, type Ref } from 'vue'

/** The place at the right end of a page's tab row, null until the row is drawn. */
export const TAB_ACTIONS: InjectionKey<Ref<HTMLElement | null>> = Symbol('tab actions')

/** Called by the page that holds both the row (TabRow) and the tabs' buttons (TabActions). */
export function provideTabActions() {
  provide(TAB_ACTIONS, ref(null))
}
