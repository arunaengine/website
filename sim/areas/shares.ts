// Share links: the owner's links on each node and what a visitor without an account may do with one.
import type { Handler } from '../context'
import { ownerRoutes } from '../shares/owner'
import { visitRoutes } from '../shares/visit'

export const shareRoutes: Record<string, Handler> = {
  ...ownerRoutes,
  ...visitRoutes,
}
