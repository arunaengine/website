// A run that builds an applet's draft. The node submits it in the applet's group, named "<applet> build"
// and tagged to stage its files (build.rs `build_spec`); the portal names it for the applet it builds.
import type { TesTask } from '@/lib/tes'

const STAGING_TAG = 'aruna-engine.org/staging'
const SUFFIX = ' build'

/** The name of the applet a run builds; null for any other run. */
export function appletBuild(task: Pick<TesTask, 'name' | 'tags'>): string | null {
  const name = task.name ?? ''
  if (task.tags?.[STAGING_TAG] !== 'files' || !name.endsWith(SUFFIX)) return null
  return name.slice(0, -SUFFIX.length) || null
}

/** "Build of Isolate assembly table". */
export const buildTitle = (applet: string) => `Build of ${applet}`

/** The kind of such a run, where a run says whether it is a tool run or a workflow run. */
export const BUILD_KIND = 'Applet build'
