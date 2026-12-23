import { describe, expect, it } from 'vitest'
import { diagramName, hexOf, sized, uprightSource } from './diagram'

describe('diagrams', () => {
  it('names a diagram by its first word, past comments and settings', () => {
    expect(diagramName('flowchart LR\nA-->B')).toBe('Flowchart')
    expect(diagramName('---\ntitle: x\n---\n%% note\nsequenceDiagram\nA->>B: hi')).toBe('Sequence')
    expect(diagramName('something')).toBe('Diagram')
  })

  it('stands a sideways flowchart upright and leaves any other as it is', () => {
    expect(uprightSource('flowchart LR\nA-->B')).toBe('flowchart TB\nA-->B')
    expect(uprightSource('graph RL\nA-->B')).toBe('graph BT\nA-->B')
    expect(uprightSource('flowchart TD\nA-->LR')).toBeNull()
    expect(uprightSource('sequenceDiagram')).toBeNull()
  })

  it('gives the drawing its own size', () => {
    const drawing = sized('<svg id="a" width="100%" xmlns="http://www.w3.org/2000/svg" style="max-width: 812.4px; color: red" viewBox="0 0 812.4 95.2"><g/></svg>')
    expect([drawing.width, drawing.height]).toEqual([813, 96])
    expect(drawing.svg).toContain('<svg width="813" height="96" id="a"')
    expect(drawing.svg).not.toContain('100%')
    expect(drawing.svg).not.toContain('max-width')
  })

  it('writes a computed color as Mermaid reads it', () => {
    expect([hexOf('rgb(51, 93, 198)'), hexOf('rgba(0, 10, 255, 0.5)'), hexOf('#abc')]).toEqual(['#335dc6', '#000aff', '#abc'])
  })
})
