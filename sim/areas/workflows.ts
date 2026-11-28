// Workflows, their versions and tools, workflow runs and automations; the handlers live in sim/workflows.
import type { Handler } from '../context'
import { registryRoutes } from '../workflows/registry'
import { toolRoutes } from '../workflows/tools'

export const workflowRoutes: Record<string, Handler> = {
  ...registryRoutes,
  ...toolRoutes,
}
