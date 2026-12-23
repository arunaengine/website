// The scene of a chart of any kind.
import { barScene } from './bars'
import { lineScene } from './lines'
import { pointScene } from './points'
import { ringScene } from './ring'
import type { ChartData, Frame, Scene } from './scene'

export function sceneOf(data: ChartData, frame: Frame): Scene {
  if (data.chart === 'pie') return ringScene(data, frame)
  if (data.chart === 'points') return pointScene(data, frame)
  return data.chart === 'bar' ? barScene(data, frame) : lineScene(data, frame)
}
