// Builds one example dataset crate: people, files from the object store, runs and Profiles.
import { createRandom, hashParts, makeUlid } from '../random'
import type { SimState } from '../state'
import type { ObjectVersion } from '../storage'
import { writersOf, type Bucket, type Group, type Person, type World } from '../world'
import { CRATE_CONTEXT, CRATE_SPEC, DESCRIPTOR_ID, type Crate, type Entity } from './crate'
import { PROFILE_PREFIX } from './model'
import { PROFILE_TEXTS } from './profile'

const DAY_MS = 86_400_000
const PROCESS_RUN = 'https://w3id.org/ro/wfrun/process/0.5'
const WORKFLOW_CRATE = 'https://w3id.org/workflowhub/workflow-ro-crate/1.0'
const CC_BY = 'https://creativecommons.org/licenses/by/4.0/'
const CC_ZERO = 'https://creativecommons.org/publicdomain/zero/1.0/'
const UNIVERSITY = '#org-example-university'
const LICENSES: Record<string, string> = { [CC_BY]: 'Creative Commons Attribution 4.0 International', [CC_ZERO]: 'CC0 1.0 Universal' }

export type Kind = 'plain' | 'files' | 'run-ok' | 'run-failed' | 'workflow' | 'imported' | 'invalid' | 'profile' | 'long' | 'images' | 'places'

export interface Template {
  kind: Kind
  name: string
  description: string
  keywords: string[]
  public?: boolean
  revisions?: number
}

export function createdAt(world: World, group: Group, index: number): number {
  return world.epochMs - (60 - index * 6) * DAY_MS + (hashParts(world.seed, group.id, index) % 36_000) * 1000
}

export class Builder {
  private readonly extra: Entity[] = []
  private readonly random

  constructor(
    private readonly state: SimState,
    private readonly group: Group,
    private readonly id: string,
    private readonly graphIri: string,
    private readonly template: Template,
  ) {
    this.random = createRandom(state.seed, 'dataset', id)
  }

  crate(profileId: string | null): Crate {
    const { template } = this
    const run = template.kind === 'run-ok' || template.kind === 'run-failed'
    // Run records and Profiles name no people, and the invalid example lacks its author on purpose.
    const credited = !run && template.kind !== 'profile'
    const people = writersOf(this.group).map((member) => this.state.world.people.find((entry) => entry.id === member)!).filter(Boolean)
    const author = people.find((entry) => this.group.admins.includes(entry.id)) ?? people[0]
    const contributors = credited ? people.filter((entry) => entry !== author).slice(0, 2) : []
    const license = template.public ? CC_ZERO : CC_BY
    const root: Entity = {
      '@id': this.graphIri,
      '@type': 'Dataset',
      name: template.name,
      description: template.description,
      datePublished: new Date(createdAt(this.state.world, this.group, 0)).toISOString().slice(0, 10),
      license: { '@id': license },
      ...(template.keywords.length && !run ? { keywords: template.keywords } : {}),
      ...(author && credited && template.kind !== 'invalid' ? { author: [{ '@id': this.person(author) }] } : {}),
      ...(contributors.length ? { contributor: contributors.map((entry) => ({ '@id': this.person(entry) })) } : {}),
      ...(run ? {} : { publisher: { '@id': UNIVERSITY } }),
    }
    const parts = this.parts(root, profileId)
    if (parts.length) root.hasPart = parts.map((part) => ({ '@id': part }))
    const university: Entity = { '@id': UNIVERSITY, '@type': 'Organization', name: 'Example University', url: 'https://www.example.org' }
    const contextual: Entity[] = [...(run ? [] : [university]), { '@id': license, '@type': 'CreativeWork', name: LICENSES[license] }]
    const graph = [descriptor(this.graphIri), root, ...this.extra, ...contextual]
    return { '@context': this.context(), '@graph': dedupe(graph) }
  }

  private context(): unknown {
    if (this.template.kind === 'imported') return [CRATE_CONTEXT, { agri: 'https://example.org/agrisensor/terms#', plotCode: 'agri:plotCode', loggerModel: 'agri:loggerModel' }]
    if (this.template.kind === 'run-ok' || this.template.kind === 'run-failed') return [CRATE_CONTEXT, 'https://w3id.org/ro/terms/workflow-run/context']
    return CRATE_CONTEXT
  }

  private person(person: Person): string {
    const orcid = `https://orcid.org/0000-000${hashParts('orcid', person.id) % 10}-${String(hashParts('orcid', person.id, 1) % 10000).padStart(4, '0')}-${String(hashParts('orcid', person.id, 2) % 10000).padStart(4, '0')}-${String(hashParts('orcid', person.id, 3) % 1000).padStart(3, '0')}X`
    this.extra.push({ '@id': orcid, '@type': 'Person', name: person.name, email: person.email, affiliation: { '@id': UNIVERSITY }, identifier: person.id })
    return orcid
  }

  private buckets(): Bucket[] {
    return this.state.world.buckets.filter((bucket) => bucket.groupId === this.group.id)
  }

  private parts(root: Entity, profileId: string | null): string[] {
    const { kind } = this.template
    const buckets = this.buckets()
    const conforms = profileId && kind !== 'profile' && kind !== 'run-ok' && kind !== 'run-failed' && kind !== 'workflow' && kind !== 'imported'
    if (conforms) root.conformsTo = { '@id': `${PROFILE_PREFIX}${profileId}` }
    if (kind === 'profile') return this.profileParts(root)
    if (kind === 'files') return [...this.tree(buckets[0], ''), ...this.tree(buckets[1], 'processed/')]
    if (kind === 'images') return this.tree(buckets[0], 'figures/').concat(this.tree(buckets[0], 'metadata/'))
    if (kind === 'run-ok' || kind === 'run-failed') return this.run(root, kind === 'run-ok')
    if (kind === 'workflow') return this.workflow(root)
    if (kind === 'imported') return this.imported(root)
    if (kind === 'long') return this.long(root)
    if (kind === 'places') return this.places(root)
    return this.tree(buckets[0], 'metadata/')
  }

  private files(bucket: Bucket | undefined, prefix: string): ObjectVersion[] {
    if (!bucket) return []
    return this.state.store.list(bucket, prefix, '', '', 10_000).objects
  }

  /** The bucket's files under `prefix` as folder entities with their files, top folders first. */
  private tree(bucket: Bucket | undefined, prefix: string): string[] {
    if (!bucket) return []
    const top: string[] = []
    const folders = new Map<string, Entity>()
    const folderOf = (path: string): Entity => {
      const known = folders.get(path)
      if (known) return known
      const id = `s3://${bucket.name}/${path}`
      const folder: Entity = { '@id': id, '@type': 'Dataset', name: path.split('/').filter(Boolean).pop() ?? bucket.name, hasPart: [] }
      folders.set(path, folder)
      this.extra.push(folder)
      const parent = path.slice(0, path.slice(0, -1).lastIndexOf('/') + 1)
      if (parent.length >= prefix.length && parent !== path && parent) (folderOf(parent).hasPart as Entity[]).push({ '@id': id })
      else top.push(id)
      return folder
    }
    for (const version of this.files(bucket, prefix)) {
      const id = `s3://${bucket.name}/${version.key}`
      this.extra.push(this.file(bucket, version))
      const cut = version.key.lastIndexOf('/')
      if (cut < 0) top.push(id)
      else (folderOf(version.key.slice(0, cut + 1)).hasPart as Entity[]).push({ '@id': id })
    }
    return top
  }

  private file(bucket: Bucket, version: ObjectVersion): Entity {
    const location = `s3://${bucket.name}/${version.key}`
    return {
      '@id': location,
      '@type': 'File',
      name: version.key.split('/').pop(),
      contentSize: String(version.size),
      encodingFormat: version.contentType,
      contentUrl: location,
      dateModified: new Date(version.lastModifiedMs).toISOString(),
    }
  }

  // A run names the exact version it read or wrote as a second contentUrl, as the node's run crate does.
  private exact(bucket: Bucket, version: ObjectVersion): Entity {
    const node = this.state.world.nodes.find((entry) => entry.slug === bucket.nodeSlug)!
    const file = this.file(bucket, version)
    file.contentUrl = [file.contentUrl, `https://w3id.org/aruna/data/arn:aruna:${this.state.world.realmId}:${node.id}:s3/${bucket.name}/${version.key}@${version.versionId}`]
    return file
  }

  private run(root: Entity, succeeded: boolean): string[] {
    const [raw, results] = [this.buckets()[0], this.buckets()[2] ?? this.buckets()[0]]
    const jobId = makeUlid(createdAt(this.state.world, this.group, 1), this.state.seed, 'job', this.id)
    const actionId = `#run-${jobId}`
    const agent = this.state.world.people.find((entry) => entry.id === writersOf(this.group).at(-1))
    const inputs = this.files(raw, 'raw/').slice(0, 4).concat(this.files(raw, 'metadata/samples.csv'))
    const outputs = succeeded ? this.files(results, 'processed/').slice(0, 3) : []
    for (const version of inputs) this.extra.push(this.exact(raw!, version))
    for (const version of outputs) this.extra.push(this.exact(results!, version))
    const started = createdAt(this.state.world, this.group, 1) + 3_600_000
    const tool = succeeded ? { name: 'fastqc', image: 'quay.io/biocontainers/fastqc', tag: '0.12.1--hdfd78af_0' } : { name: 'star', image: 'quay.io/biocontainers/star', tag: '2.7.11b--h43eeafb_1' }
    const action: Entity = {
      '@id': actionId,
      '@type': 'CreateAction',
      name: this.template.name,
      agent: { '@id': `#agent-${agent?.id}` },
      instrument: { '@id': `#software-${jobId}` },
      containerImage: { '@id': `#container-${jobId}` },
      object: inputs.map((version) => ({ '@id': `s3://${raw!.name}/${version.key}` })),
      result: outputs.map((version) => ({ '@id': `s3://${results!.name}/${version.key}` })),
      actionStatus: { '@id': succeeded ? 'http://schema.org/CompletedActionStatus' : 'http://schema.org/FailedActionStatus' },
      description: succeeded ? 'fastqc --outdir /out /in/raw' : 'STAR --runThreadN 8 --genomeDir /ref --readFilesIn /in/raw',
      startTime: new Date(started).toISOString(),
      endTime: new Date(started + (succeeded ? 1_260_000 : 420_000)).toISOString(),
      location: { '@id': '#execution-site' },
      ...(succeeded ? {} : { error: 'exit code 137' }),
    }
    const node = this.state.world.nodes.find((entry) => entry.compute)
    this.extra.push(
      action,
      { '@id': `#agent-${agent?.id}`, '@type': 'Person', identifier: agent?.id, name: agent?.name },
      { '@id': `#software-${jobId}`, '@type': 'SoftwareApplication', name: tool.name, identifier: `${tool.image}:${tool.tag}`, softwareVersion: tool.tag.split('--')[0] },
      { '@id': `#container-${jobId}`, '@type': 'https://w3id.org/ro/terms/workflow-run#ContainerImage', additionalType: { '@id': 'https://w3id.org/ro/terms/workflow-run#DockerImage' }, identifier: `${tool.image}:${tool.tag}`, registry: 'quay.io', name: tool.image.replace('quay.io/', ''), tag: tool.tag },
      { '@id': PROCESS_RUN, '@type': ['CreativeWork', 'http://www.w3.org/ns/dx/prof/Profile'], name: 'Process Run Crate', version: '0.5' },
      { '@id': '#execution-site', '@type': 'Place', identifier: node?.id, additionalType: 'docker', name: node?.place },
    )
    root.conformsTo = { '@id': PROCESS_RUN }
    root.mentions = { '@id': actionId }
    root.datePublished = new Date(started).toISOString()
    return [...inputs.map((version) => `s3://${raw!.name}/${version.key}`), ...outputs.map((version) => `s3://${results!.name}/${version.key}`)]
  }

  // The workflow's own files are written to the group's first bucket, so the crate names real objects.
  private workflow(root: Entity): string[] {
    const bucket = this.buckets()[0]!
    const writer = this.group.admins[0] ?? ''
    const files = [
      ['workflows/rnaseq-quant/main.nf', 'nextflow.enable.dsl = 2\n\nworkflow {\n  reads = Channel.fromFilePairs(params.reads)\n  TRIM(reads) | ALIGN | COUNT\n}\n'],
      ['workflows/rnaseq-quant/nextflow.config', "params.reads = 'raw/*_R{1,2}.fastq'\nprocess.container = 'quay.io/biocontainers/star:2.7.11b--h43eeafb_1'\n"],
      ['workflows/rnaseq-quant/README.md', '# RNA-seq quantification\n\nTrims, aligns and counts reads per gene. Example data made up by the simulated node.\n'],
    ] as const
    const ids = files.map(([key, text]) => {
      const version = this.state.store.head(bucket, key) ?? this.state.store.put(bucket, key, new TextEncoder().encode(text), key.endsWith('.md') ? 'text/markdown' : 'text/plain', writer)
      const entity = this.file(bucket, version)
      if (key.endsWith('main.nf')) {
        entity['@type'] = ['File', 'SoftwareSourceCode', 'ComputationalWorkflow']
        entity.programmingLanguage = { '@id': '#nextflow' }
        entity.input = [{ '@id': '#param-reads' }]
      }
      this.extra.push(entity)
      return entity['@id'] as string
    })
    this.extra.push(
      { '@id': '#nextflow', '@type': 'ComputerLanguage', name: 'Nextflow', identifier: { '@id': 'https://www.nextflow.io/' }, url: { '@id': 'https://www.nextflow.io/' } },
      { '@id': '#param-reads', '@type': 'FormalParameter', name: 'reads', description: 'Paired FASTQ files', additionalType: 'File' },
      { '@id': WORKFLOW_CRATE, '@type': 'CreativeWork', name: 'Workflow RO-Crate', version: '1.0' },
    )
    root.conformsTo = { '@id': WORKFLOW_CRATE }
    root.mainEntity = { '@id': ids[0] }
    return ids
  }

  private imported(root: Entity): string[] {
    const parts = this.tree(this.buckets()[1], 'metadata/')
    root.plotCode = 'P-17-north'
    root.loggerModel = 'AgriSense CR1000X'
    root['https://example.org/agrisensor/terms#calibratedOn'] = '2026-03-14'
    root.variableMeasured = [{ '@id': '#soil-moisture' }, { '@id': '#canopy-temperature' }]
    this.extra.push(
      { '@id': '#soil-moisture', '@type': 'PropertyValue', name: 'Soil moisture', unitText: 'm3/m3', 'https://example.org/agrisensor/terms#depthCm': 30 },
      { '@id': '#canopy-temperature', '@type': 'PropertyValue', name: 'Canopy temperature', unitText: 'Cel' },
      { '@id': '#logger-1', '@type': 'https://example.org/agrisensor/terms#Logger', name: 'Station logger 1', 'https://example.org/agrisensor/terms#firmware': '4.2.1' },
    )
    root.instrument = { '@id': '#logger-1' }
    return parts
  }

  private long(root: Entity): string[] {
    const tail = this.random.text('abcdefghijklmnopqrstuvwxyz0123456789', 96)
    root.identifier = `https://doi.org/10.5281/zenodo.${1_000_000 + (hashParts(this.id) % 8_999_999)}`
    root.sameAs = { '@id': `https://www.ebi.ac.uk/ena/browser/view/PRJEB${40_000 + (hashParts(this.id, 'ena') % 9000)}?show=reads&fields=run_accession,sample_accession,experiment_accession,fastq_ftp,submitted_ftp,sra_ftp&query=${tail}` }
    root.url = `https://data.example.org/repositories/soil-microbiome/long-term-fertilization-trial/amplicon-surveys/v4-region/${tail}/index.html`
    root.citation = { '@id': `https://doi.org/10.1016/j.soilbio.2026.${String(hashParts(this.id, 'cite') % 1_000_000).padStart(6, '0')}` }
    const sample = `#sample-${tail.slice(0, 64)}`
    this.extra.push({ '@id': sample, '@type': 'BioSample', name: `Soil core ${tail.slice(0, 40)}`, identifier: `SAMEA${String(hashParts(this.id, 'sample')).padStart(10, '0')}${tail.slice(0, 24)}` })
    root.about = { '@id': sample }
    return this.tree(this.buckets()[0], 'raw/')
  }

  private places(root: Entity): string[] {
    root.temporalCoverage = '2026-01-01/2030-12-31'
    root.spatialCoverage = { '@id': '#central-hesse' }
    this.extra.push(
      { '@id': '#central-hesse', '@type': 'Place', name: 'Central Hesse', geo: { '@id': '#central-hesse-box' } },
      { '@id': '#central-hesse-box', '@type': 'GeoShape', box: '50.3 8.4 50.9 9.1' },
    )
    return this.tree(this.buckets()[0], 'metadata/').concat(this.tree(this.buckets()[1], 'processed/'))
  }

  private profileParts(root: Entity): string[] {
    root['@type'] = ['Dataset', 'http://www.w3.org/ns/dx/prof/Profile']
    root.isProfileOf = { '@id': CRATE_SPEC }
    root.version = '1.0.0'
    const artifacts = [
      ['profile.html', 'File', 'Profile Description', 'text/html', PROFILE_TEXTS.html, 'specification'],
      ['schema.json', 'File', 'JSON Schema', 'application/schema+json', PROFILE_TEXTS.schema, 'schema'],
      ['mode.json', 'File', 'Editor Mode File', 'application/json', PROFILE_TEXTS.mode, 'guidance'],
      ['shapes.ttl', 'File', 'SHACL Shapes', 'text/turtle', PROFILE_TEXTS.shapes, 'constraints'],
    ] as const
    root['http://www.w3.org/ns/dx/prof/hasResource'] = artifacts.map(([, , , , , role]) => ({ '@id': `#${role}-resource` }))
    for (const [id, type, label, format, text, role] of artifacts) {
      this.extra.push({ '@id': id, '@type': type, name: `${this.template.name} ${label}`, encodingFormat: format, text })
      this.extra.push({ '@id': `#${role}-resource`, '@type': 'http://www.w3.org/ns/dx/prof/ResourceDescriptor', 'http://www.w3.org/ns/dx/prof/hasRole': { '@id': `http://www.w3.org/ns/dx/prof/role/${role}` }, 'http://www.w3.org/ns/dx/prof/hasArtifact': { '@id': id } })
    }
    return artifacts.map(([id]) => id)
  }
}

function descriptor(graphIri: string): Entity {
  return { '@id': DESCRIPTOR_ID, '@type': 'CreativeWork', conformsTo: { '@id': CRATE_SPEC }, about: { '@id': graphIri } }
}

function dedupe(graph: Entity[]): Entity[] {
  const seen = new Set<string>()
  return graph.filter((entity) => {
    const id = String(entity['@id'])
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}
