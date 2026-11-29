// The EDAM format terms the node serves for port authoring (routes/execution/workflow/edam.rs), a part
// of the node's embedded list: id, label and parents. EDAM is CC BY-SA 4.0 (edamontology.org).
import { hierarchyFrom } from '../../src/lib/workflows/portCompat'
import { signedIn, type Handler } from '../context'
import { json, refuse } from '../router'

const TERMS: ReadonlyArray<readonly [string, string, readonly string[]]> = [
  ['format_1915', 'Format', []],
  ['format_1919', 'Sequence record format', ['format_2350']],
  ['format_1920', 'Sequence feature annotation format', ['format_2350']],
  ['format_1921', 'Alignment format', ['format_2350']],
  ['format_1929', 'FASTA', ['format_2200', 'format_2554']],
  ['format_1930', 'FASTQ', ['format_2182']],
  ['format_1931', 'FASTQ-illumina', ['format_2182']],
  ['format_1932', 'FASTQ-sanger', ['format_2182']],
  ['format_1933', 'FASTQ-solexa', ['format_2182']],
  ['format_1975', 'GFF3', ['format_2305']],
  ['format_2035', 'Chemical formula format', ['format_2350']],
  ['format_2057', 'Sequence trace format', ['format_1919']],
  ['format_2182', 'FASTQ-like format (text)', ['format_2330', 'format_2545']],
  ['format_2195', 'Ontology format', ['format_2350']],
  ['format_2200', 'FASTA-like (text)', ['format_2330', 'format_2546']],
  ['format_2206', 'Sequence feature table format (text)', ['format_2548']],
  ['format_2305', 'GFF', ['format_2206', 'format_2330']],
  ['format_2306', 'GTF', ['format_2305']],
  ['format_2330', 'Textual format', ['format_1915']],
  ['format_2331', 'HTML', ['format_1915']],
  ['format_2333', 'Binary format', ['format_1915']],
  ['format_2350', 'Format (by type of data)', ['format_1915']],
  ['format_2545', 'FASTQ-like format', ['format_2057']],
  ['format_2546', 'FASTA-like', ['format_1919']],
  ['format_2554', 'Alignment format (text)', ['format_1921']],
  ['format_2572', 'BAM', ['format_2057', 'format_2333', 'format_2920']],
  ['format_2573', 'SAM', ['format_2057', 'format_2330', 'format_2920']],
  ['format_2919', 'Sequence annotation track format', ['format_1920']],
  ['format_2920', 'Alignment format (pair only)', ['format_1921']],
  ['format_2921', 'Sequence variation annotation format', ['format_2350']],
  ['format_3003', 'BED', ['format_2330', 'format_2919']],
  ['format_3016', 'VCF', ['format_2330', 'format_2921']],
  ['format_3462', 'CRAM', ['format_2333', 'format_2920']],
  ['format_3464', 'JSON', ['format_1915', 'format_3750']],
  ['format_3475', 'TSV', ['format_3751']],
  ['format_3547', 'Image format', ['format_2350']],
  ['format_3748', 'Linked data format', ['format_2350']],
  ['format_3750', 'YAML', ['format_1915']],
  ['format_3751', 'DSV', ['format_2330']],
  ['format_3752', 'CSV', ['format_3751']],
  ['format_3987', 'ZIP format', ['format_2333']],
]

/** The terms the node's check knows: the same list it serves (coordinator lib.rs edam_parity). */
export const EDAM = hierarchyFrom(TERMS)

/** One page of terms sorted by id; the words of `q` match the id, URI or label in any case. */
export const edamFormats: Handler = (context) => {
  signedIn(context)
  const query = context.url.searchParams
  const limit = Number(query.get('limit') ?? 50)
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) refuse(400, 'limit must be between 1 and 500')
  const words = (query.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const cursor = query.get('cursor')
  const found = TERMS
    .map(([id, label, parents]) => ({ id, uri: `http://edamontology.org/${id}`, label, parents: [...parents] }))
    .filter((term) => words.every((word) => [term.id, term.uri, term.label].some((value) => value.toLowerCase().includes(word))))
    .sort((left, right) => left.id.localeCompare(right.id))
  const after = cursor ? found.filter((term) => term.id > cursor) : found
  const items = after.slice(0, limit)
  return json({ items, next_cursor: after.length > limit ? items.at(-1)!.id : null, total: found.length })
}
