// Share links: the owner's links on each node and what a visitor without an account may do with one.
import type { Handler } from '../context'
import { ownerRoutes } from '../shares/owner'

export const shareRoutes: Record<string, Handler> = {
  ...ownerRoutes,
}
