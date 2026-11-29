// Who may read or change a bucket or a group's storage, and on which node, as the node checks it.
import { signedIn, type Context } from '../context'
import { refuse } from '../router'
import type { Bucket, Group, Person } from '../world'
import { profileOf, type BucketProfile } from './model'

export interface BucketAccess {
  person: Person
  bucket: Bucket
  group: Group
  profile: BucketProfile
  /** WRITE on the owning group's admin path. */
  admin: boolean
}

/** READ on the bucket, asked of a node that holds it; a distributed bucket's member node holds it too. */
export function bucketRead(context: Context, name = context.params.bucket!): BucketAccess {
  const person = signedIn(context)
  const { state } = context
  const bucket = state.bucket(name)
  const group = state.group(bucket.groupId)
  state.requireMember(person, group)
  const profile = profileOf(state, bucket)
  if (profile.replica !== context.node.slug) state.requireOwner(bucket, context.node, context.url.pathname)
  return { person, bucket, group, profile, admin: group.admins.includes(person.id) }
}

/** WRITE on the bucket: the group's admin and user roles; the viewer role only reads. */
export function bucketWrite(context: Context, name = context.params.bucket!): BucketAccess {
  const access = bucketRead(context, name)
  context.state.requireWriter(access.person, access.group)
  return access
}

/** WRITE on the owning group's admin path, which the bucket's settings take. */
export function bucketAdmin(context: Context, name = context.params.bucket!): BucketAccess {
  const access = bucketRead(context, name)
  if (!access.admin) refuse(403, 'Forbidden')
  return access
}

/** The group of the path; `admin` needs WRITE on its admin path, otherwise membership is enough. */
export function groupAccess(context: Context, admin: boolean, key = 'group_id'): { person: Person; group: Group } {
  const person = signedIn(context)
  const id = context.params[key]!
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) refuse(400, 'Bad request')
  const group = context.state.group(id)
  context.state.requireMember(person, group)
  if (admin) context.state.requireGroupAdmin(person, group)
  return { person, group }
}

/** The realm-configuration path: realm admins only. */
export function realmConfig(context: Context): Person {
  const person = signedIn(context)
  context.state.requireRealmAdmin(person)
  return person
}

export function noContent(): Response {
  return new Response(null, { status: 204 })
}
