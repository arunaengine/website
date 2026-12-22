// Everything that keeps the Create button disabled, in one list, so the review
// summary and the button can never disagree about whether the profile is ready.

export interface ProfileBlocker {
  message: string
  /** The wizard step where the author fixes it; `direct` makes the message itself the link. */
  action?: { label: string; step?: number; direct?: boolean }
}

export interface BlockerInput {
  errors: readonly string[]
  /** The errors that belong to the first step; the others belong to the rules. */
  basics: readonly string[]
  duplicateName: string
  isPublic: boolean
  hasEndpoint: boolean
  publishing: boolean
}

export function profileBlockers(input: BlockerInput): ProfileBlocker[] {
  const blockers: ProfileBlocker[] = input.errors.map((message) => ({
    message,
    action: input.basics.includes(message) ? { label: 'Go to Basics', step: 1, direct: true } : { label: 'Go to Rules', step: 2, direct: true },
  }))
  if (input.duplicateName) {
    blockers.push({ message: input.duplicateName, action: { label: 'Change the name', step: 1 } })
  }
  if (input.isPublic && !input.hasEndpoint) {
    blockers.push({
      message: 'Publishing a public profile needs S3 storage, and this node advertises no S3 endpoint.',
      action: { label: 'Save it as a group profile instead', step: 1 },
    })
  }
  if (input.publishing) blockers.push({ message: 'The profile is being created.' })
  return blockers
}
