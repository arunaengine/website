// The builder's wishes for an applet, read from its applet.json on main of its source repository on the
// host node: who may open it and the workflow its form should start. Read once per applet and
// session, only while `wanted`; an unread or unreadable file is no wish.
import { shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { getSource, type Applet } from '@/lib/api/applets'
import { APPLET_ROOT } from '@/lib/applets/page'
import { specWishes, type SpecWishes } from '@/lib/applets/spec'

const decode = (base64: string) => new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)))

export function useWishes(applet: Ref<Pick<Applet, 'applet_id' | 'repository' | 'host_node'>>, wanted: Ref<boolean>) {
  const wishes = shallowRef<SpecWishes | null>(null)
  let readFor = ''
  let generation = 0
  watch([() => applet.value.applet_id, () => applet.value.repository, sessionEpoch, wanted], async () => {
    const target = applet.value
    const epoch = sessionEpoch.value
    const key = `${target.applet_id} ${epoch}`
    if (key !== readFor) wishes.value = null
    if (!wanted.value || !target.repository || key === readFor) return
    const id = ++generation
    readFor = key
    try {
      const tree = await getSource(target.applet_id, { revision: 'main', contents: true }, await nodeClientReady(target.host_node, epoch))
      if (id !== generation || epoch !== sessionEpoch.value) return
      const file = tree.files.find((entry) => entry.path === `${APPLET_ROOT}/applet.json`)?.content ?? tree.files.find((entry) => entry.path === 'applet.json')?.content
      wishes.value = file ? specWishes(decode(file)) : null
    } catch {
      if (id === generation) readFor = ''
    }
  }, { immediate: true })
  return wishes
}
