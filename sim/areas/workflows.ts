// Workflows, their versions and tools, workflow runs and automations; the handlers live in sim/workflows.
import type { Handler } from '../context'
import { automationRoutes } from '../workflows/automations'
import { firingRoutes } from '../workflows/firings'
import { runRoutes } from '../workflows/follow'
import { registryRoutes } from '../workflows/registry'
import { reportRoutes } from '../workflows/reports'
import { toolRoutes } from '../workflows/tools'

export const workflowRoutes: Record<string, Handler> = {
  ...registryRoutes,
  ...toolRoutes,
  ...runRoutes,
  ...reportRoutes,
  ...automationRoutes,
  ...firingRoutes,
}
