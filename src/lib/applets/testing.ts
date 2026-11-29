// A record as the node answers it, for the tests of the applet rules.
import type { Applet, AppletGrants } from '@/lib/api/applets'

export const NO_GRANTS: AppletGrants = {
  read: [],
  references: [],
  start: null,
  submissions: null,
  limits: { cpu_cores: null, ram_bytes: null, walltime_ms: null, upload_bytes: null, visitor_hourly: null, visitor_daily: null, applet_daily: null, active_runs: null },
}

export function sampleApplet(change: Partial<Applet> = {}): Applet {
  return {
    applet_id: '01KAPPLET0000000000000001',
    group_id: '01KGROUP00000000000000001',
    name: 'Submit reads',
    slug: 'submit-reads',
    host: 'submit-reads.apps.example.org',
    repository: null,
    host_node: 'node-1',
    lifecycle: 'live',
    access: 'public',
    serving: 'live',
    live_version: 1,
    versions: [{ version: 1, commit: null, state: 'approved', created_by: 'u1', created_at: '2026-11-20T08:00:00Z', approved_by: 'u2' }],
    grants: NO_GRANTS,
    embedding: { enabled: false, origins: [] },
    guests: null,
    domains: [],
    pending: null,
    account: null,
    created_by: 'u1',
    created_at: '2026-11-20T08:00:00Z',
    revision: 3,
    automation_ids: [],
    ...change,
  }
}
