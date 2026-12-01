// A workspace as the applet tabs inject it, for their tests: the record, the caller's rights and
// a change that runs the call once against the record it holds, like the real one.
import { computed, ref, shallowRef } from 'vue'
import type { Applet, AppletSettings } from '@/lib/api/applets'
import type { Access, Features } from '@/lib/applets/rights'
import { sampleApplet } from '@/lib/applets/testing'
import type { AppletCall } from './record'

export const HOSTING: NonNullable<AppletSettings['hosting']> = {
  applet_domain: 'apps.example.org',
  custom_domains: true,
  guests: true,
  embedding: true,
  max_origins: 10,
  portal_origin: 'https://portal.example.org',
}

export function fakeWorkspace(options: { applet?: Partial<Applet>; access?: Partial<Access>; features?: Partial<Features>; settings?: Partial<AppletSettings> } = {}) {
  const applet = shallowRef(sampleApplet(options.applet))
  const settings = shallowRef<AppletSettings | null>({ hosting: HOSTING, building: null, feature_on: true, ...options.settings })
  const acting = ref('')
  const calls: string[] = []
  // The next change fails with this text, once.
  const failNext = ref<string | null>(null)
  const record = { applet, settings, settingsLoad: ref('ready'), loadState: ref('ready'), error: ref(null), acting, reload: async () => undefined }
  async function change(key: string, call: AppletCall, done: (next: Applet) => string) {
    calls.push(key)
    if (failNext.value) {
      const text = failNext.value
      failNext.value = null
      return { ok: false, text }
    }
    const answer = await call({ baseUrl: 'https://node.example.org/api/v1', token: 't' }, applet.value)
    if (answer) applet.value = answer
    return { ok: true, text: done(applet.value) }
  }
  return {
    record,
    applet: computed(() => applet.value),
    access: computed<Access>(() => ({ read: true, write: true, admin: false, ...options.access })),
    features: computed<Features>(() => ({ applets: true, automations: true, ...options.features })),
    said: ref(null),
    change,
    calls,
    failNext,
  }
}
