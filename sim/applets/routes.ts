// Every applet route the portal calls; the handlers live in records.ts and work.ts.
import type { Handler } from '../context'
import { recordRoutes } from './records'
import { workRoutes } from './work'

export const appletRoutes: Record<string, Handler> = { ...recordRoutes, ...workRoutes }
