import { describe, expect, it } from 'vitest'
import { toolInvalidation, toolSucceeded } from './invalidation'
import { DENIAL_MESSAGE } from './types'

describe('toolInvalidation', () => {
  it('names the lists a write changes and whether the dashboard counts it', () => {
    expect(toolInvalidation('create_dataset')).toEqual({ topics: ['datasets', 'usage'], bumpDashboard: true })
    expect(toolInvalidation('update_profile')).toEqual({ topics: ['profiles'], bumpDashboard: true })
    expect(toolInvalidation('create_bucket')).toEqual({ topics: ['buckets', 'usage'], bumpDashboard: true })
    expect(toolInvalidation('move_object')).toEqual({ topics: ['objects', 'usage'], bumpDashboard: true })
    expect(toolInvalidation('repeat_workflow_run')).toEqual({ topics: ['runs'], bumpDashboard: true })
    expect(toolInvalidation('publish_workflow_version')).toEqual({ topics: ['workflows'], bumpDashboard: false })
    expect(toolInvalidation('automation_start')).toEqual({ topics: ['automations', 'runs'], bumpDashboard: true })
    expect(toolInvalidation('applet_pause')).toEqual({ topics: ['applets'], bumpDashboard: false })
  })

  it('names nothing for reads, draft edits and unknown tools', () => {
    for (const name of ['list_objects', 'get_profile', 'edit_entity', 'apply_profile', 'constructor', 'toString']) {
      expect(toolInvalidation(name)).toBeNull()
    }
  })
})

describe('toolSucceeded', () => {
  it('counts a result as a change unless it is an error answer or a denial', () => {
    expect(toolSucceeded({ document_id: '01H' })).toBe(true)
    expect(toolSucceeded('done')).toBe(true)
    expect(toolSucceeded(null)).toBe(true)
    expect(toolSucceeded({ error: 'The tool reported an error: "quota"' })).toBe(false)
    expect(toolSucceeded({ error: DENIAL_MESSAGE })).toBe(false)
  })
})
