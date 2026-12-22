import type { InjectionKey, Ref } from 'vue'

/** The end of the row of tabs, where the open tab puts its actions; null until the row is there. */
export const TAB_ACTIONS: InjectionKey<Ref<HTMLElement | null>> = Symbol('tab actions')
