// Device routes, which only a user node serves for the machine it runs on.
// Every simulated node is a server, and a server answers each of them 404 before any sign-in check.
import type { Handler } from '../context'
import { refuse } from '../router'
import { ROUTE_TABLE } from '../routes'

const serverNode: Handler = () => refuse(404, 'Not found')

export const deviceRoutes: Record<string, Handler> = Object.fromEntries(
  ROUTE_TABLE.filter(([, , area]) => area === 'devices').map(([method, pattern]) => [`${method} ${pattern}`, serverNode]),
)
