// Datasets: metadata documents, versions, profiles, repositories and provenance.
import type { Handler } from '../context'
import { checkRoutes } from '../datasets/checks'
import { documentRoutes } from '../datasets/documents'
import { historyRoutes } from '../datasets/history'
import { publishRoutes } from '../datasets/publish'
import { sparqlRoutes } from '../datasets/sparql'
import { transferRoutes } from '../datasets/transfers'

export const datasetRoutes: Record<string, Handler> = {
  ...documentRoutes,
  ...historyRoutes,
  ...checkRoutes,
  ...publishRoutes,
  ...sparqlRoutes,
  ...transferRoutes,
}
