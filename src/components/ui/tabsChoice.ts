import type { ComputedRef, InjectionKey } from 'vue'

/** The open tab and its setter, for a control that stands in for the row of tabs. */
export interface TabsChoice {
  value: ComputedRef<string>
  set: (value: string) => void
  /** The list stands beside the content instead of above it. */
  side?: ComputedRef<boolean>
}

export const TABS_CHOICE: InjectionKey<TabsChoice> = Symbol('tabs choice')
