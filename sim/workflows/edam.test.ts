// The node's check knows the terms of the format list it serves (coordinator lib.rs edam_parity),
// so a wire between two listed formats is judged, never left unchecked.
import { describe, expect, it } from 'vitest'
import { seedTools } from './catalog'
import { inspectComposed } from './check'

const text = `uwe_version: "1"
name: report-into-reads
steps:
  trim:
    tool: fastp
    version: 0.23.4
  qc:
    tool: fastqc
    version: 0.12.1
    in:
      reads: trim/report
`

describe('the check of the node', () => {
  it('refuses an HTML report wired into FASTQ reads without calling either an unknown term', () => {
    const { check, graph } = inspectComposed(text, seedTools(['group']))
    const messages = check.diagnostics.map((entry) => entry.message)
    expect(messages.some((message) => message.includes('HTML (format_2331)') && message.includes('FASTQ (format_1930)'))).toBe(true)
    expect(messages.filter((message) => message.includes('is not a term this check knows'))).toEqual([])
    expect(graph.edges.map((edge) => edge.fit)).toEqual(['does_not_fit'])
  })
})
