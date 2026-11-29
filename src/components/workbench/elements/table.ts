// The Table element: the rows of a source with the columns, order and limit a person chooses.
import type { ElementKind } from '../element'
import TableFields from './TableFields.vue'

export const ELEMENT: ElementKind = {
  kind: 'table',
  start: 'select name, state, ended\nfrom runs\norder by ended desc\nlimit 10',
  fits: () => null,
  fields: TableFields,
  heading: ['What it shows', 'The columns it shows and the order of the rows.'],
}
