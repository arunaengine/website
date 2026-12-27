import { glossaryTopic } from './glossary'

export const docsVersion = 'v1'

export type DocsTopicKind = 'Concept' | 'Guide'

/** Figures drawn inline by a component, so they take the page theme. */
export type DocsFigure = 'where-data-lives'

/** A screenshot file under /docs/v1, or a named inline figure. */
export type DocsImage = { alt: string; caption?: string; /** Stands before the text of its section. */ lead?: boolean } & (
  | { src: string; figure?: never }
  | { figure: DocsFigure; src?: never }
)

/** A small reference table; cells take the same inline links and `code` spans as copy. */
export interface DocsTable {
  columns: string[]
  rows: string[][]
}

export interface DocsSection {
  title: string
  /** Lucide icon name rendered beside the heading; DocsView maps it. */
  icon?: string
  paragraphs?: string[]
  bullets?: string[]
  steps?: string[]
  /** Words and what each means, in two columns; they stack on a phone. */
  terms?: { term: string; text: string }[]
  table?: DocsTable
  image?: DocsImage
}

/** One stop of a guided tour: a real portal route and a real `data-tour` anchor. */
export interface DocsTourStep {
  route: string
  anchor: string
  title: string
  body: string
  /** False for a control Aruna Desktop never shows; its tour leaves the step out. */
  desktop?: false
}

export interface DocsTopic {
  slug: string
  kind: DocsTopicKind
  title: string
  summary: string
  sections: DocsSection[]
  tour?: DocsTourStep[]
  /** Hands "Show me in the portal" to the interactive tutorial of that name. */
  tutorial?: 'compute' | 'profile'
}

/** Stable anchor id for a section heading; concept: links may target it. */
export function sectionId(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// Copy in paragraphs, bullets, and steps may carry [label](target) links;
// src/docs/inline.ts defines the concept:, page:, api:, and https:// targets.
// Guides come first: they are the way in. Concepts below them form the wiki.
export const docsTopics: DocsTopic[] = [
  {
    slug: 'portal-tour',
    kind: 'Guide',
    title: 'Portal basics',
    summary: 'The dashboard, the top bar, the sidebar, and search: where everything lives.',
    tour: [
      {
        route: '/app',
        anchor: 'top-search',
        title: 'Search',
        body: 'The search field reaches datasets, files, groups, and users in one place.',
      },
      {
        route: '/app',
        anchor: 'top-create-dataset',
        title: 'Add',
        body: 'Add uploads files and creates buckets, runs, datasets and groups.',
        desktop: false,
      },
      {
        route: '/app',
        anchor: 'context-switcher',
        title: 'Active context',
        body: 'The context switcher shows the active realm and group, and everything you create belongs to that context.',
      },
      {
        route: '/app',
        anchor: 'nav-groups',
        title: 'The sidebar',
        body: 'Groups, Status, Settings, and Docs manage membership, health, and your account.',
      },
      {
        route: '/app',
        anchor: 'top-account',
        title: 'Your account',
        body: 'The account menu leads to Account, Access, and Sign out.',
      },
    ],
    sections: [
      {
        title: 'Start at the dashboard',
        icon: 'LayoutDashboard',
        paragraphs: [
          'Sign-in lands on the [dashboard](page:dashboard). The Overview shows four cards: Storage, Files, Tool runs and [Realm](concept:realm-nodes-groups#nodes-and-the-realm).',
          'The switch beside Overview picks the figures. My groups adds up the [groups](concept:realm-nodes-groups#groups-own-your-work) you belong to and lists each group below. Whole realm counts every [node](concept:glossary#node) and shows the realm map and node table below. The choice follows your account to every browser.',
          'Figures for the node you are connected to live on the [Status](page:status) page.',
        ],
        image: {
          src: '/docs/v1/dashboard.jpg',
          alt: 'Portal dashboard with the Overview cards, your groups, recent runs and recent datasets',
          caption: 'The dashboard: the Overview cards, then your groups or the realm.',
        },
      },
      {
        title: 'The top bar',
        icon: 'Search',
        bullets: [
          'Context switcher: the active [realm](concept:realm-nodes-groups#nodes-and-the-realm) and [group](concept:realm-nodes-groups#groups-own-your-work) everything you create belongs to.',
          'Search: [datasets](concept:datasets), [files](concept:glossary#file), groups, and users in one field; Ctrl+K or Cmd+K focuses it anywhere.',
          'Add: upload files, or create a bucket, run, [dataset](page:dataset-new) or group.',
          'Notifications, theme toggle, and the account menu with Account, Access and Sign out.',
        ],
        image: {
          src: '/docs/v1/quick-search.jpg',
          alt: 'Quick search open in the top bar with dataset and object results for the query genome',
          caption: 'Quick search groups results by kind and links to the full search page.',
        },
      },
      {
        title: 'The sidebar',
        icon: 'PanelLeft',
        bullets: [
          'Dashboard, [Data](page:buckets), [Datasets](page:datasets), [Profiles](page:profiles), and [Workbench](page:compute): the everyday views. The Workbench has the tabs Desk, Catalog and Monitor.',
          '[Groups](page:groups), [Status](page:status), [Settings](page:settings), and Docs: membership, health, and your account.',
          'Admin and Users appear only for realm administrators. Background jobs such as imports are listed under Admin > System jobs.',
          'Narrow windows collapse the sidebar to an icon rail automatically; the bottom button sets your wide-screen preference.',
        ],
      },
      {
        title: 'On a phone',
        icon: 'Smartphone',
        paragraphs: [
          'Below tablet width a bottom bar carries the primary destinations plus a More sheet, and search opens as a full-width panel.',
        ],
      },
    ],
  },
  {
    slug: 'first-group',
    kind: 'Guide',
    title: 'Create your group',
    summary: 'Groups own datasets, data, and runs; create one before you upload anything.',
    tour: [
      {
        route: '/app',
        anchor: 'nav-groups',
        title: 'Open Groups',
        body: 'Every dataset, bucket, and compute run belongs to a group, so this is the first step after sign-in.',
      },
      {
        route: '/app/groups',
        anchor: 'groups-create',
        title: 'Create a group',
        body: 'Name the group after the team or project that will own the data; you become its admin.',
      },
      {
        route: '/app/groups',
        anchor: 'groups-yours',
        title: 'Inside a group',
        body: 'Choose a group to open it. A group page has the tabs Overview, Members, Data sources, Storage and Approvals; More holds its settings, such as Roles and Plugins.',
      },
    ],
    sections: [
      {
        title: 'Groups own your work',
        icon: 'Users',
        paragraphs: [
          'Every [dataset](concept:datasets), [bucket](concept:data-and-deletion#buckets-hold-the-bytes), and [run](concept:glossary#run) belongs to a [group](concept:realm-nodes-groups#groups-own-your-work), and your [role](concept:glossary#role) in the group decides what you may do with everything it owns. Without a group you can look around but store nothing.',
        ],
      },
      {
        title: 'Create a group',
        icon: 'CirclePlus',
        steps: [
          'Open [Groups](page:groups) and choose New group.',
          'Name it after the team or project that will own the data.',
          'Create it. You become the admin and can invite [members](concept:glossary#membership) and manage [roles](concept:glossary#role).',
        ],
        image: {
          src: '/docs/v1/group-create.jpg',
          alt: 'Create group dialog with the group name field',
          caption: 'One name is all a group needs to start.',
        },
      },
      {
        title: 'Inside a group',
        icon: 'Settings',
        paragraphs: [
          'The tabs are Overview, Members, Data sources, [Storage](concept:storage-access#external-storage-backend) and Approvals. More holds [Roles](concept:glossary#role), Request policies, Plugins, Features, Secrets and Audit trail. You see the tabs that your role opens. The context switcher now carries the group, and new [buckets](concept:data-and-deletion#buckets-hold-the-bytes), [datasets](concept:datasets), and runs are created in its name.',
        ],
        image: {
          src: '/docs/v1/group-detail.jpg',
          alt: 'Group detail page with the Overview, Members, Roles, Data sources, Policies and Storage tabs',
          caption: 'The group page: your role under the name, management tabs below.',
        },
      },
    ],
  },
  {
    slug: 'upload-data',
    kind: 'Guide',
    title: 'Upload and browse data',
    summary: 'Create a bucket, upload from the browser, recover failed transfers.',
    tour: [
      {
        route: '/app',
        anchor: 'nav-data',
        title: 'Open Data',
        body: 'The Data view browses buckets through the node’s S3 interface, signed in your browser.',
      },
      {
        route: '/app/buckets',
        anchor: 'bucket-create',
        title: 'Create a bucket',
        body: 'New bucket opens a dialog for the name, the kind and the node. A name needs 3 to 63 characters: lowercase letters, digits, dots and dashes, starting and ending with a letter or digit.',
      },
      {
        route: '/app/buckets',
        anchor: 'bucket-list',
        title: 'Open a bucket',
        body: 'Choose a bucket to open it, then drag files onto its list or use Upload: Upload files, or Add from… for other sources. Settings in its header shows the storage, placement policies and syncs of the bucket.',
      },
    ],
    sections: [
      {
        title: 'Sessions, not stored keys',
        icon: 'KeyRound',
        paragraphs: [
          'The browser signs S3 requests with a short-lived [session](concept:storage-access#portal-s3-session) for the selected [group](concept:realm-nodes-groups#groups-own-your-work); nothing long-lived is stored. The [sessions and keys](concept:storage-access) concept has the full picture.',
        ],
      },
      {
        title: 'Create a bucket and upload',
        icon: 'Upload',
        steps: [
          'Pick the group in the context switcher, then open [Data](page:buckets). The bucket list shows the buckets of that group.',
          'Choose New bucket, enter a [bucket](concept:data-and-deletion#buckets-hold-the-bytes) name, and pick whether the files are stored in the realm or referenced from a source. A name needs 3 to 63 characters: lowercase letters, digits, dots and dashes, starting and ending with a letter or digit.',
          'Open the bucket, then drag files onto the list or use Upload. Upload files picks files from your computer; Add from… adds data from other sources.',
          'Watch the Transfers panel until every file reports done.',
        ],
        image: {
          src: '/docs/v1/data-browser.jpg',
          alt: 'Data view with the laptop bucket open on its my-genome folder',
          caption: 'A bucket with its files. Share, Watch and Settings stand in the page header.',
        },
      },
      {
        title: 'Bucket names',
        icon: 'ListChecks',
        paragraphs: [
          'The node checks a name before anything is created, and the portal repeats the same check while you type. A refused name is answered with the rule it breaks.',
          'Folder names and file paths have rules of their own: no slash in a folder name, no empty or dot-only segment in a path, and at most 1024 bytes.',
        ],
        bullets: [
          'Bucket names must contain at least 3 characters.',
          'Bucket names must contain at most 63 characters.',
          'Bucket names may only contain lowercase letters, digits, dots and dashes.',
          'Bucket names must start and end with a letter or a digit.',
          'Bucket names must not contain two dots in a row.',
          'Bucket names must not look like an IP address.',
          'Bucket names must not start with xn--.',
        ],
      },
      {
        title: 'When an upload fails',
        icon: 'RefreshCw',
        paragraphs: [
          'A failed transfer stays in the Transfers panel with its error and a Retry link. [Retrying](concept:states-and-retry#retry-without-inventing-an-outcome) is always safe.',
        ],
      },
      {
        title: 'Share with a link',
        icon: 'Share2',
        paragraphs: [
          'A share link opens a file, folder, bucket or dataset for people without an account. A link never replaces or deletes a stored file.',
        ],
        steps: [
          'Choose Share in the bucket header, Share in the menu of a file or folder row, or Share under More on a dataset page.',
          'Pick the access. Read only: visitors browse and download. Download and upload: visitors download and upload new files. Upload only: a file drop, visitors upload new files and see nothing stored. Files and datasets are always read only.',
          'Pick when the link expires, and optionally a password and a label only you see. Choose Create link and copy it.',
          'The dialog lists the links for this item. [Settings](page:settings), Shared links lists all your links with their downloads, uploads and last use, and revokes them.',
        ],
        bullets: [
          'A bucket on this computer cannot be shared with a link. Its header says so in place of Share.',
        ],
      },
    ],
  },
  {
    slug: 'where-data-lives',
    kind: 'Concept',
    title: 'Where your data lives',
    summary: 'Storage backends, placement policies, copies and bucket syncs: what puts data somewhere, and what only allows it.',
    sections: [
      {
        title: 'Overview',
        icon: 'Server',
        paragraphs: [
          'A bucket name belongs to one node. The same name on another node has separate [files](concept:glossary#file) and permissions.',
          'Copies come from uploads, bucket syncs, a request for a copy, and inputs staged for a run. Copy counts come from the node you asked.',
        ],
        image: {
          figure: 'where-data-lives',
          alt: 'An upload passes a storage backend and becomes a copy while a placement policy allows or refuses it; separately a sync writes a second bucket on another node',
        },
      },
      {
        title: 'Buckets',
        icon: 'Package',
        paragraphs: [
          'Other [realm](concept:realm-nodes-groups#nodes-and-the-realm) nodes can hold verified copies of the data. Losing a node loses its names, and the data only where no other copy exists.',
          'The group of a bucket decides who may read and write it. Storage and placement are set per bucket or group; a single file can carry its own placement rules.',
        ],
      },
      {
        title: 'Storage locations',
        icon: 'MapPin',
        paragraphs: [
          'The copies of one version that the node you asked could find.',
        ],
        steps: [
          'In [Data](page:buckets), open the file and select Storage to see the copies of that version.',
          'Read the state per node, and the note that says why a list may be incomplete.',
          'Use "Add a copy" to ask a named node to fetch that exact version. It needs write permission and is answered as queued, not as stored.',
        ],
      },
      {
        title: 'Copy states',
        icon: 'Activity',
        terms: [
          { term: 'Present', text: 'That node confirmed it holds a copy it can serve.' },
          { term: 'Pending', text: 'A copy is queued for that node and is not there yet.' },
          { term: 'Unreachable', text: 'The node did not answer, so nothing is known about it.' },
          { term: 'Denied', text: 'The node keeps the bucket under rules you do not pass, so it would not say.' },
          { term: 'Not stored', text: 'The version holds no data anywhere. It marks a deletion, or it points at data held elsewhere.' },
        ],
      },
      {
        title: 'Storage backend',
        icon: 'HardDrive',
        paragraphs: [
          'The storage backend is the physical store behind one node: the node operator\'s own store, or an S3, GCS or Azure account your group registered. The node that accepts an upload chooses the backend.',
          'A named backend is binding: an upload that cannot reach it fails. A storage class is a preference: a node without that class stores the upload itself.',
        ],
        bullets: [
          'A rule for one exact key wins first.',
          'Then the longest matching key prefix.',
          'Then the empty prefix, which holds for the whole bucket.',
          'Then the group default under the group Storage tab.',
          'Then the node operator\'s own rules, and last the node default backend.',
        ],
      },
      {
        title: 'Placement policies',
        icon: 'MapPinCheck',
        terms: [
          { term: 'Allowed locations', text: 'A placement policy lists where copies may be stored: a node, a location, a node label, an executor kind. Any other place is excluded. A policy cannot forbid one place, prefer one, or demand a number of copies.' },
          { term: 'Several policies', text: 'With several policies on one bucket, a copy must be allowed by all of them. A copy also keeps the rules of the version it came from.' },
          { term: 'Who can publish', text: 'A realm admin publishes realm-wide policies. A group admin publishes policies owned by their group and attaches them to that group\'s buckets. A group-owned policy is refused on another group\'s bucket.' },
          { term: 'Changes', text: 'A published policy never changes. A change is a new policy, and buckets keep the old one until the new one is attached.' },
          { term: 'Existing files', text: 'Attaching a policy governs the files written afterwards. "Apply rules" attaches the same rules to the files that were already there; it copies nothing.' },
          { term: 'Files with rules', text: 'Counts the files that carry the rules, until you recount. It does not prove that every copy sits in an allowed place.' },
        ],
      },
      {
        title: 'Syncs',
        icon: 'ArrowLeftRight',
        paragraphs: [
          'A sync copies from a source bucket to a target bucket on another node, in one direction, and stays in place. The target checks its own write permission, writes its own copy, and owns and serves it from then on under its own name.',
          'Only the syncs you created are listed to you, and only you can run, pause or delete them. A bucket can be synced by somebody else without ever appearing in your list.',
          'A sync gives you two buckets; a bucket stored on more nodes is one bucket with copies. The copies a sync writes show up in Storage locations, under the bucket and path of the target.',
        ],
        terms: [
          { term: 'Once', text: 'Copies everything under the source now, and can be run again later.' },
          { term: 'Keep in sync', text: 'Copies what is there, then follows every new version automatically.' },
          { term: 'Reference', text: 'The target gets records that point back at the source instead of the data.' },
          { term: 'Data elsewhere', text: 'For a source file that only points at its data, you choose: fetch the data and send it, send the pointer unchanged, or leave the file out.' },
          { term: 'Deletions', text: 'A delete on the source only reaches the target when "Replicate deletions" is on.' },
        ],
      },
      {
        title: 'Versions and deletion',
        icon: 'History',
        paragraphs: [
          'Every write makes a new version, and a plain delete leaves a marker with the history behind it. See [what each action removes](concept:data-and-deletion).',
          'Deleting a sync relationship removes no data on either side: the target keeps what it already wrote. Deleting a bucket is a separate, permanent action on one node.',
          'A placement policy never deletes anything either. A copy that stops matching its rules is held back on the node that has it until an admin revalidates or releases it.',
        ],
      },
      {
        title: 'Examples',
        icon: 'Lightbulb',
        bullets: [
          'A second copy at a partner institute: publish a policy that allows both institutes and attach it to the bucket, then add a copy on the partner node or set up a sync.',
          'A mirror the partner owns: create a bucket sync in "Keep in sync" mode to their node. They serve their bucket under their own name and keep it if the sync is deleted.',
          'Storage your group pays for: add your storage on the group Storage tab, then give it a default rule for all buckets or link single buckets.',
          'Compute next to the data: a run goes to a node that already holds the inputs, so an extra copy on an executor node makes that possible. See [data to compute](concept:data-to-compute).',
        ],
      },
    ],
  },
  {
    slug: 'first-dataset',
    kind: 'Guide',
    title: 'Create your first dataset',
    summary: 'Describe your data, attach files from a bucket, save it with a resolvable identifier.',
    tour: [
      {
        route: '/app',
        anchor: 'top-create-dataset',
        title: 'New dataset',
        body: 'Add, then New dataset in the top bar opens a fresh, unsaved dataset in the editor.',
        desktop: false,
      },
      {
        route: '/app/datasets/new',
        anchor: 'editor-add-files',
        title: 'Attach files',
        body: 'Add files records files from a bucket as parts of the dataset; the bytes stay in the bucket.',
      },
      {
        route: '/app/datasets/new',
        anchor: 'editor-validation',
        title: 'Validation',
        body: 'The node checks the draft as you edit, exactly as a save would, without saving anything. Its verdict stands in the bar; Recheck repeats the check.',
      },
      {
        route: '/app/datasets/new',
        anchor: 'editor-save',
        title: 'Save it',
        body: 'The bar at the bottom counts the open issues. Create dataset saves the dataset and mints the w3id identifier.',
      },
    ],
    sections: [
      {
        title: 'Before you start',
        icon: 'ListChecks',
        bullets: [
          'Have a [group](concept:realm-nodes-groups#groups-own-your-work); the line under the title shows the group, path and visibility, and Change edits them.',
          'Upload the files you want to attach first; the [upload guide](concept:upload-data) shows how.',
          'New description: Add, then New dataset. Existing [RO-Crate](concept:datasets#the-bundle-is-an-ro-crate) archive: Import on the [Datasets](page:datasets) page, then RO-Crate archive.',
        ],
      },
      {
        title: 'Describe the dataset',
        icon: 'PencilLine',
        steps: [
          'Choose Add, then [New dataset](page:dataset-new) in the top bar, or New dataset on the [Datasets](page:datasets) page.',
          'Add a name and a description of what it contains and how it was made.',
          'Pick a license and keywords; both drive discovery.',
          'Optionally pick a [Profile](concept:profiles-conformance), public or from the dataset\'s group. Issues show inline under each field.',
        ],
        image: {
          src: '/docs/v1/dataset-editor.jpg',
          alt: 'Dataset editor with name, description, license, and keyword fields filled in',
          caption: 'The editor: files and related items on the left, fields in the middle, issues and Create dataset in the bar at the bottom.',
        },
      },
      {
        title: 'Attach files from a bucket',
        icon: 'Files',
        steps: [
          'Choose Add files in the list at the left, or on the Files row of a folder.',
          'Set Source to From a bucket, select the [bucket](concept:data-and-deletion#buckets-hold-the-bytes), tick the [files](concept:glossary#file).',
          'Add the selection; the files appear in the list at the left and on the Files row.',
          'The other sources upload new files, read from a database, link another dataset, reuse something already here, or record an external URL.',
          'The Files row works as any other: its menu unlinks an entry, and unlinking the last link to a file offers to remove the file as well. A file the dataset cannot reach is flagged, because the node refuses it.',
        ],
        image: {
          src: '/docs/v1/dataset-addfiles.jpg',
          alt: 'Add files dialog with the From a database source and two files ticked',
          caption: 'Attaching files references them in the dataset; the bytes stay where they are.',
        },
      },
      {
        title: 'Save and verify',
        icon: 'BadgeCheck',
        steps: [
          'Check the issues in the bar at the bottom, then choose Create dataset. On [Preparing](concept:states-and-retry), wait or Retry; never create a duplicate.',
          'On the dataset page check the type pill beside the title, then the About section: group, license, and the [w3id](concept:identifiers) turning Active.',
        ],
        image: {
          src: '/docs/v1/dataset-detail.jpg',
          alt: 'Saved dataset page with the About section and the persistent identifier',
          caption: 'A saved dataset: About first, with the resolvable w3id identifier.',
        },
      },
      {
        title: 'Import an existing RO-Crate',
        icon: 'Import',
        steps: [
          'On the [Datasets](page:datasets) page choose Import, then RO-Crate archive, and pick the archive.',
          'Pick the group, the bucket and folder for the files, and the dataset path. Switch on Make dataset public if everyone should see it.',
          'Start the import and follow it to a [Complete or a recoverable Partial](concept:states-and-retry) state, then choose Open the created dataset.',
        ],
      },
      {
        title: 'Find it again',
        icon: 'Search',
        paragraphs: [
          'The [Datasets](page:datasets) view filters by [type](concept:datasets#one-catalog-four-types), profile, group and favorites; quick search reaches the same catalog from anywhere.',
        ],
        image: {
          src: '/docs/v1/datasets-catalog.jpg',
          alt: 'Datasets catalog with search, filters, and the list of datasets',
          caption: 'Filter by type, profile and group. SPARQL query in the menu asks across all datasets.',
        },
      },
    ],
  },
  {
    slug: 'build-a-profile',
    kind: 'Guide',
    title: 'Build a profile',
    summary: 'Write the checklist other datasets of your kind should meet, and know what the node enforces.',
    tutorial: 'profile',
    sections: [
      {
        title: 'The root dataset shape',
        icon: 'FileJson2',
        paragraphs: [
          'A profile is itself a [dataset](concept:datasets), stored under profiles/, that describes what other datasets should carry.',
          'Its Root dataset shape holds the rules for the dataset itself: name, description, license, and whatever else your kind of data needs. Every RO-Crate has exactly one root, so this shape is bound to it when the node validates.',
        ],
      },
      {
        title: 'Properties and obligations',
        icon: 'ListChecks',
        bullets: [
          'Required: validation fails when the value is missing.',
          'Recommended: validation warns, and the write still succeeds.',
          'Optional: the field is offered and never complained about.',
          'A rule names a property term, a value kind, and, for lists, how many entries are allowed.',
        ],
      },
      {
        title: 'Entity shapes and references',
        icon: 'Waypoints',
        paragraphs: [
          'A rule whose value is an entity (a Person, an Organization, a File) points at that type. The rules for that type live in one shared shape, so every rule pointing at a Person gets the same Person rules.',
          'A shape that no rule points at produces no field in the dataset form. It is not inert, though: its SHACL shape targets the class, so any Person a dataset does describe is still checked against it.',
        ],
      },
      {
        title: 'Visibility and registration',
        icon: 'Globe',
        paragraphs: [
          'A public profile is registered: it gets a permanent https://w3id.org/aruna/profile/ address, its files are published so any tool can fetch them, and datasets may declare it.',
          'A group-only profile is stored and editable, and only the datasets of its own group may declare it. Other groups do not see it. Make it public when everyone should be able to use it.',
          'A public profile may go back to group only. Datasets of other groups that declare it turn stale, and their next tagged write is refused until the tag is removed or the profile is public again.',
        ],
      },
      {
        title: 'Generated files and what the node enforces',
        icon: 'Braces',
        bullets: [
          'profile.html: the human-readable specification of the rules.',
          'mode.json: the form structure, compatible with Describo and Crate-O.',
          'schema.json: the value rules the portal checks while you type.',
          'shapes.ttl: the SHACL shapes the [node](concept:realm-nodes-groups) validates a tagged write against, and the only one with the final word.',
        ],
      },
      {
        title: 'Importing SHACL',
        icon: 'Import',
        paragraphs: [
          'An existing profile RO-Crate, a mode file, or a SHACL file can be imported: everything the builder can express becomes editable rules, and the original file travels on inside shapes.ttl.',
          'What has no form equivalent is listed beside the rules, so the parts of the file without a field are visible rather than silently dropped.',
        ],
      },
      {
        title: 'Using it on a dataset',
        icon: 'CircleCheck',
        paragraphs: [
          'A [dataset](concept:datasets) declares a profile in its editor. Choosing one adds a row for every property the profile requires, and an entity for every reference it asks for, so the form states the checklist instead of hiding it.',
          'The check beside the form runs the draft exactly as a save would, without saving anything. A refusal names every missing property with the entity it belongs to, and saving runs that same check once more before the write.',
          'The interactive tutorial above walks the whole loop on a practice profile: authoring it, applying it, being refused, and correcting the draft until the node accepts it.',
        ],
      },
    ],
  },
  {
    slug: 'workbench',
    kind: 'Guide',
    title: 'Work in the Workbench',
    summary: 'Your own Desk of windows, the Catalog of what you can start, and the Monitor of what runs.',
    sections: [
      {
        title: 'The Desk',
        icon: 'LayoutDashboard',
        paragraphs: [
          'Open [Workbench](page:compute) in the sidebar. The Desk is your own page of windows: Buckets, Run from catalog, Create, Number, Chart, Table, List, Note, File view, Applet and Assistant.',
          'Drag a window by its title row and pull its edges to resize it. The menu of a window opens its settings or removes it from the Desk. Undo takes back the last change.',
        ],
      },
      {
        title: 'Layouts',
        icon: 'Copy',
        paragraphs: [
          'The Layout menu switches between your layouts, makes a new one, renames, tidies, resets or deletes the open one. Layouts are saved in your account, so they follow you to another computer.',
        ],
      },
      {
        title: 'Add to Desk',
        icon: 'CirclePlus',
        paragraphs: [
          'Add to Desk lists the windows and tools. Elements that show data ask for their source next and show a preview. A new window goes to the first free place on the Desk.',
        ],
      },
      {
        title: 'The Catalog',
        icon: 'Library',
        paragraphs: [
          'The Catalog lists what you can start in the group of the top bar: workflows, tools, notebooks, applets and run templates. Find by name, filter by kind or source, and pin what you use most; pins come first.',
          'Create makes a workflow, imports one, makes an applet or a notebook. The menu next to the Catalog heading opens a notebook from any bucket and imports or exports your run templates.',
        ],
      },
      {
        title: 'The Monitor',
        icon: 'Gauge',
        paragraphs: [
          'The Monitor shows what runs in the group: an overview with counts, then Runs, Notebooks, Applets, Workflows and System jobs. A count on the Monitor tab says how many runs and notebook sessions are in progress.',
          'Open a run or a system job for its details in place. Old links to the Compute page open the same places here.',
        ],
      },
    ],
  },
  {
    slug: 'compute-run',
    kind: 'Guide',
    title: 'Start and track a run',
    summary: 'Describe a run on one page, start it next to your data, and read the states it reports.',
    tutorial: 'compute',
    sections: [
      {
        title: 'Start a run',
        icon: 'Play',
        paragraphs: [
          'In the [Workbench](page:compute), choose New run for a blank run. Add, then New run, in the top bar opens the same page.',
          'The Catalog of the Workbench holds templates: your own run templates, or a Python, JavaScript or Bash script. Every field stays editable.',
        ],
      },
      {
        title: 'Set up the run',
        icon: 'SquareTerminal',
        paragraphs: [
          'A run creates no bucket. It reads each input at the version current when the run was accepted, and writes every output to the bucket and folder the run names.',
        ],
        steps: [
          'Choose a script or a container image, and edit the command line.',
          'Write the script; the paths it names are listed under the editor.',
          'Name the run. It belongs to the [group](concept:realm-nodes-groups#groups-own-your-work) chosen in the top bar.',
          'Add inputs and outputs under Run files; a folder\u2019s + menu adds them in place.',
          'stdout and stderr are always captured, whatever else the run keeps.',
        ],
        image: {
          src: '/docs/v1/quick-run-script.jpg',
          alt: 'The script editor on the run page with the paths it names listed below',
        },
      },
      {
        title: 'Missing fields',
        icon: 'ClipboardList',
        paragraphs: ['Select a missing field in the summary to edit it.'],
        image: {
          src: '/docs/v1/quick-run-review.jpg',
          alt: 'The summary beside the form with the missing fields, Run, Show request and Save as template',
        },
      },
      {
        title: 'Review the request',
        icon: 'Rocket',
        steps: [
          'Use Edit in Resources or Placement to change a value. Placement counts the nodes that match.',
          'Leave the node unpinned unless the run must sit on a specific [node](concept:glossary#node).',
          'When you see "Ready to run", select "Run" once. [Accepted](concept:states-and-retry) means saved; Preparing means Aruna is scheduling the run.',
        ],
      },
      {
        title: 'Follow the run',
        icon: 'Activity',
        paragraphs: [
          'Open the run in the [Workbench](page:compute) under Monitor. It shows its steps, inputs, results and attempts.',
          'A finished run leaves a run record: a [dataset](concept:datasets) with the tool, inputs, outputs and status. Open it from the run or find it in [Datasets](page:datasets).',
        ],
        image: {
          src: '/docs/v1/run-detail.jpg',
          alt: 'Run details with timing, the progress steps, inputs and results',
          lead: true,
        },
      },
      {
        title: 'Reuse a run',
        icon: 'SquareTerminal',
        paragraphs: [
          'Save as run template on a finished run keeps its tool, inputs and settings. The Catalog lists it, and the menu next to its heading imports or exports templates as a file.',
          'Run templates are saved only on this computer.',
        ],
      },
      {
        title: 'For developers',
        icon: 'Braces',
        paragraphs: [
          'Show request beside the form shows the body of the request before you start. On a run, For developers holds the run id and the request.',
          'When several nodes may plan the same [family](concept:glossary#run-family), it also shows the placement plan and the executions. Duplicate successes count as one [result execution](concept:glossary#result-execution).',
        ],
      },
    ],
  },
  {
    slug: 'notebooks',
    kind: 'Guide',
    title: 'Work in a notebook',
    summary: 'Run code cell by cell in a live session, next to the bucket the notebook works in.',
    sections: [
      {
        title: 'What a notebook is here',
        icon: 'NotebookPen',
        paragraphs: [
          'A notebook is a plain .ipynb file in one of your buckets. Jupyter opens the same file, and the portal adds only what it needs under its own metadata key.',
          'While you work, one session job runs on a node of the realm. Cells go to that session over a live connection, and the outputs come back the same way. The cells themselves never become run records.',
        ],
        bullets: [
          'Create notebook in the Catalog of the [Workbench](page:compute) starts one, and so does New notebook in a bucket; the file is written on the first save.',
          'The Catalog lists your notebooks, and Open a notebook in the menu next to its heading opens one from any bucket.',
          'A stored .ipynb file opens in the notebook page.',
        ],
      },
      {
        title: 'The session bar',
        icon: 'Play',
        paragraphs: [
          'The bar on top holds everything the session needs: the runtime, the dependency list, the bucket the notebook works in, where it may run, and what it needs from the node.',
          'Start begins the session. End stops it. A session also ends by itself after it sits idle for a while; the realm sets that timeout and a session may pick a shorter one.',
        ],
        bullets: [
          'Dependencies are stored beside the notebook and installed when the session starts.',
          'Changing the runtime or the dependencies applies to the next session.',
          'The [group](concept:realm-nodes-groups#groups-own-your-work) that owns the session pays for it, like any other run.',
        ],
      },
      {
        title: 'Cells and files',
        icon: 'SquareTerminal',
        paragraphs: [
          'Code cells run in the kernel. Text cells hold Markdown. A pipeline cell runs one ordinary job instead, so a heavy step keeps its own image, its own resources and its own record.',
          'The Files panel on the left shows the files inside the running kernel, read folder by folder and refreshed when a cell finishes. Its header sits in the toolbar band, and Hide files folds the whole column away. One folder, data/ unless the session settings name another kernel folder, is the workspace bucket mounted into the kernel; the settings also pick which bucket folder it shows, and a new notebook mirrors its whole bucket. Its row menu, also opened by right click, creates folders, stages stored files or imports from a data source into the picked folder, renames and deletes entries, and copies files or whole folders out to another bucket. Entries under data/ can be dragged into another data/ folder, and files from the computer can be dropped onto one to upload them. The rest of the tree is scratch, gone when the session ends; small scratch files can still be downloaded or copied to a bucket.',
        ],
        bullets: [
          'Run runs one cell, Run to here runs everything above it as well.',
          'Add files from buckets stages stored files into the workspace bucket, so nothing is copied into the container.',
          'Save writes the file; the portal also saves two seconds after the last change, and each save is a kept version.',
          'Unsaved edits stay in this browser until they are saved.',
        ],
      },
    ],
  },
  {
    slug: 'applets',
    kind: 'Guide',
    title: 'Make and share an applet',
    summary: 'A web app, chart, table or form of a group, served at its own address.',
    sections: [
      {
        title: 'What an applet is',
        icon: 'LayoutDashboard',
        paragraphs: [
          'An applet is a web app of a group. It can be a whole app with its own pages and code, or one chart, table or upload form. A node of the realm serves it at its own address, for example https://reads.apps.example.org/.',
          'With an approval it can read files of the group, take in uploads and start a workflow, so Aruna is the backend of your app.',
          'Applets are listed under Applets in the Monitor of the [Workbench](page:compute). Each applet has a workspace with the tabs Overview, Source, Drafts, Versions and Settings, and Domains where its node allows custom domains.',
        ],
      },
      {
        title: 'Make an applet',
        icon: 'CirclePlus',
        paragraphs: [
          'Create applet in the Catalog opens the builder. Choose a web app, chart, table or upload form, then who may open it and its name.',
          'A web app begins with a small starter app or with a folder of yours that has an index.html. Build with the assistant writes its pages with you, and the Source tab edits them later.',
          'The builder makes the applet with its first files as a private version. Nobody but its creator and the people who approve it sees it until a version is approved.',
        ],
      },
      {
        title: 'Source and drafts',
        icon: 'GitBranch',
        paragraphs: [
          'The files of an applet are in a Git repository. The Source tab shows them and takes changes as commits. An app made with a framework such as Vue is pushed as source and built with Build draft.',
          'Build draft builds a commit on a node that builds applets. A ready draft lives for a time its node sets, unless you keep it as a private version. Release static files makes a private version of a commit without a build.',
        ],
      },
      {
        title: 'Versions and approval',
        icon: 'BadgeCheck',
        paragraphs: [
          'Every version starts private. Request approval names the version, who may open it, and what it may read, start or take in. Someone who may publish the group’s applets approves or rejects it; grants need a group admin.',
          'Approving puts the version live. Roll back serves an earlier approved version again, Pause stops serving until you resume it, and Take down ends the applet for good. Its address is never given to another applet.',
          'Before an applet is live, its creator and approvers can preview its newest private version at its own address.',
        ],
      },
      {
        title: 'Access',
        icon: 'Users',
        bullets: [
          'Only its creator and approvers: for trying it out.',
          'Members of the group: they sign in before it opens.',
          'Anyone with the address: it opens without signing in. Sending its forms and files needs a sign-in, unless guests are allowed.',
        ],
      },
      {
        title: 'Embedding and domains',
        icon: 'Globe',
        paragraphs: [
          'Settings switches embedding on for approved web addresses, so other sites can show the applet in a frame. Adding an address needs approval.',
          'Where the node allows it, Domains adds a custom domain. It serves the applet once its DNS records check out. A custom domain never signs visitors in.',
        ],
      },
      {
        title: 'What a visitor meets',
        icon: 'KeyRound',
        paragraphs: [
          'When an applet needs to know who visits, it sends the visitor to a sign-in page of the portal. The page names the applet, its group, its address and who may open it, and says what the applet will get.',
          'After Continue the browser goes back to the applet’s own address with a code that works once. The applet then knows the visitor’s account ID and, when it takes in files, a folder name of its own. It gets no sign-in of the portal and no access to the visitor’s data.',
        ],
      },
    ],
  },
  {
    slug: 'storage-backend',
    kind: 'Guide',
    title: 'Use your own storage',
    summary: 'Keep a group’s files in your own S3-compatible storage.',
    tour: [
      {
        route: '/app',
        anchor: 'nav-groups',
        title: 'Open Groups',
        body: 'Storage is group configuration; open the group that should use it.',
      },
      {
        route: '/app/groups',
        anchor: 'groups-yours',
        title: 'The Storage tab',
        body: 'Choose the group, then its Storage tab. It lists each storage of the group with its buckets, and Aruna storage.',
      },
    ],
    sections: [
      {
        title: 'Requirements',
        icon: 'ListChecks',
        paragraphs: [
          'Group ADMIN [role](concept:glossary#role), the endpoint details, and credentials meant for Aruna. Backend credentials are neither [portal sessions](concept:storage-access#portal-s3-session) nor [S3 access keys](concept:storage-access#s3-access-key).',
        ],
      },
      {
        title: 'Configure',
        icon: 'HardDrive',
        steps: [
          'Open the group from [Groups](page:groups) and switch to its Storage tab.',
          'Choose Add storage and enter the endpoint and [keys](concept:storage-access#external-storage-backend). Aruna checks the keys before it saves them. Edit on a storage changes its name, region and path-style setting, replaces the keys or removes the storage.',
          'Each storage shows a table of the buckets that keep their files there: the S3 bucket, how new uploads are named and the last sync.',
          'The storage that gets new buckets shows a new buckets row. Its Edit picks where buckets created from now on go: Aruna storage, or one of your storages. On your storage, choose one shared S3 bucket where Aruna names the files, or an own S3 bucket for each bucket. You choose the text around the bucket name, so with aruna- in front the bucket samples is stored in the S3 bucket aruna-samples. Existing buckets never move.',
          'A bucket with its own S3 bucket can go on in further ones. Group admins set a limit of files or size under Storage in the bucket settings, or for all new buckets in the same Edit. At about the limit, Aruna opens another S3 bucket with the next number in its name, such as aruna-samples-2, and new files go there. Stored files stay where they are, and in Aruna it stays one bucket.',
          'Link an S3 bucket shows the files already in an S3 bucket in an Aruna bucket. Nothing is copied. A link ends only when its Aruna bucket is empty or deleted.',
          'Edit on a bucket row sets how new uploads are named: {name}, or {name}~{id} if taken (the default), {name}~{id}, the old {id}_{name}, or a custom name with {name}. An existing file is never overwritten. Changing the style can also rename the files that use the old one.',
          'Writers use the storage but can never see or change the keys.',
        ],
        image: {
          src: '/docs/v1/group-storage.jpg',
          alt: 'Group Storage tab with the built-in Aruna storage, the new buckets row and the dataset location',
          caption: 'Storage lives on the group. The new buckets row says where new buckets go.',
        },
      },
      {
        title: 'Sync a linked bucket',
        icon: 'RefreshCw',
        paragraphs: [
          'A linked bucket checks your storage on its schedule (Look for new files in its Edit), or when you choose the play button on its row. Uploads through Aruna reach your storage right away and need no sync. The bucket page shows where the files are, with Change to open the Edit of the bucket.',
          'A sync lists the folder in your storage. New files appear in the bucket. A changed file gets a new version, unless the file got a newer version in Aruna since then.',
          'Known files are compared by size and ETag, so a sync does not read them again. Only new and changed files are read, so the first sync of a large folder takes the longest.',
          'The row shows when the last sync ran, such as ✓ 3d ago. Hover it to see how many new files it found and when it runs next.',
        ],
      },
      {
        title: 'How mappings work',
        icon: 'Route',
        paragraphs: [
          'Mappings in the Edit of a bucket connect a path in Aruna with a path in your storage, both ways. The storage side is a file type such as `*.faa` or a folder such as `lars/{name}`. The Aruna side is a folder such as `proteins/{name}`. `{name}` carries subfolders.',
          'Files found in storage appear at the Aruna path: `lars/sub/x` shows up as `foobar/sub/x`, and `a/x.faa` as `proteins/a/x.faa`. Uploads to the Aruna path are saved at the storage path, without the Aruna folder. All other paths are the same on both sides.',
          'Example lists files of your storage with their Aruna path, page by page. Apply gives files already in Aruna their mapped path after you confirm the count. Only the paths in Aruna change; files in storage stay. Old Aruna paths stop working. Apply works only for saved mappings, and you can pause or abort it.',
        ],
      },
      {
        title: 'Organize a linked bucket',
        icon: 'Route',
        paragraphs: [
          'The Organize tab in the Edit of a bucket shows only steps that have work. Duplicate files deletes the extra copy of a file stored twice. Old file names gives files with an older name style the current one. Review lists the files first; nothing changes until you confirm. A running step can be paused, resumed or aborted, and work already done stays done.',
        ],
      },
      {
        title: 'Delete permanently',
        icon: 'Trash2',
        paragraphs: [
          'Delete permanently in the menu of a file or folder, or on the bucket page, shows what goes in Aruna and in your storage, and which files stay because something else uses them. It cannot be undone. You type the name of the file, folder or bucket to confirm; for several selected items, type the bucket name.',
        ],
      },
    ],
  },
  {
    slug: 'cli-access-key',
    kind: 'Guide',
    title: 'Create an S3 access key',
    summary: 'A long-lived, node-local S3 key for a client outside the portal.',
    tour: [
      {
        route: '/app',
        anchor: 'nav-settings',
        title: 'Open Settings',
        body: 'Access keys live in your account settings.',
      },
      {
        route: '/app/settings',
        anchor: 'settings-access',
        title: 'Access',
        body: 'This tab shows where you are signed in, your S3 access keys, and the API connection.',
      },
    ],
    sections: [
      {
        title: 'Use the right credential',
        icon: 'Shield',
        paragraphs: [
          'The portal itself uses short-lived [sessions](concept:storage-access#portal-s3-session). Create an [S3 access key](concept:storage-access#s3-access-key) only for a tool that cannot use that flow.',
          'The key signs S3 requests and authenticates the GA4GH TES facade over HTTP Basic. It never authenticates the REST API, which takes a bearer token issued as a session.',
        ],
      },
      {
        title: 'Create and store safely',
        icon: 'KeyRound',
        steps: [
          'Open [Settings](page:settings), then Access.',
          'Under S3 access keys choose New key.',
          'Confirm the issuing [node](concept:glossary#node), restrictions, and the intended client.',
          'Copy the access key and one-time secret into the client; the portal never shows the secret again.',
          'Point the client at the issuing node; the key is invalid elsewhere.',
          'Revoke the key when the client no longer needs it.',
        ],
        image: {
          src: '/docs/v1/settings-access.jpg',
          alt: 'Settings Access tab with S3 access keys and the advanced API connection',
          caption: 'Access: S3 access keys, with the API connection under Advanced.',
        },
      },
    ],
  },
  {
    slug: 'encrypted-buckets',
    kind: 'Guide',
    title: 'Encrypt a bucket',
    summary: 'Keep the stored data of a bucket readable only while a key holder unlocks it.',
    sections: [
      {
        title: 'Encryption modes',
        icon: 'Shield',
        bullets: [
          'Off: the node stores the bytes as they are, or compressed when the bucket compresses.',
          'Node-managed: the node keeps its own copy of the bucket key and unlocks the bucket at startup. This protects against the storage provider only, not against the node.',
          'Vault-locked: only key holders unlock the bucket, and a node restart locks it again.',
        ],
        paragraphs: [
          'Writes, listing and HEAD work while a bucket is locked. Downloads, previews and jobs that need its content wait for an unlock; a preview links to the Encryption tab, and its Check again button loads it once the node reports the bucket unlocked. The content hash stays visible in metadata, so equal files are still recognizable.',
          'S3 clients see an encrypted bucket like SSE-S3 (`x-amz-server-side-encryption: AES256`) and send no key.',
        ],
      },
      {
        title: 'Key holders and recovery',
        icon: 'Users',
        paragraphs: [
          'Key holders are the bucket creator, the group admins and users granted explicitly. Each one has a copy of the bucket key, sealed to the key in their vault. A user who loses group-admin rights loses the implicit right to unlock at once; a creator and explicit grants stay valid.',
          'A vault-locked bucket needs a recovery code or two ready key holders. Removing a key holder that breaks this rule needs a confirmation, and removing a key holder does not erase copies they already made.',
          'Your vault passphrase needs at least 12 characters, because the vault opens bucket keys. Set it up under [Settings](page:settings), Vault.',
        ],
      },
      {
        title: 'Unlock, extend and lock',
        icon: 'KeyRound',
        steps: [
          'Open the settings of the bucket and switch to the Encryption tab.',
          'Choose Unlock. Your vault opens in this browser; enter its passphrase when it is locked.',
          'Pick how long the unlock lasts, within the bucket maximum.',
          'The browser opens your copy of the bucket key and sends only the bucket key to the node that hosts the bucket.',
          'Extend a timed unlock, or choose Lock all keys when you are done. It locks every key of the bucket, previous keys included.',
        ],
        paragraphs: [
          'An unlock lets every reader with access on that node read the bucket until it locks. When the node does not confirm an unlock, the portal reads the bucket state first and never sends the key again on its own.',
          'Jobs that need a locked bucket show Waiting for a key. They neither fail nor retry, and they go on after an unlock.',
        ],
      },
      {
        title: 'Change the mode or rotate the key',
        icon: 'RefreshCw',
        paragraphs: [
          'Group admins change the mode, the cipher, the block keys and the longest unlock on the same tab. Open uploads must finish first.',
          'Turning encryption on needs no unlock: stored versions are encrypted in the background. Turning it off, changing the format, switching between modes and rotating the key need the bucket unlocked.',
          'The tab shows the progress of the rewrite. It is complete only when no version is left or failed and the old copies are removed.',
          'While stored versions are rewritten, the tab also lists the previous key with its fingerprint. Key holders unlock it the same way, also after encryption was turned off for new writes.',
          'Rotation grants every stored version to a new key without rewriting the data. It does not invalidate an old backup that still holds the old key.',
        ],
      },
      {
        title: 'Limits',
        icon: 'Gauge',
        bullets: [
          'Deletion is not secure erasure: old backups and copies a backend keeps still hold their bytes.',
          'Logs, reports and outputs that user code writes are not rewritten.',
          'This browser remembers your vault key. On Aruna Desktop the browser and the node share one disk, so that disk can open your bucket keys.',
        ],
      },
    ],
  },
  {
    slug: 'invenio-zenodo',
    kind: 'Guide',
    title: 'Import from and publish to Zenodo and other repositories',
    summary: 'Bring published records in as datasets, and publish datasets to Zenodo to get a DOI. Records keep their DOIs.',
    sections: [
      {
        title: 'Add the repository to a group',
        icon: 'Plug',
        steps: [
          'Open the group in [Groups](page:groups), then Data sources.',
          'Under Repositories, add a repository. This needs write access to the group metadata. Zenodo and Zenodo sandbox fill in their API URL for you. Other Invenio repositories need their API URL with https.',
          'The import and publish dialogs also offer Add Zenodo when the group has no repository yet.',
          'Add a community to submit published records to it for review. Add a read token only to import restricted records.',
        ],
      },
      {
        title: 'Import a record',
        icon: 'Import',
        steps: [
          'In [Datasets](page:datasets), choose Import, then Repository.',
          'Pick the group and repository, then paste a DOI, a record link or a record id. Where the repository supports search, you can also search for the record. Where it does not, only a record id works.',
          'Copy files is the default. Reference files keeps the bytes in the repository and needs a bucket of the same group. Metadata only skips the files.',
          'Only the latest version is imported unless you ask for all versions. Where the repository supports updates, Keep updated is on by default when you can write the group metadata: Aruna checks the record once a day and offers new versions.',
          'Follow the import job. The new dataset keeps the record DOIs, including the DOI for all versions.',
        ],
      },
      {
        title: 'Publish a dataset and get a DOI',
        icon: 'Send',
        paragraphs: [
          'On a dataset page, open More beside the title and choose Publish to repository. This needs write access to the dataset. Aruna creates a draft and, where the repository reserves DOIs, shows the DOI right away. The DOI becomes active when you publish.',
          'The draft follows every later change of the dataset. Publish when it is ready. With a community, publishing submits the record for review and the Repositories section shows the review state. After a declined review Aruna stops publishing automatically; Publish submits it again.',
          'Files are public on the repository by default, so anyone can download them once the record is published. Under Advanced, Export once sends the dataset as it is now and shows the DOI when the job ends. Advanced also takes extra repository fields as JSON. Required fields always come from the dataset.',
          'The dialog first checks the dataset against the repository requirements. A missing required field blocks publishing: an author or creator, a title, a publication date and, on Invenio repositories other than Zenodo, a publisher. A missing license is only a warning. A record takes at most 100 files. The dialog shows inputs for the missing fields, saves them into the dataset and checks again. Field mapping lists which dataset entries become which repository fields. A published record cannot be deleted.',
        ],
      },
      {
        title: 'Your personal access token',
        icon: 'KeyRound',
        bullets: [
          'Create a token on the Zenodo token page with the scopes deposit:write and deposit:actions, then paste it into the dialog.',
          'For a link, Aruna stores the token sealed for that one repository endpoint and never shows it again. The person who created the link can change it from the Repositories section when it expires.',
          'Aruna never asks for your repository password.',
        ],
      },
      {
        title: 'Follow the link',
        icon: 'RefreshCw',
        paragraphs: [
          'The Repositories section on the dataset page appears once the dataset has a link. It shows each link with its state and reason, the DOI, the record and its state in the repository. It refreshes itself while a push runs or a review is open. When a record is published, a Published badge at the top of the page opens a summary.',
          'When the dataset no longer meets the repository requirements, the link lists what is missing. It pushes again after the next change of the dataset.',
          'The person who created a link can publish and change its token and settings, including Update automatically. Admins of the group that created the link can also push, update, pause, resume, accept the remote state and remove it. A link is managed by the node that created it. Removing a link keeps the records in the repository.',
          'When the record was changed in the repository, Accept remote state continues from that record. For an imported dataset that is kept updated, Update now takes a new version, and Update automatically does it without asking.',
          'The Identifiers section lists every repository DOI of the dataset next to its PID, with the repository and whether the DOI covers one version or all versions, or whether it was imported. Aruna itself mints no DOI.',
        ],
      },
    ],
  },
  {
    slug: 'dataset-git',
    kind: 'Guide',
    title: 'Work with a dataset in Git',
    summary: 'Clone a dataset, change it with Git and push it back. A repository is either an ARC or a plain RO-Crate. Aruna checks every push and shares it with the other nodes that hold the dataset.',
    sections: [
      {
        title: 'Find the clone URL',
        icon: 'Link2',
        steps: [
          'Open the dataset and go to the Details section on its Overview tab.',
          'Under Git repository, copy the clone URL. It ends with the dataset id and `.git`.',
          'The row shows only when you are signed in and the node offers Git for this dataset. It also says where the files you push are stored.',
        ],
      },
      {
        title: 'Sign in with your Aruna token',
        icon: 'KeyRound',
        paragraphs: [
          'Git signs in with an Aruna bearer token, the same kind of token the portal and the API use. Cloning and pulling need read access to the dataset. Pushing needs write access and a token without path restrictions.',
          'Send the token as a header: `git -c http.extraHeader="Authorization: Bearer $ARUNA_TOKEN" clone <clone URL>`. Inside the clone, `git config http.extraHeader "Authorization: Bearer $ARUNA_TOKEN"` keeps it for later pulls and pushes.',
          'Or let Git ask for it: enter any user name and the token as the password. A credential helper such as `git config --global credential.helper cache` remembers it for a while.',
          'Keep the token secret: anyone holding it acts as you. Your sessions are listed under [Settings](page:settings), Access, where you can revoke them.',
        ],
      },
      {
        title: 'What the repository holds',
        icon: 'Files',
        paragraphs: [
          'A repository has one of two layouts. Aruna picks it from the content: a commit with `isa.investigation.xlsx` at the top is an ARC, any other commit is a plain RO-Crate. A dataset whose metadata cannot be turned into an ARC gets a plain RO-Crate repository.',
        ],
        bullets: [
          'ARC: `isa.investigation.xlsx` and the folders `studies/`, `assays/`, `workflows/` and `runs/`, see [ARC](concept:glossary#arc).',
          'Plain RO-Crate: `ro-crate-metadata.json` and your data files, in any folders you like.',
          'Both layouts carry `ro-crate-metadata.json`. An ARC also has `aruna-metadata.json`, which Aruna writes.',
          'Edits in the portal also become versions in this repository, so pull before you start.',
        ],
      },
      {
        title: 'Where pushed files are stored',
        icon: 'HardDrive',
        bullets: [
          'Files you push are stored in the dataset\'s storage location. By default that is the group\'s dataset location, in a folder named after the dataset id.',
          'Every group starts with the generated bucket `datasets-<group id>` as its default. Group admins can change it under Dataset location in the Storage tab of the group page. This does not move existing datasets or their files.',
          'The location dialog prefills the group default when you create a dataset. Choose another bucket and folder there, or later with Change next to Storage location under Details on the dataset page.',
          'Inside Aruna, a data file entry has the file\'s content address `https://w3id.org/aruna/data/<blake3 hex>` as `@id` and its S3 path `s3://<bucket>/<key>` as `contentUrl`.',
          'In Git, the same entry uses the file\'s relative path as `@id`, and the file is a Git LFS file. Clone and push convert between the two forms automatically.',
          'Files are content addressed: the same content always has the same address.',
        ],
      },
      {
        title: 'Change and push',
        icon: 'Upload',
        steps: [
          'Change the files and commit.',
          'Push to `main`. This updates the dataset metadata in your name, so it needs write access to the dataset.',
          'In an ARC, Aruna checks the ARC first: `isa.investigation.xlsx` must be there, and each folder under `studies/`, `assays/`, `workflows/` and `runs/` needs its `isa.study.xlsx`, `isa.assay.xlsx`, `workflow.cwl` or `run.cwl`.',
          'In a plain RO-Crate, `ro-crate-metadata.json` is required and must be a valid RO-Crate.',
          'When a check fails or the metadata change cannot be applied, the push is refused and nothing changes.',
          'Aruna keeps one branch for its own versions. It does not accept pushes; work on `main` or on your own branches.',
        ],
      },
      {
        title: 'Add and remove files in a plain RO-Crate',
        icon: 'File',
        bullets: [
          'Add a file and push it. You do not need to edit `ro-crate-metadata.json`: Aruna adds a File entry for every new file that is not described yet and links it from the dataset.',
          'Pull after the push. Aruna commits the updated `ro-crate-metadata.json` to `main` as its own version.',
          'To remove a file, delete the file itself. Its entry can stay or go.',
          'Removing a file entry from `ro-crate-metadata.json` while the file stays in the repository is not allowed: the push is refused and names the file.',
        ],
      },
      {
        title: 'Branches and tags',
        icon: 'GitBranch',
        bullets: [
          'Push your own branches for work in progress. They change the dataset only when they are merged into `main`, with Git or in the History tab.',
          'Tags mark one version. A pushed tag cannot move to another version; delete it and push it again.',
          'The `main` branch cannot be deleted.',
        ],
      },
      {
        title: 'Large files with Git LFS',
        icon: 'HardDrive',
        paragraphs: [
          'Every dataset repository has its own Git LFS endpoint: the clone URL followed by `/info/lfs`, for example `https://api.node-1.example.org/api/v1/git/<dataset id>.git/info/lfs`. Git LFS finds it by itself from the clone URL, so you do not need to configure it.',
          'Git LFS signs in the same way as Git. The `http.extraHeader` setting with your token and a credential helper with the token as password both work for LFS as well.',
          'Data files that the dataset already keeps in Aruna storage appear in a clone as LFS pointer files. Run `git lfs pull` to download their content.',
          'The commits Aruna makes include a `.gitattributes` file that sends every file through Git LFS, except the metadata files: `ro-crate-metadata.json`, `aruna-metadata.json`, the `isa.*.xlsx` files, `.gitattributes` and `.gitignore`. After cloning, `git add` turns a data file into an LFS pointer by itself; you only need Git LFS installed.',
          'One push can add at most 4 MiB of new Git objects. File content sent through Git LFS does not count towards this limit.',
          'Uploaded LFS files are stored on the node in the dataset\'s storage location and count towards the group quota. The node checks the size and the SHA-256 of every upload before it is used.',
        ],
        steps: [
          'Install Git LFS once on your computer: `git lfs install`.',
          'Clone the dataset and download LFS content: `git clone <clone URL>`, then `git lfs pull` inside the clone.',
          'Add, commit and push as usual. `git push` uploads the LFS content first, then the commit. In a plain RO-Crate, a new LFS file is added to `ro-crate-metadata.json` like any other new file.',
          'Check what LFS manages with `git lfs ls-files`.',
        ],
      },
      {
        title: 'LFS rules and file locks',
        icon: 'Shield',
        bullets: [
          'A push is refused when it points at LFS files the node did not receive. Push again once the upload finished.',
          'Lock a file before you change it so others do not edit it at the same time: `git lfs lock <path>`, list locks with `git lfs locks`, release with `git lfs unlock <path>`. Locking needs write access to the dataset.',
          'A lock applies on every node that holds the dataset. A push that changes a file locked by someone else is refused.',
          'Only the lock owner can release a lock. Another writer can take it over with `git lfs unlock --force <path>`.',
          'To let Git LFS check locks before every push, run `git config lfs.<clone URL>/info/lfs.locksverify true` in the clone.',
          'Downloading a file that only another node holds is relayed from that node. The file is not copied to the node you use.',
        ],
      },
      {
        title: 'Several nodes',
        icon: 'Server',
        paragraphs: [
          'Every node that holds the dataset serves the same repository, and each accepted push reaches the other holders.',
          'When two people push to the same branch on different nodes at the same time, the first push is kept. The other change is not lost: the History tab lists it as a change that did not apply, where you can compare, merge or discard it.',
        ],
      },
    ],
  },
  {
    slug: 'assistant',
    kind: 'Guide',
    title: 'Turn on the assistant',
    summary: 'Wire your own AI provider into the portal, see what the assistant can show you, and connect an outside MCP client to this node.',
    tour: [
      {
        route: '/app/settings?tab=assistant',
        anchor: 'settings-assistant',
        title: 'The Assistant tab',
        body: 'Providers and MCP clients are configured here; the assistant stays off until a provider is ready.',
      },
      {
        route: '/app/settings?tab=assistant',
        anchor: 'assistant-providers',
        title: 'Providers',
        body: 'API keys stay in this browser session by default. A key can also be kept on this node, sealed with a passphrase only you know; a ChatGPT sign-in is kept by the node.',
      },
      {
        route: '/app/settings?tab=keys',
        anchor: 'settings-keys',
        title: 'Vault',
        body: 'The passphrase that seals your provider keys and bucket keys on this node lives here: create it, unlock the keys once per browser, change it, lock, or reset.',
      },
      {
        route: '/app/settings?tab=assistant',
        anchor: 'assistant-mcp',
        title: 'Connect an MCP client',
        body: 'Outside clients reach this node over MCP with a session of their own, listed and revocable under Access.',
      },
      {
        route: '/app',
        anchor: 'top-assistant',
        title: 'The assistant button',
        body: 'Once a provider shows Ready, this button stands in the lower right corner of every page and Assistant joins the sidebar. Ctrl+J or Cmd+J does the same. Without a provider neither is shown.',
      },
    ],
    sections: [
      {
        title: 'Bring your own provider',
        icon: 'Bot',
        paragraphs: [
          'The in-portal assistant runs on a provider you configure: Claude, OpenAI, an OpenAI-compatible or local endpoint, or a ChatGPT subscription.',
          'An API key stays in this browser session by default. You can also keep it on this [node](concept:glossary#node), sealed with a passphrase only you know; the section below says how that works and what the node can see.',
          'The conversations themselves are kept by the node you are signed in to, so the same chats are there in another browser or on another machine. They stay on that node and are not replicated to the realm. A node that does not keep them leaves every chat in this browser, as before.',
        ],
      },
      {
        title: 'Add a provider',
        icon: 'CirclePlus',
        steps: [
          'Open [Settings](page:settings), then the Assistant tab.',
          'Choose Add provider and pick the kind: Claude, OpenAI, an OpenAI-compatible endpoint, or a ChatGPT sign-in.',
          'Give it a name, paste the key, and pick the default model. Fetch models lists what the key can reach.',
          'Choose where the key is kept: this browser session, or on this node sealed with your passphrase.',
          'Choose Add provider. The connection is tested first; a refusal shows its reason and keeps the form open.',
        ],
        image: {
          src: '/docs/v1/assistant-add.jpg',
          alt: 'Add provider dialog with Claude, OpenAI, OpenAI-compatible, and ChatGPT options',
          caption: 'Four provider kinds: a key kept in the browser or sealed on the node, or a ChatGPT sign-in the node keeps.',
        },
      },
      {
        title: 'Where your provider keys are kept',
        icon: 'KeyRound',
        paragraphs: [
          'By default a key lives in this browser session only. It is gone when you sign out or close the browser, and it never reaches the node.',
          'You can keep a key on this node instead. It is sealed in your browser with a passphrase only you know, so the node stores what it cannot read. The key follows you to other browsers: you unlock the keys once per browser with the passphrase, and they stay unlocked there until you lock them or sign out.',
          'When you choose the passphrase, a recovery code is shown once. Keep it somewhere safe: it opens the keys if you forget the passphrase, and it lets you set a new one. Changing the passphrase seals the keys again with the new one; the recovery code stays valid.',
          'Lock puts the keys away in this browser until you enter the passphrase again. Reset deletes every sealed key from the node, in every browser, and the recovery code stops working; keys in this browser session and a ChatGPT sign-in are kept.',
          'What the node can see: never a key you keep in the browser or sealed on the node. The assistant talks to such a provider straight from your browser. A ChatGPT sign-in is different: the node holds that sign-in and proxies every turn, so it sees those requests while it proxies them.',
        ],
        steps: [
          'Open [Settings](page:settings), then Vault, and choose a passphrase. Save the recovery code.',
          'Add a provider, or edit one, and pick "On this node, sealed with my passphrase" under Keep the key.',
          'In another browser, unlock the keys once under Vault, or from the notice in the chat.',
        ],
      },
      {
        title: 'Use it everywhere',
        icon: 'Sparkles',
        paragraphs: [
          'Once a provider is ready, the assistant button appears in the lower right corner of every page and Assistant joins the sidebar. The button opens the assistant window, and Ctrl+J or Cmd+J opens and closes it.',
          'Move the window by its head and size it at its edges, or dock it to the right side, where the page ends beside it. This browser keeps your choice. On a phone the window fills the screen.',
          'Closing the window stops nothing. The button then shows an answer under way, counts the answers that wait, and turns amber when a change needs your approval. Stop, in the place of Send, ends an answer, and so does leaving the page; what was written stays.',
          'The message box names the page that goes with your message, such as the open bucket or dataset. The X takes it out. The model beside it opens the chat settings.',
          'Each turn tells the model the route you are on, plus a few details from the [dataset](concept:datasets), [bucket](concept:data-and-deletion#buckets-hold-the-bytes), and [group](concept:realm-nodes-groups#groups-own-your-work) views. It acts through the tools this node serves over [MCP](concept:glossary#mcp) and, while the dataset editor is open, on the draft; writes ask you first, and only you save the draft.',
        ],
        image: {
          src: '/docs/v1/assistant-chat.jpg',
          alt: 'Assistant answering "Show the largest buckets" with one sentence and a chart of the bucket sizes',
          caption: 'The answer in one sentence, then a chart drawn from what the node’s own tools returned.',
        },
      },
      {
        title: 'What the assistant can do',
        icon: 'Wrench',
        paragraphs: [
          'The assistant acts through tools. Most of them are served by your node over [MCP](concept:glossary#mcp); it reads that list with the first message of a chat, so a tool the node adds later needs no portal update. The rest run in your browser: the cards, the web search, the background watch, and the tools that fill in a form you have open. Reading happens on its own. Whether a change asks you first is up to the access mode, and a call you decline is not repeated.',
          'An answer says in plain words what the assistant looked at. Open that line for each step, and a step for its tool name and its raw data. The tables below name common tools, with one example of what to ask. There are more: they delete, copy and move files, create buckets, query tables with SQL, and work with notebook sessions, workflows, applets and the Desk.',
        ],
      },
      {
        title: 'Approve a change',
        icon: 'ShieldCheck',
        paragraphs: [
          'You choose the access mode beside the message box. Where the assistant asks, a card above the message box says what will happen: the action with its name, the group, the bucket and its node, the files, and the script or the text it would write. A file or a dataset that would be replaced is compared with what is stored now. Details opens all of it, and the call as it was sent.',
          'Approve runs it and Decline runs nothing. To have it done differently, write what to change into the message box: the call is declined, and the assistant can propose it again with your words. Several changes are asked about one after the other.',
          'A delete is red and says what is lost. Waiting or closing the window never approves anything.',
          'The answer keeps one line for each change: what was done, your decision, and a link to the result or the reason why it failed.',
        ],
        table: {
          columns: ['Access mode', 'What it asks about'],
          rows: [
            ['Supervised', 'Every change. This is the mode you start with.'],
            ['Auto', 'Only a change that loses something, such as a delete, a moved file or a canceled run, and one that makes something public'],
            ['Full access', 'Nothing, not even a delete. It ends when you sign out.'],
          ],
        },
      },
      {
        title: 'Find and read data',
        icon: 'Database',
        table: {
          columns: ['What it does', 'Tool', 'Ask for example'],
          rows: [
            ['Lists the buckets on this node you may read, with their owning group', '`list_buckets`', 'Which buckets can I read here?'],
            ['Lists the files in one bucket, narrowed by a folder and paged', '`list_objects`', 'What is under results/ in the reef bucket?'],
            ['Reads a bounded text window of one file, walking a large file by offset', '`read_object`', 'Read the first lines of samples.csv in the reef bucket.'],
            ['Describes one file without reading it: size, type, version and the node holding it', '`stat_object`', 'How big is run-1/report.html, and which node holds it?'],
            ['Counts files and bytes per day, week or month over a bucket or folder', '`aggregate_objects`', 'How many files were written per week in the survey bucket?'],
            ['Writes up to 1 MiB of text to one file as a new version; asks you first', '`write_object`', 'Save these notes as notes/today.md in the reef bucket.'],
            ['Searches documents, buckets, groups and users by name in one call', '`search`', 'Find anything called coral.'],
          ],
        },
      },
      {
        title: 'Your groups and the realm',
        icon: 'Users',
        table: {
          columns: ['What it does', 'Tool', 'Ask for example'],
          rows: [
            ['Says who you are: your id, your realm roles and every group you belong to', '`whoami`', 'Which groups am I in?'],
            ['Lists the groups you belong to with your roles, so a group id is at hand', '`list_groups`', 'List my groups with their ids.'],
            ['Reads one group by id: its name and its roles', '`get_group`', 'What is the group with this id called?'],
            ['Lists the members of a group you belong to, with their roles', '`list_group_members`', 'Who is in the reef survey group?'],
            ['Reads a group\'s storage usage, its dataset counts and its quota status', '`get_group_usage`', 'How much storage does my group use?'],
            ['Counts your datasets, profiles and process runs, in total and per group', '`count_datasets`', 'How many datasets do I have?'],
            ['Describes the realm: its nodes, endpoints, replication and quota settings', '`get_realm_info`', 'Which nodes are in this realm?'],
            ['Describes this node: api version, capabilities and service status', '`get_node_info`', 'Is this node healthy?'],
          ],
        },
      },
      {
        title: 'Run and watch compute',
        icon: 'Play',
        paragraphs: [
          'The first seven tools run on the node. The rest work on the run form while that page is open in front of you; the assistant fills it in, and only you submit it.',
        ],
        table: {
          columns: ['What it does', 'Tool', 'Ask for example'],
          rows: [
            ['Lists the quick-run runtimes with their images and starter templates', '`list_runtimes`', 'Which runtimes can I run a script in?'],
            ['Stages a Python, Deno or Bash script into a bucket and submits it as a run', '`run_script`', 'Run this Python script against the reef bucket.'],
            ['Submits a full run: image, command, environment, resources, inputs, outputs and workspace', '`submit_job`', 'Run the fastqc image on reads.fastq and capture /out.'],
            ['Reads one of your runs: state, attempts, timestamps, progress, result and the log tails', '`get_job`', 'What happened to my last run?'],
            ['Lists the files one run wrote, each with its exact version', '`list_job_outputs`', 'Which files did the last run write?'],
            ['Lists your runs on this node, newest first, filtered by group or state', '`list_jobs`', 'Show my failed runs.'],
            ['Asks to cancel one of your runs', '`cancel_job`', 'Cancel the counts run.'],
            ['Reads the open run form: name, group, executor, script, inputs, outputs and placement', '`read_run_form`', 'What is in this run so far?'],
            ['Sets the run name, its description or its owning group', '`set_run_field`', 'Call this run Reef counts.'],
            ['Sets what runs: the python-uv, deno or bash runtime, or a custom image with its command', '`set_run_executor`', 'Use the python-uv runtime.'],
            ['Replaces the text of the script the run executes', '`set_run_script`', 'Write a script that counts the reads per sample.'],
            ['Stages a stored file as an input of the run', '`add_run_input`', 'Take reads.fastq from the reef bucket as input.'],
            ['Captures a container path after the run, as one file or a whole folder', '`capture_run_output`', 'Keep everything the run writes to /out.'],
            ['Sets what the node must offer the run, such as cores and memory', '`set_run_resources`', 'Give it four cores and 8 GiB.'],
            ['Sets where the run may execute: the realm, this computer, a pinned node or an executor', '`set_run_placement`', 'Run it on this computer.'],
            ['Puts the run form back as it was before the last change a tool applied', '`undo_run_change`', 'Undo that.'],
          ],
        },
      },
      {
        title: 'Show results as cards',
        icon: 'Gauge',
        paragraphs: [
          'Answers are drawn as cards instead of long text. The assistant picks the card that fits the question, and the card carries the facts, so the words beside it stay short. Cards belong to the chat: they are still there when you come back to it, and a file card reads its file again when the chat is reopened.',
          'What the assistant writes beside the cards has the look of the portal too: steps with their numbers, facts with their labels, notes, tables and code with a copy button. A dataset, run, bucket, file, group or workflow it links carries the icon of its kind and opens in the portal.',
          'Charts, tables, listings, code, comparisons, pictures and diagrams open large from the button in their header. There a chart also reads as a table, and is copied or saved as PNG, SVG or CSV. Point at a chart, or press the arrow keys, to read its values; press a name in its legend to switch it off.',
        ],
        table: {
          columns: ['What it shows', 'Tool', 'Ask for example'],
          rows: [
            ['Things of the portal as rows, such as runs, datasets, buckets, files or people; each row opens its page and shows its state', '`show_list`', 'What ran lately?'],
            ['A table; press a heading to sort, find a word, turn the pages, and copy or save it as CSV. A narrow card shows the columns that fit', '`show_table`', 'Show the files of the reef bucket as a table.'],
            ['A chart of numbers a tool returned: bars, stacked bars, lines, areas, points or the shares of a whole', '`show_chart`', 'Chart the storage per group.'],
            ['A row of labeled numbers', '`show_stats`', 'Give me the key numbers of this run.'],
            ['Dated steps in order: a run from submission to result, a version history, or a sync', '`show_timeline`', 'Show the timeline of my last run.'],
            ['A script, query or configuration, highlighted and read-only, with a copy button', '`show_code`', 'Show the script of that run.'],
            ['Two texts compared line by line, such as two versions of one file, with the changed words marked', '`show_diff`', 'Compare the two versions of config.yaml.'],
            ['Next steps that open a place of the portal with its fields filled in, such as a notebook or the run form', '`recommend_actions`', 'What should I do next with these files?'],
            ['A bucket or folder listing as a tree, with every file a link', '`show_tree`', 'Draw the survey bucket as a tree.'],
            ['One stored file as a card: where it lives, its size, type, version and node', '`show_object`', 'Where does report.html live?'],
            ['The file itself: an image, or the text of a JSON, CSV, Markdown or plain text file; a download row for anything else. The bytes are read in your browser and never sent to the model', '`show_artifact`', 'Show the plot the run produced.'],
            ['One figure out of a stored HTML report, such as a FastQC plot', '`show_html_figure`', 'Show the per base quality plot from the FastQC report.'],
            ['A run with its steps, times and results; it keeps updating while the run is followed', '`show_job`', 'Show the state of my run.'],
            ['A dataset as its RO-Crate: the root, the parts below it and the profile it declares', '`show_crate`', 'Show the coral dataset as an RO-Crate.'],
            ['A Mermaid diagram the assistant writes in its answer, such as the steps of a workflow', 'Mermaid text', 'Draw how my workflow fits together.'],
          ],
        },
      },
      {
        title: 'Datasets and profiles',
        icon: 'FileJson',
        paragraphs: [
          'The first nine tools read and write metadata on the node. The rest work on the draft while the [dataset editor](concept:datasets) or the profile builder is open; the assistant edits what is in front of you, and only you save it.',
        ],
        table: {
          columns: ['What it does', 'Tool', 'Ask for example'],
          rows: [
            ['Lists the profiles you may read', '`list_profiles`', 'Which profiles exist in this realm?'],
            ['Reads one profile with every SHACL rule it carries', '`get_profile`', 'What does the survey profile require?'],
            ['Searches dataset metadata by text, by declared profile and by group', '`search_datasets`', 'Find datasets about coral bleaching.'],
            ['Reads one dataset\'s RO-Crate', '`get_dataset`', 'Open the reef survey dataset.'],
            ['Checks an RO-Crate against the structural and profile rules without storing it', '`validate_dataset`', 'Does this dataset pass the survey profile?'],
            ['Creates a dataset from an RO-Crate; asks you first', '`create_dataset`', 'Create a dataset for these files in my group.'],
            ['Replaces a dataset\'s whole RO-Crate, or changes its visibility; asks you first', '`replace_dataset`', 'Make the reef dataset public.'],
            ['Runs a read-only SPARQL SELECT or ASK query over the metadata you can see', '`sparql_query`', 'Which datasets name Jane Doe as author?'],
            ['Finds the documents that reference an IRI, such as every dataset conforming to a profile', '`find_references`', 'Which datasets conform to the survey profile?'],
            ['Reads one entity of the open draft', '`read_entity`', 'What does the root entity say?'],
            ['Changes one entity of the draft: sets or appends properties', '`edit_entity`', 'Set the license to CC BY 4.0.'],
            ['Adds an entity to the draft, or answers the one that already has that type', '`create_entity`', 'Add the university as an organization.'],
            ['Renames an entity and every reference to it', '`rename_entity`', 'Rename #person-1 to #jane-doe.'],
            ['Removes an entity with every reference to it; asks you first', '`delete_entity`', 'Remove the second author from the draft.'],
            ['Summarizes the draft: name, profile, entity counts and the types present', '`crate_summary`', 'Summarize what is in my draft.'],
            ['Lists the data entities the draft points at', '`list_parts`', 'Which files does the draft include?'],
            ['Runs the same check the Save button runs', '`validate`', 'Check my draft before I save.'],
            ['Declares a profile on the draft and seeds the rows it requires', '`apply_profile`', 'Apply the survey profile to this draft.'],
            ['Adds a Person from an ORCID identifier', '`import_person_orcid`', 'Add the author with ORCID 0000-0002-1825-0097.'],
            ['Adds an Organization from a ROR identifier', '`import_organization_ror`', 'Add the university from its ROR id.'],
            ['Reads the open profile: name, license, group and every entity rule', '`read_profile_form`', 'What does this profile require so far?'],
            ['Sets the profile\'s name, description, version, license, group or visibility', '`set_profile_basics`', 'Name this profile Reef Survey 2026.'],
            ['Adds a rule for an entity type the profile describes', '`add_profile_entity`', 'Require a Person for every dataset.'],
            ['Adds one property rule to an entity of the profile', '`add_profile_property`', 'Require a license on the root.'],
            ['Removes one property rule; a rule the RO-Crate baseline owns stays', '`remove_profile_property`', 'Drop the keywords rule.'],
            ['Removes an entity rule; a rule the RO-Crate baseline owns stays', '`remove_profile_entity`', 'Remove the Organization rule.'],
            ['Finds the schema.org and Dublin Core terms that fit a property or an entity type', '`search_profile_terms`', 'Which term fits a sampling date?'],
            ['Puts the profile form back as it was before the last change', '`undo_profile_change`', 'Undo that.'],
          ],
        },
      },
      {
        title: 'Web search',
        icon: 'Globe',
        paragraphs: [
          'The provider runs the search itself, so the portal sends no request of its own. Claude and the OpenAI Responses API offer it; a compatible endpoint gets it when its model reports the capability or the provider settings say on, and an endpoint that refuses it is remembered, with a note in the chat. Turn it on or off with Web search in the chat settings. The pages an answer drew on are listed under it.',
        ],
        table: {
          columns: ['What it does', 'Tool', 'Ask for example'],
          rows: [
            ['Searches the web through the provider and cites the pages the answer drew on', '`web_search`', 'What is the latest FastQC release?'],
          ],
        },
      },
      {
        title: 'Background updates',
        icon: 'Clock',
        paragraphs: [
          'A watch keeps going while the chat is closed and while you work elsewhere. When the run or the sync settles, the update lands in that chat as a folded row and the assistant carries on from it; the assistant button counts the update until you open the chat.',
        ],
        table: {
          columns: ['What it does', 'Tool', 'Ask for example'],
          rows: [
            ['Follows a run or a bucket sync in the background and continues the chat on its own once it settles', '`watch_progress`', 'Watch this run and tell me when it is done.'],
          ],
        },
      },
      {
        title: 'Connect an MCP client',
        icon: 'Plug',
        paragraphs: [
          'The client authenticates with a [session](concept:glossary#session) token of its own, so revoking it never signs you out of the portal.',
        ],
        steps: [
          'Copy the [MCP](concept:glossary#mcp) endpoint of this node.',
          'Pick the client, for example Claude Code.',
          'Create a labeled client session and copy the token; it is shown once.',
          'Find and revoke the session later in [Settings](page:settings), on the Access tab.',
        ],
        image: {
          src: '/docs/v1/assistant-providers.jpg',
          alt: 'Assistant settings with the Connect an MCP client card and the MCP endpoint',
          caption: 'The MCP endpoint of this node, to copy into an external client.',
        },
      },
    ],
  },
  {
    slug: 'datasets',
    kind: 'Concept',
    title: 'Data, metadata, and datasets',
    summary: 'Your files, the description of them, and the bundle that keeps both together.',
    sections: [
      {
        title: 'Start with your files',
        icon: 'Files',
        paragraphs: [
          'Data means the files your work produces: the measurements, images, sequences, spreadsheets, and readings themselves.',
          'Metadata is the description of that data: what it is, who made it, when, with which instruments and methods, under which license, and who contributed.',
          'A dataset is both together: a collection of data and its metadata, bundled as one unit. Because the two travel as a whole, the description cannot drift away from the files it describes.',
        ],
      },
      {
        title: 'The bundle is an RO-Crate',
        icon: 'FileJson2',
        paragraphs: [
          'Aruna packages every dataset as an [RO-Crate](https://www.researchobject.org/ro-crate/), an open standard for bundling data with its description. You never have to touch the format; the editor writes it for you.',
          'Because the format is a standard, you can export a dataset, share it, and import it elsewhere with its description intact.',
        ],
      },
      {
        title: 'From description to answers',
        icon: 'Waypoints',
        paragraphs: [
          'Inside the bundle, every statement links to the thing it describes: a file to the instrument that produced it, the instrument to its operator, the whole dataset to its license. Together those links form a graph of connected information.',
          'The graph is what makes the catalog useful. You can ask questions across every dataset at once and trust the answers, and the portal can check a description against a [Profile](concept:profiles-conformance) instead of leaving completeness to the eye.',
          'The query language behind those questions is [SPARQL](https://www.w3.org/TR/sparql11-overview/); the [Datasets](page:datasets) view carries a workbench for it when you are ready.',
        ],
      },
      {
        title: 'One catalog, four types',
        icon: 'Tags',
        paragraphs: ['Every entry in the catalog is a dataset; its type decides how it is shown. The type shows as a pill beside the title, and the [Datasets](page:datasets) view filters by it.'],
        bullets: [
          'Dataset is the default type: data described and bundled as above.',
          'Workflow run: a dataset conforming to the Workflow Run Crate profile. It records a workflow and what it ran.',
          'Process run: a dataset conforming to the Process Run Crate profile. It records a single computation, such as a run.',
          'Profile: a dataset whose root declares the Profile type. It defines requirements for other datasets.',
          'The type changes presentation only; none of the four is a separate storage system.',
        ],
      },
      {
        title: 'The dataset page',
        icon: 'LayoutDashboard',
        paragraphs: [
          'Under the title stand the type and the authors, or the outcome of the run that made the dataset. Beside it sit Watch and Edit, or Results for a run record. More holds Cite, Share, the exports, Publish to repository and Import.',
        ],
        bullets: [
          'Overview: About with the facts, keywords and identifiers, then People and organizations, Runs, Files, Related items as a List or a Graph, Links and Record.',
          'Provenance: where the files came from, step by step. Earlier steps are marked Upstream, and Full graph reads every step you are allowed to see.',
          'History: the versions of the dataset, when the node keeps them.',
          'JSON-LD: the RO-Crate metadata as stored.',
        ],
      },
      {
        title: 'Description and data are separate',
        icon: 'Split',
        paragraphs: [
          'The dataset holds the description. The file bytes live in [buckets](concept:data-and-deletion) or external locations, and editing or deleting the dataset never silently touches them.',
          'Files pushed with Git go to the dataset\'s storage location, shown under Details on the dataset page. See [Work with a dataset in Git](concept:dataset-git).',
        ],
      },
      {
        title: 'Create or import',
        icon: 'CirclePlus',
        bullets: [
          'New dataset starts a new portal-authored RO-Crate and lets you choose its owning [group](concept:realm-nodes-groups) and an optional Profile.',
          'Import accepts an existing RO-Crate archive or a repository record and creates a new dataset from it.',
          'These are separate intents. Import does not overwrite an existing dataset unless an explicit replacement workflow says so.',
        ],
      },
      {
        title: 'RO-Crate version compatibility',
        icon: 'History',
        bullets: [
          'RO-Crate 1.2 and 1.3 are supported for import, validation, and round-trip export.',
          'New portal-authored datasets currently emit RO-Crate 1.2. Importing and exporting an existing 1.3 archive preserves its declared version.',
          'RO-Crate 1.1 remains supported for reading.',
        ],
      },
    ],
  },
  {
    slug: 'realm-nodes-groups',
    kind: 'Concept',
    title: 'Groups, nodes, and the realm',
    summary: 'Who owns your work, which server answers you, and how copies spread.',
    sections: [
      {
        title: 'Groups own your work',
        icon: 'Users',
        paragraphs: [
          'Everything you create belongs to a group: every [dataset](concept:datasets), bucket, and run. A group carries ownership, [roles](concept:glossary#role), [quota](concept:glossary#quota), and configured storage behavior; the [Groups](page:groups) view manages all of it.',
          '[Membership](concept:glossary#membership) connects you to roles inside a group, and the node evaluates the resulting permissions on every protected action. Your role, not your account, decides what you may do.',
        ],
      },
      {
        title: 'Nodes and the realm',
        icon: 'Globe',
        paragraphs: [
          'A node is one Aruna server: the REST and S3 authority your browser talks to, and the scope of local storage and placement reports.',
          'Nodes join into a realm. The realm scopes visibility and membership and adds the realm-wide aggregates on the dashboard. The [Status](page:status) view shows the realm, its locations, and every node.',
        ],
        image: {
          src: '/docs/v1/status.jpg',
          alt: 'Status view with the realm figures and the node map',
          caption: 'The Status view: realm figures on top, then a map of every node and its connections.',
        },
      },
      {
        title: 'Replication is not a unique total',
        icon: 'Copy',
        paragraphs: [
          'A dataset can be held by several nodes at once; each copy is a replica. Holder counts include replicas, so summing nodes can exceed the number of unique datasets.',
          'A default replica count in [record placement](concept:glossary#record-placement) is a target, not proof of current copies, and an unset default can mean all eligible nodes.',
        ],
      },
      {
        title: 'Read scope badges before acting',
        icon: 'Eye',
        paragraphs: [
          'Realm, node, and group badges name the authority an action uses. Switching one changes the context you act in, not just a display filter.',
        ],
      },
    ],
  },
  {
    slug: 'data-and-deletion',
    kind: 'Concept',
    title: 'Data, buckets, and deletion',
    summary: 'Where file bytes live, what a dataset references, and what each kind of delete touches.',
    sections: [
      {
        title: 'Buckets hold the bytes',
        icon: 'Package',
        paragraphs: [
          '[Files](concept:glossary#file) live in buckets, served over S3 by a [node](concept:realm-nodes-groups) and browsed in the [Data](page:buckets) view.',
          'A [dataset](concept:datasets) references file identities or locations; it never owns the stored bytes, and one content identity can have several replicas.',
          'Deletion checks warn about visible references and about removing the last resolvable location. Warnings inform; storage permissions decide.',
        ],
      },
      {
        title: 'Delete is recoverable',
        icon: 'Trash2',
        bullets: [
          'Delete writes a [delete marker](concept:glossary#delete-marker): the file leaves the listing and every earlier version stays.',
          'Include deleted in the filter menu of a bucket\'s file list lists the files whose newest version is a delete marker.',
          'Restore removes that marker, so the newest earlier version is the current one again.',
          'A delete marker frees no storage: the data keeps using your quota until it is deleted permanently.',
          'Deleting a dataset removes its description, never the stored files it references.',
        ],
      },
      {
        title: 'Every write keeps a version',
        icon: 'History',
        paragraphs: [
          'Versioning is always on. The Versions tab of a file lists every version and delete marker the connected node holds for it, newest first, with the current one marked.',
          'Make current copies an older version back onto the file. That creates a new version, and the old one keeps using its bytes until it is deleted permanently.',
          'Delete this version removes exactly one version on this node and frees its bytes. Nothing brings it back.',
        ],
      },
      {
        title: 'What the reference check covers',
        icon: 'Search',
        bullets: [
          'Before a delete, the node asks every reachable [node](concept:realm-nodes-groups#nodes-and-the-realm) of the realm which datasets reference the target, under each identifier form the content is known by: its main content w3id and the legacy S3 and path-style addresses of the same bytes.',
          'A form no node can resolve is reported as not queried. A reference recorded only under that form stays invisible to the check.',
          'Index current means a node has finished indexing what it holds. A pending, mixed, or failed index can miss a reference that already exists.',
          'A node that does not answer, a truncated page, or a partial realm view leaves the coverage incomplete. The dialog says so, and an empty result is then not proof that no dataset references the target.',
          'The check informs the decision; storage permissions decide whether the delete is allowed.',
          'Referenced by on a file, on its dataset page or in its file details, runs the same check and lists the referencing datasets. The Complete or Partial badge opens the coverage details.',
        ],
      },
      {
        title: 'Public access',
        icon: 'Globe',
        bullets: [
          'Public access is a group [role](concept:glossary#role) named public with the public flag: read rules on files, folders or a whole bucket that apply to everyone, signed in or not. The node rejects any other level on a public role.',
          'Group admins grant or remove it in the Data view (Make public in the selection bar or in the menu of a row, or the details of a file or folder) and on the Access tab of the bucket settings, which lists every public rule of the bucket.',
          'A folder rule covers everything below it, so a file under a public folder stays public until that folder rule is removed.',
        ],
      },
      {
        title: 'Delete permanently is separate',
        icon: 'Eraser',
        paragraphs: [
          'Delete permanently removes every version and delete marker of a file, folder or bucket on the node you are connected to, aborts its open uploads, and reports what it committed. Nothing brings them back, and a node that holds its own copy keeps it.',
          'Delete bucket sits at the bottom of the Overview tab of the bucket settings, and beside each bucket in the bucket list. It also settles the sync relationships that point at the bucket, proves the bucket is empty, and only then removes it.',
          'Everything destructive starts in the same dialog: it names the target and the node, shows what the target contains, and asks you to type the name for a folder or a bucket.',
        ],
      },
    ],
  },
  {
    slug: 'profiles-conformance',
    kind: 'Concept',
    title: 'Profiles and conformance',
    summary: 'What a Profile requires from a dataset, and which validation check has the final word.',
    sections: [
      {
        title: 'Profiles define minimum requirements',
        icon: 'ListChecks',
        paragraphs: [
          'A Profile lists the fields and entities expected for a kind of [dataset](concept:datasets): a checklist of what a complete description contains. Extra metadata stays valid unless a closed SHACL constraint forbids it.',
          'The rules behind a Profile are written in [SHACL](https://www.w3.org/TR/shacl/), and each registered Profile on the [Profiles](page:profiles) page offers its shapes for download.',
          'A conformsTo reference is a claim, not proof of validation.',
        ],
        image: {
          src: '/docs/v1/profiles.jpg',
          alt: 'Profiles view showing the Process Run Crate profile with its required properties',
          caption: 'Each registered profile shows its required properties, suggested keywords, and downloadable SHACL shapes.',
        },
      },
      {
        title: 'Validation authority',
        icon: 'ListChecks',
        bullets: [
          'The editor preview checks drafts early; it advises and never blocks the form.',
          'The [node](concept:realm-nodes-groups) validates the exact saved dataset against the exact Profile revision it declares before accepting a tagged write.',
          'An unavailable or still-preparing Profile fails closed for tagged writes: retry, or save unprofiled.',
          'External Profile references, and group-only Profiles of another group, stay readable but cannot be enforced as write tags; see [Visibility and registration](concept:build-a-profile#visibility-and-registration).',
        ],
      },
      {
        title: 'Changing Profile',
        icon: 'RefreshCw',
        paragraphs: [
          'Switching a saved dataset to another Profile must pass authoritative validation. Unmatched metadata is kept for review, never dropped silently.',
        ],
      },
    ],
  },
  {
    slug: 'identifiers',
    kind: 'Concept',
    title: 'Identifiers and w3id PIDs',
    summary: 'The permanent identifier every dataset gets, and the identifiers you bring yourself.',
    sections: [
      {
        title: 'One automatic primary w3id',
        icon: 'Fingerprint',
        paragraphs: [
          'Every persisted [dataset](concept:datasets) gets exactly one conceptual w3id: a permanent web address that keeps resolving as things move. A [Profile](concept:profiles-conformance) uses https://w3id.org/aruna/profile/{id} instead of a duplicate general id.',
          'Minting can continue after the write is accepted, and every PID state stays visible. Deletion keeps a resolvable tombstone, and owners cannot withdraw the primary PID.',
        ],
      },
      {
        title: 'External identifiers are metadata',
        icon: 'Link2',
        paragraphs: [
          'A DOI, accession, or local code you already have is ordinary metadata in the dataset; entering it requests nothing from any registry. Extra PID providers appear only when one is configured.',
        ],
      },
      {
        title: 'File identities',
        icon: 'Hash',
        paragraphs: [
          'Aruna-held bytes get a content-addressed https://w3id.org/aruna/data/{blake3-hex} derived from the bytes themselves. It is the `@id` of the data file entry, and contentUrl records the S3 path s3://{bucket}/{key}. The same content always has the same address. Imported external content keeps its source identity.',
          'Older entries may carry an address that names the node, bucket, key and version instead. The portal still reads them and links to the file.',
        ],
      },
    ],
  },
  {
    slug: 'storage-access',
    kind: 'Concept',
    title: 'Sessions, keys, and storage backends',
    summary: 'Three S3 mechanisms with different owners, lifetimes, and uses.',
    sections: [
      {
        title: 'Portal S3 session',
        icon: 'Clock',
        paragraphs: [
          'Browsing the [Data](page:buckets) view uses a short-lived SigV4 session for one selected [group](concept:realm-nodes-groups): held in memory only, valid for at most one hour or the remaining sign-in lifetime, and refreshed shortly before expiry.',
          'A session is issued by one node and works only there. Sign-out, account change, or API change clears it.',
        ],
      },
      {
        title: 'S3 access key',
        icon: 'KeyRound',
        paragraphs: [
          'An optional long-lived key pair for S3 clients outside the portal, created under [Settings](page:settings). The secret is shown once, is never stored by the portal, and stays local to the issuing node.',
          'The same key authenticates the GA4GH TES facade over HTTP Basic. It never authenticates the REST API: that takes a bearer token, issued and revoked as a session.',
        ],
      },
      {
        title: 'External storage backend',
        icon: 'HardDrive',
        paragraphs: [
          'Group configuration, not a browser credential: an admin registers an S3-compatible endpoint, and group or bucket rules send new uploads there. Writers inherit the backend but never see the secret; see [Storage backend](concept:where-data-lives#storage-backend).',
        ],
      },
    ],
  },
  {
    slug: 'states-and-retry',
    kind: 'Concept',
    title: 'Completion states and retry',
    summary: 'What Accepted, Preparing, Complete, Partial, Unknown, and Unavailable actually promise.',
    sections: [
      {
        title: 'State meanings',
        icon: 'Gauge',
        paragraphs: [
          'Aruna runs on several [nodes](concept:realm-nodes-groups), so an answer can be settled on one node while another is still catching up. Each state names exactly what has been established so far.',
        ],
        bullets: [
          'Accepted: durably written, downstream readiness not yet established.',
          'Preparing: a bounded convergence or read retry is in progress.',
          'Complete: the requested scope answered without known omissions.',
          'Partial: some nodes, partitions, or items failed or were not queried.',
          'Unknown: the available state cannot prove absence or completion.',
          'Unavailable: the authority could not answer; distinct from empty or not found.',
        ],
      },
      {
        title: 'Retry without inventing an outcome',
        icon: 'RefreshCw',
        paragraphs: [
          'Retry rechecks or resumes safely repeatable work. A timed-out read after Accepted does not mean the write failed, and the portal never auto-replays an uncertain mutation, because the first attempt may already have committed.',
        ],
      },
    ],
  },
  {
    slug: 'data-to-compute',
    kind: 'Concept',
    title: 'Data-to-compute and compute-to-data',
    summary: 'How runs are placed, what the verdict means, and how inputs and outputs are named.',
    sections: [
      {
        title: 'How placement is decided',
        icon: 'Route',
        paragraphs: [
          'A run executes next to its data when possible and moves data to the compute when it must. The placement record tells you which happened, and why.',
          'Every [node](concept:realm-nodes-groups) holding a request family plans it independently: one round screens all executor advertisements in the realm and stores its choice only after the last page.',
          'The plan carries a transfer estimate from configured link bandwidths; it is not a measurement of moved bytes.',
        ],
        bullets: [
          'Ranked alternatives: the other acceptable targets, capped at 8 per round.',
          'Rejected candidates: refused targets with a recorded reason, capped at 32.',
          'Omitted: rejections dropped by the cap; non-zero means the record is incomplete.',
          'A plan stays with the node that made it; a node without one reports no placement, which is not "unplanned".',
        ],
      },
      {
        title: 'What the verdict means',
        icon: 'Scale',
        bullets: [
          'Compute-to-data: every input already had a usable copy on the chosen node; expected transfer zero.',
          'Data-to-compute: at least one input had to move to the chosen node first.',
          'Not placed: the responding node stored no plan of its own; absence of local evidence only.',
          'The verdict describes the plan, never the measured outcome.',
        ],
      },
      {
        title: 'Input modes',
        icon: 'Import',
        bullets: [
          'Snapshot: copied as it was at run start; later writes never affect the run.',
          'Floating: resolved at run time; sees whatever is current, cannot name a version.',
          'Exact: pins one specific version id.',
          'GA4GH tasks carry no mode; the serving node derives one and never pins a version.',
        ],
      },
      {
        title: 'Outputs are exact versions',
        icon: 'FileJson',
        paragraphs: [
          'Outputs go to the buckets the run names, never to a bucket the run created for itself.',
          'Each output names the exact version one execution wrote, that execution, and the owning node-local S3 endpoint. Reading the key without the version id answers whatever is current instead.',
          'The owner endpoint can be unknown while version and execution stay exact; the portal says so rather than dropping the output.',
        ],
      },
      {
        title: 'Replicating data ahead of compute',
        icon: 'Copy',
        paragraphs: [
          'The storage locations view shows which nodes hold a copy. Requesting a copy elsewhere needs WRITE and is accepted as a queued request. A [replica](concept:realm-nodes-groups) on an executor node makes compute-to-data possible; the planner still decides.',
        ],
      },
      {
        title: 'Placement policies and record placement',
        icon: 'MapPin',
        bullets: [
          'A [placement policy](concept:where-data-lives#placement-policies) lists where a copy may be stored. It allows or refuses a copy and never creates one.',
          'A policy is immutable: changing a definition publishes a new policy id. The planner only reads inputs from copies a policy allows.',
          'Record placement is a separate machine: it decides which nodes hold dataset records and run families, never where files are stored.',
        ],
      },
    ],
  },
  {
    slug: 'storage-features',
    kind: 'Guide',
    title: 'Choose storage',
    summary: 'References, copies, syncs, storing a bucket on more nodes, storage rules and placement rules: what each one is for.',
    sections: [
      {
        title: 'The short answer',
        icon: 'Route',
        paragraphs: [
          'Storing a bucket on more nodes gives you one bucket with copies. A sync gives you two buckets. A reference is a pointer without a copy.',
          'The table lists every way to put data in a bucket or keep it somewhere. The sections below start from what you need.',
        ],
      },
      {
        title: 'The features',
        icon: 'ListChecks',
        table: {
          columns: ['Feature', 'What it does', 'Why it exists', 'When to use it'],
          rows: [
            ['Reference (external source or another bucket)', 'A file points to data elsewhere. Nothing is copied. The bytes are fetched when someone reads.', 'Build a bucket from data that already lives elsewhere without paying twice.', 'Large public data, files of another bucket that are only used.'],
            ['Copy in (import a snapshot, copy a file)', 'The bytes are copied into the bucket as a version of its own.', 'Independence from the source.', 'Inputs that must stay reproducible, archiving.'],
            ['Import storage in place (linked storage backend)', 'Registers files that are already in a storage backend of the group, without copying.', 'Bring existing storage into Aruna without moving it.', 'Existing S3 storage or folders with lab data.'],
            ['Offered folder (desktop)', 'A local folder on a device becomes a read-only bucket of references.', 'Share data from your own computer without uploading.', 'Device data that should stay on the device.'],
            ['Sync between buckets', 'Bucket B follows bucket A: once, continuously or as references, and optionally deletions.', 'Two separate buckets with their own owner, name, rights or settings.', 'A curated public bucket fed from a private one, another group, other storage or encryption.'],
            ['Bucket stored on more nodes', 'One bucket with the same name on several nodes. One node writes each part of the key space. Copies, splitting, and copy or cache on use are choices.', 'Data larger than one node, or one bucket in several locations with the load spread.', 'bakrep, RefSeq, SPIRE under load, a two-node replica.'],
            ['Storage rules on a node (routing, storage move)', 'Chooses which storage backend on one node receives a bucket or folder, and moves existing copies.', 'Storage tiers on one node.', 'Raw data to archive storage, working data to fast storage.'],
            ['Placement rules (placement policies)', 'A list of where copies may be stored. They never create copies.', 'Compliance.', 'Data that must not leave a site.'],
            ['Copies of single versions on other nodes', 'Extra copies of single versions of the same bucket on other nodes.', 'Closeness to compute, single important files.', 'Automatic for job inputs. Use Edit rules for this file.'],
            ['Dataset (metadata, hasPart)', 'Describes a collection of files, folders, buckets and datasets. It has no storage effect.', 'Compose by meaning, publish and cite.', 'Describing and publishing what belongs together.'],
            ['Offline files (desktop)', 'Device-local copies for offline work.', 'Work without a connection.', 'A laptop on the road.'],
          ],
        },
      },
      {
        title: 'I want to describe or publish data that belongs together',
        icon: 'Tags',
        paragraphs: [
          'Use a [dataset](concept:datasets). This is not a storage question: a dataset describes what belongs together and has no effect on where bytes are stored.',
        ],
      },
      {
        title: 'The data is already somewhere else',
        icon: 'Link2',
        bullets: [
          'You only want to use it: add a reference. Nothing is copied, and the bytes are fetched when someone reads.',
          'It must stay readable when the source changes or disappears: copy it in.',
          'It is in our own storage: import it in place.',
          'It is on your computer: offer the folder from the desktop app.',
        ],
      },
      {
        title: 'The same bucket should be on several nodes, or it is too large for one node',
        icon: 'Server',
        paragraphs: [
          'Store the bucket on more nodes. You choose this when you create the bucket. It stays one bucket with one name, and the nodes keep copies, split the files, or fetch them when they are read.',
          'Do not copy a whole bucket to another node by hand. Whole-bucket copies on other nodes are a bucket stored on more nodes.',
        ],
      },
      {
        title: 'I need a separate second bucket that follows the first',
        icon: 'ArrowLeftRight',
        paragraphs: [
          'Use a [sync](concept:where-data-lives#syncs): a second bucket follows this one. Choose it when the second bucket needs other rights, another owner, other storage or encryption, or when it is a curated public copy.',
        ],
      },
      {
        title: 'Same node, fast or archive storage',
        icon: 'HardDrive',
        paragraphs: [
          'Use [storage rules](concept:where-data-lives#storage-backend) on the node. They choose which storage backend receives a bucket or a folder, and they can move existing copies.',
        ],
      },
      {
        title: 'Data must not leave a site',
        icon: 'MapPinCheck',
        paragraphs: [
          'Use [placement rules](concept:where-data-lives#placement-policies). They list where copies may be stored. They allow or refuse a copy and never create one.',
        ],
      },
    ],
  },
  glossaryTopic,
]

export function docsTopicBySlug(slug: string): DocsTopic | undefined {
  return docsTopics.find((topic) => topic.slug === slug)
}
