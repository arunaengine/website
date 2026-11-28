// Datasets: metadata documents, versions, profiles, repositories and provenance.
import type { Handler } from '../context'
import { documentRoutes } from '../datasets/documents'

export const datasetRoutes: Record<string, Handler> = {
  ...documentRoutes,
}
