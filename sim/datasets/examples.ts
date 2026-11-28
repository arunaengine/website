// The example datasets of each group, as RO-Crate JSON-LD in schema.org and DCMI terms.
// Every value comes from the seed and the thing's id, so a dataset reads the same after a restart.
import { makeUlid } from '../random'
import type { SimState } from '../state'
import type { Group, World } from '../world'
import { Builder, createdAt, type Template } from './builder'
import type { Crate, Entity } from './crate'
import { commitId, GRAPH_PREFIX, type Revision, type SimDocument } from './model'

const DAY_MS = 86_400_000

const CORE: Record<string, Template[]> = {
  'Plant genomics': [
    { kind: 'profile', name: 'Plant field study', description: 'What a plant field study dataset in this group must describe: a name, a description, a license, keywords and an author.', keywords: ['field study', 'phenotyping', 'wheat'] },
    { kind: 'files', name: 'Wheat drought response RNA-seq', description: 'RNA-seq of wheat seedlings under drought and heat stress, with raw reads, counts and sample sheets from two greenhouse batches.', keywords: ['wheat', 'drought', 'RNA-seq', 'transcriptomics'], revisions: 3 },
    { kind: 'run-ok', name: 'Read quality check of batch 1', description: 'FastQC over the raw reads of the first greenhouse batch.', keywords: ['quality control'] },
    { kind: 'run-failed', name: 'Alignment of batch 2', description: 'STAR alignment of the second batch against the wheat reference genome.', keywords: ['alignment'] },
    { kind: 'workflow', name: 'RNA-seq quantification workflow', description: 'A Nextflow workflow that trims reads, aligns them and counts reads per gene.', keywords: ['workflow', 'Nextflow', 'RNA-seq'] },
    { kind: 'imported', name: 'Field plot sensor export', description: 'Soil moisture and canopy temperature readings exported from the field station logger, imported with its own terms.', keywords: ['sensors', 'field plots'] },
    { kind: 'invalid', name: 'Greenhouse batch 3 notes', description: 'Working notes of the third greenhouse batch; it does not meet the Plant field study profile yet.', keywords: [] },
  ],
  'Soil microbiome': [
    { kind: 'long', name: '16S amplicon survey of agricultural soils across the long-term fertilization trial plots of the experimental station', description: 'Amplicon sequencing of the V4 region from 48 soil cores; the record carries long identifiers and links from the source repositories.', keywords: ['16S', 'amplicon', 'soil', 'microbiome'], revisions: 2 },
    { kind: 'plain', name: 'Soil carbon reference set', description: 'Measured organic carbon and nitrogen of reference soils, shared with partner groups.', keywords: ['soil carbon', 'reference data'], public: true },
    { kind: 'run-ok', name: 'Taxonomy assignment of the survey', description: 'DADA2 and SILVA based taxonomy assignment of the amplicon survey.', keywords: ['taxonomy'] },
  ],
  'Imaging core': [
    { kind: 'images', name: 'Root imaging time series', description: 'Weekly rhizotron images of maize roots over twelve weeks, with the plots made from them.', keywords: ['imaging', 'roots', 'maize', 'time series'], revisions: 2 },
  ],
  'Climate models': [
    { kind: 'places', name: 'Regional climate projections 2030', description: 'Downscaled temperature and precipitation projections for central Hesse under two emission scenarios.', keywords: ['climate', 'projections', 'downscaling'], public: true },
  ],
}

const BULK: Template = { kind: 'plain', name: 'Survey data', description: 'Example measurements of the group, made up by the simulated node.', keywords: ['example'] }

/** Every example document of the realm, in id order per group. */
export function exampleDocuments(state: SimState): SimDocument[] {
  const documents: SimDocument[] = []
  for (const group of state.world.groups) {
    const templates = CORE[group.name] ?? [{ ...BULK, name: `${group.name} survey data` }]
    const profileId = templates[0]?.kind === 'profile' ? documentId(state.world, group, 0) : null
    templates.forEach((template, index) => documents.push(build(state, group, template, index, profileId)))
  }
  return documents
}

function documentId(world: World, group: Group, index: number): string {
  return makeUlid(createdAt(world, group, index), world.seed, 'document', group.id, index)
}


function build(state: SimState, group: Group, template: Template, index: number, profileId: string | null): SimDocument {
  const { world } = state
  const id = documentId(world, group, index)
  const graphIri = `${GRAPH_PREFIX}${id}`
  const context = new Builder(state, group, id, graphIri, template)
  const crate = context.crate(profileId)
  const path = template.kind === 'profile' ? `profiles/${slug(template.name)}` : `datasets/${slug(template.name).slice(0, 48)}`
  const startMs = createdAt(world, group, index)
  const steps = stepsOf(crate, template.revisions ?? 1)
  const author = group.admins[0] ?? group.members[0] ?? ''
  const line: Revision[] = []
  steps.forEach((step, turn) => {
    const atMs = startMs + turn * 4 * DAY_MS
    const parents = line[0] ? [line[0].commit] : []
    line.unshift({
      event: makeUlid(atMs, world.seed, 'event', id, turn),
      commit: commitId(id, 'main', parents[0] ?? '', atMs, turn),
      parents,
      crate: step.crate,
      atMs,
      by: turn === 0 ? author : group.members[turn % group.members.length] ?? author,
      message: step.message,
    })
  })
  const tags = new Map<string, string>()
  if (line.length > 1) tags.set('v1.0', line[line.length - 1]!.commit)
  return {
    id,
    groupId: group.id,
    path,
    public: template.public ?? false,
    createdAtMs: startMs,
    branches: new Map([['main', line]]),
    tags,
    location: { bucket: `datasets-${group.id.toLowerCase()}`, prefix: `${id}/`, default: true },
  }
}

// Earlier revisions lack the keywords and then the contributors, as if added over time.
function stepsOf(crate: Crate, count: number): Array<{ crate: Crate; message: string }> {
  const root = crate['@graph'][1]!
  const name = String(root.name)
  const without = (...keys: string[]): Crate => {
    const copy = structuredClone(crate)
    for (const key of keys) delete copy['@graph'][1]![key]
    return copy
  }
  if (count >= 3) {
    return [
      { crate: without('keywords', 'contributor'), message: `Create ${name}` },
      { crate: without('contributor'), message: `Update ${name}: change details` },
      { crate, message: `Update ${name}: add ${contributorName(crate)}` },
    ]
  }
  if (count === 2) return [{ crate: without('keywords'), message: `Create ${name}` }, { crate, message: `Update ${name}: change details` }]
  return [{ crate, message: `Create ${name}` }]
}

function contributorName(crate: Crate): string {
  const id = (crate['@graph'][1]!.contributor as Entity[] | undefined)?.[0]?.['@id']
  return String(crate['@graph'].find((entity) => entity['@id'] === id)?.name ?? 'a contributor')
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}
