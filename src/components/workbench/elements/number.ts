// The Number element: one value worked out from the rows of a source, such as how many runs failed.
import type { ElementKind } from '../element'
import NumberFields from './NumberFields.vue'
import NumberOptions from './NumberOptions.vue'

export const ELEMENT: ElementKind = {
  kind: 'number',
  start: "count() from runs\nwhere state = 'Failed'",
  fits: (model) =>
    model.items?.length === 1 && model.items[0]!.kind === 'summary' && model.group === null
      ? null
      : "A Number shows one value. Write, for example: count() from runs where state = 'Failed'.",
  fields: NumberFields,
  heading: ['What it counts', 'The one value it shows, worked out from those rows.'],
  options: NumberOptions,
}
