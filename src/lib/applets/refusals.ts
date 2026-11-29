// Plain words for each refusal of the node's applet routes. A screen shows these, never the node's
// text or code; the node's fixed texts are matched here, in one place.
import type { AppletRefusal } from '@/lib/api/applets'
import { featureText } from '@/lib/automations/refusals'
import { retryText } from '@/lib/automations/words'

/** What the call was about, so a refusal names the right thing. */
export type Subject = 'applet' | 'version' | 'source' | 'draft' | 'domain' | 'visit'

// The node's own texts (record.rs, change.rs, hosts.rs, wire.rs, source.rs, builds.rs) and their words.
const NODE_TEXTS: ReadonlyArray<[RegExp, string]> = [
  [/^no such version/, 'This version is not known. It may have been removed.'],
  [/^the version is not approved or was taken down/, 'Only an approved version that is not taken down can serve.'],
  [/^nothing waits for approval/, 'Nothing waits for approval now. It was decided in the meantime.'],
  [/^the applet is not live/, 'Only a live applet can be paused.'],
  [/^the applet is not paused by its owner/, 'Only a paused applet can resume.'],
  [/^the applet has no repository/, 'This applet has no source to change or build.'],
  [/^the draft is not ready|^the build has no captured outputs/, 'Only a ready draft can be kept.'],
  [/^the build already finished|was captured already/, 'This build was taken in already.'],
  [/^the version number is stale/, 'Another version was made meanwhile. Nothing changed.'],
  [/is not a path of the applet's group/, 'Every path it reads must be in the applet\'s group.'],
  [/overlaps the visitor submission folder/, 'A path it reads overlaps the folder visitors write to. Choose another folder.'],
  [/^origins are exact https origins/, 'Each site must be an exact https:// address without a path, and not the applet\'s own.'],
  [/^at most \d+ embedding origins/, 'Too many sites may frame it. Remove some first.'],
  [/^adding the origin .* needs approval/, 'A new site that may frame it needs a request for approval.'],
  [/^slugs are 1 to 40 characters/, 'The address takes 1 to 40 lower case letters, digits or hyphens, not at the start or end.'],
  [/^not a valid host name/, 'This is not a valid domain name.'],
  [/^a custom domain must be a subdomain outside/, 'Use a subdomain of three parts or more, outside the applets\' own domain.'],
  [/cannot share a registered domain/, 'A custom domain cannot share its domain with the portal, the API, S3 or the sign-in service.'],
  [/^the revision or folder does not exist/, 'That folder or revision is not in the source.'],
  [/no index\.html|index\.html/, 'The folder needs an index.html at its top.'],
  [/belongs to a different group/, 'That workflow belongs to another group.'],
  [/stays with the metadata document/, 'The metadata files stay with the Dataset and cannot be changed here.'],
  [/is not base64|empty change/, 'The node did not take these file changes.'],
  [/^this node hosts no applets/, 'This node hosts no applets.'],
  [/^this node builds no applets/, 'This node builds no applets.'],
  [/^applet hosting is disabled because/, 'Applet hosting is off on this node, because its domain is too close to a sign-in service.'],
]

const NOT_FOUND: Record<Subject, string> = {
  applet: 'This applet is not known. It may belong to a group you cannot read.',
  version: 'This version is not known, or it was taken down.',
  source: 'This applet or its source is not known.',
  draft: 'This draft is gone. It was kept, deleted or it expired.',
  domain: 'This domain is not on the applet anymore.',
  visit: 'This applet is not known, or you may not open it.',
}

const NODE_REFUSES: ReadonlyArray<[string, string]> = [
  ['embedding', 'This node does not let other sites frame applets.'],
  ['guest', 'This node does not take guest submissions.'],
  ['custom domains', 'This node does not serve custom domains.'],
]

/** The words for a refusal; `now` and `zone` place a retry time. */
export function refusalText(refusal: AppletRefusal, subject: Subject = 'applet', now: Date = new Date(), zone = 'UTC'): string {
  const known = NODE_TEXTS.find(([pattern]) => pattern.test(refusal.detail))?.[1]
  switch (refusal.kind) {
    case 'not_found':
      return NOT_FOUND[subject]
    case 'forbidden':
      return subject === 'visit' ? 'Only the creator and approvers can preview it.' : 'You may not do this in this group. A group admin may.'
    case 'feature_off':
      return featureText(refusal.feature, refusal.scope)
    case 'stale':
      return 'Someone changed this applet since you opened it. Nothing changed. Read it again.'
    case 'source_moved':
      return 'The source changed since you opened it. Nothing was saved. Read it again and redo your change.'
    case 'elsewhere':
      return 'Another node hosts this applet. Changes go to that node.'
    case 'taken_down':
      return 'This applet is taken down. Nothing can change it anymore.'
    case 'taken':
      return subject === 'domain' ? 'This domain is on the applet already.' : 'This address is taken. Choose another one.'
    case 'no_room':
      return 'No room for another draft. Keep or delete one first.'
    case 'busy':
      return 'The build still runs. Try again once it ends.'
    case 'node_refuses':
      return NODE_REFUSES.find(([word]) => refusal.detail.includes(word))?.[1] ?? 'This node does not allow this.'
    case 'outside_input':
      return 'A linked workflow does not take input from outside the group. Allow that in the Studio and have it approved first.'
    case 'gone':
      return 'This applet was taken down.'
    case 'paused':
      return 'This applet is paused.'
    case 'limited':
      return `Not now. A limit of this applet is reached. ${retryText(refusal.retryAfter, now, zone)}`
    case 'conflict':
    case 'invalid':
      return known ?? (refusal.kind === 'invalid' ? 'The node did not take this. Check what you entered.' : 'This changed in the meantime. Nothing changed.')
    case 'unavailable':
      return known ?? 'The node cannot answer right now. Try again in a moment.'
    default:
      return 'Something went wrong on the node. Try again later.'
  }
}
