// The facts of a row as people read them: a time inside a fact becomes "2 hours ago", and the exact
// one stands in the tooltip.
import { formatDateTime, relativeTime } from '@/lib/utils'

const INSTANT = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/g

export function factText(fact: string): { text: string; exact?: string } {
  const times = (fact.match(INSTANT) ?? []).filter((time) => !Number.isNaN(Date.parse(time)))
  if (!times.length) return { text: fact }
  return {
    text: times.reduce((text, time) => text.replace(time, relativeTime(time)), fact),
    exact: times.map((time) => formatDateTime(time)).join(', '),
  }
}
