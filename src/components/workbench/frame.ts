// The bond between the Desk's frame of one window and the content of that window.
import { inject, provide, ref, shallowRef, type Component, type InjectionKey, type Ref } from 'vue'
import type { WindowSpec } from './types'

/** One thing a window offers: an entry of its "..." menu, or a button beside its title. */
export interface WindowAction {
  label: string
  icon: Component
  run: () => void
  /** Shown in the danger color, such as a removal. */
  danger?: boolean
}

/** What the content of a window reads from its frame and sets for it. */
export interface WindowContext {
  /** The window as its layout stores it. Change it only through `setSettings` and `setTitle`. */
  spec: Readonly<Ref<WindowSpec>>
  /** The group of the top bar, null while none is chosen. Bind every read to it. */
  groupId: Readonly<Ref<string | null>>
  /** Merges a patch into the window's settings; the layout stores the change. */
  setSettings: (patch: Record<string, unknown>) => void
  /** Names the window; null shows the kind's name again. */
  setTitle: (title: string | null) => void
  /** One short line beside the title, such as "My files"; null shows none. */
  subtitle: Ref<string | null>
  /** The name shown while the window has no title of its own, such as an element's sentence; null shows the kind's name. */
  fallback: Ref<string | null>
  /** The icon of what the window holds now, where it is not the one of its kind. */
  icon: Ref<Component | null>
  /** The content's own entries of the "..." menu, shown above the frame's Move, Resize and Remove. */
  menu: Ref<WindowAction[]>
  /** Buttons beside the title, such as "Add files". Keep them to one or two. */
  header: Ref<WindowAction[]>
  /** The height in px its content needs to show whole; the Desk uses it until a person sizes the window. */
  natural: Ref<number | null>
  /** True while the window shows on the full screen, where its content may show more. */
  focused: Readonly<Ref<boolean>>
}

/** What the frame hands to `provideDeskWindow`. */
export type WindowFrame = Pick<WindowContext, 'spec' | 'groupId' | 'setSettings' | 'setTitle' | 'focused'>

const KEY: InjectionKey<WindowContext> = Symbol('desk window')

/** Called by the Desk's window frame: gives its content the window and returns what the content sets. */
export function provideDeskWindow(frame: WindowFrame): WindowContext {
  const context: WindowContext = { ...frame, subtitle: ref(null), fallback: ref(null), icon: shallowRef(null), menu: ref([]), header: ref([]), natural: ref(null) }
  provide(KEY, context)
  return context
}

/** Called in the setup of a window's content; throws outside a Desk window. */
export function useDeskWindow(): WindowContext {
  const found = inject(KEY, null)
  if (!found) throw new Error('A Desk window needs the window frame around it.')
  return found
}
