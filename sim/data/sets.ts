// Distributed buckets of a group: create a set, read it, and change its members and settings.
// A set keeps one replica range; each change advances the record revision.
import type { AdmissionResponse, ChangeResponse, CreateDistributedRequest, DistributedResponse } from '../../src/lib/api'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { Bucket, Group } from '../world'
import { groupAccess, type BucketAccess } from './access'
import { distributedSet, setRevisions } from './buckets'
import { profileOf } from './model'

export const setRoutes: Record<string, Handler> = {
  'POST /data/groups/{group_id}/distributed-buckets': createSet,
  'GET /data/groups/{group_id}/distributed-buckets/{set_id}': (context) => json(current(context, setOf(context, false).bucket)),
  'DELETE /data/groups/{group_id}/distributed-buckets/{set_id}': (context) => {
    const { bucket } = setOf(context, true)
    if (context.state.store.liveCount(bucket).objects) refuse(409, 'The publisher refused the change: the bucket still holds files.')
    const answer = change(context, bucket)
    context.state.world.buckets = context.state.world.buckets.filter((entry) => entry.name !== bucket.name)
    return json(answer)
  },
  'POST /data/groups/{group_id}/distributed-buckets/{set_id}/admission': (context) => json(admission(context, setOf(context, true).bucket)),
  'POST /data/groups/{group_id}/distributed-buckets/{set_id}/copies': (context) => json(change(context, setOf(context, true).bucket)),
  'POST /data/groups/{group_id}/distributed-buckets/{set_id}/members': (context) => json(admission(context, setOf(context, true).bucket)),
  'PUT /data/groups/{group_id}/distributed-buckets/{set_id}/settings': (context) => json(change(context, setOf(context, true).bucket)),
  // One range has nothing to split by a key bound, and one replica has no other coordinator.
  'POST /data/groups/{group_id}/distributed-buckets/{set_id}/splits': (context) => (setOf(context, true), refuse(409, 'The publisher refused the change: the range has no split point.')),
  'POST /data/groups/{group_id}/distributed-buckets/{set_id}/transfers': (context) => (setOf(context, true), refuse(409, 'The publisher refused the change: no ready copy replica takes the range.')),
}

/** The set of this group with the id, held by the answering node as coordinator or replica. */
function setOf(context: Context, write: boolean): { group: Group; bucket: Bucket } {
  const { group } = groupAccess(context, write)
  for (const bucket of context.state.world.buckets.filter((entry) => entry.groupId === group.id)) {
    const profile = profileOf(context.state, bucket)
    if (!profile.replica || (bucket.nodeSlug !== context.node.slug && profile.replica !== context.node.slug)) continue
    if (distributedSet(context.state, accessOf(context, bucket))?.set_id === context.params.set_id) return { group, bucket }
  }
  return refuse(404, 'This node holds no record of the set.')
}

// The set's record as the coordinator publishes it; members are known across nodes.
function accessOf(context: Context, bucket: Bucket): BucketAccess {
  const person = signedIn(context)
  const group = context.state.group(bucket.groupId)
  return { person, bucket, group, profile: profileOf(context.state, bucket), admin: group.admins.includes(person.id) }
}

function current(context: Context, bucket: Bucket): DistributedResponse {
  return distributedSet(context.state, accessOf(context, bucket))!
}

function change(context: Context, bucket: Bucket): ChangeResponse {
  const set = current(context, bucket)
  const revision = set.revision + 1
  setRevisions(context.state).set(set.set_id, revision)
  context.state.changed()
  return { set_id: set.set_id, revision }
}

function admission(context: Context, bucket: Bucket): AdmissionResponse {
  const set = current(context, bucket)
  return { set_id: set.set_id, active: true, members: set.members.map((member) => ({ member_id: member.member_id, node_id: member.node_id, admitted: true, error: null })), error: null }
}

async function createSet(context: Context): Promise<Response> {
  const { group } = groupAccess(context, true)
  const body = await readJson<CreateDistributedRequest>(context)
  if (body.layout !== 'replica' && body.layout !== 'sharding') refuse(400, 'Invalid layout')
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(body.bucket ?? '')) refuse(400, 'Invalid bucket name')
  const nodes = (body.nodes ?? []).map((id) => context.state.world.nodes.find((node) => node.id === id) ?? refuse(400, 'Invalid node'))
  if (nodes.length < 2) refuse(400, 'A distributed bucket needs two nodes.')
  if (body.layout === 'sharding') refuse(409, 'The publisher refused the change: this realm keeps replica sets only.')
  if (context.state.world.buckets.some((entry) => entry.name === body.bucket)) refuse(409, 'The publisher refused the change: the bucket exists.')
  const bucket: Bucket = { name: body.bucket, groupId: group.id, nodeSlug: nodes[0]!.slug, createdAtMs: context.state.now(), fileCount: 0 }
  context.state.world.buckets.push(bucket)
  profileOf(context.state, bucket).replica = nodes[1]!.slug
  context.state.changed()
  return json(admission(context, bucket), 201)
}
