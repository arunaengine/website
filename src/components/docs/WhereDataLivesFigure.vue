<script setup lang="ts">
// The "Where your data lives" figure, drawn inline so it takes the page theme:
// text is currentColor under the foreground classes, strokes and markers use
// the brand palette, and nothing paints a background. A phone gets its own tall drawing.
</script>

<template>
  <div>
    <svg
      viewBox="0 0 760 330"
      role="img"
      aria-label="An upload goes through a storage backend to a copy, a placement policy allows or refuses that copy, and a bucket sync writes a second bucket on another node"
      class="h-auto w-full font-sans max-sm:hidden"
    >
      <title>How an upload becomes copies</title>
      <!-- Marker contents inherit from the marker's own ancestors, so each colour has its own group. -->
      <g class="text-primary">
        <defs>
          <marker id="wdl-arrow-primary" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
          </marker>
        </defs>
      </g>
      <g class="text-tone-navy">
        <defs>
          <marker id="wdl-arrow-tagline" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
          </marker>
        </defs>
      </g>
      <g class="text-tone-sky">
        <defs>
          <marker id="wdl-arrow-sky" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
          </marker>
        </defs>
      </g>

      <g fill="currentColor" class="text-foreground">
        <text x="32" y="34" font-size="15" font-weight="600">One node: an upload becomes a copy</text>

        <rect x="32" y="58" width="150" height="58" rx="10" class="fill-tone-royal-ground stroke-mark-royal" stroke-width="1.5" />
        <text x="107" y="83" font-size="13" font-weight="600" text-anchor="middle">Bucket</text>
        <text x="107" y="101" font-size="11" text-anchor="middle" class="text-muted-foreground">an upload arrives</text>

        <line x1="190" y1="87" x2="248" y2="87" class="stroke-mark-royal" stroke-width="1.5" marker-end="url(#wdl-arrow-primary)" />

        <rect x="256" y="58" width="176" height="58" rx="10" class="fill-tone-royal-ground stroke-mark-royal" stroke-width="1.5" />
        <text x="344" y="83" font-size="13" font-weight="600" text-anchor="middle">Storage backend</text>
        <text x="344" y="101" font-size="11" text-anchor="middle" class="text-muted-foreground">on this node</text>

        <line x1="440" y1="87" x2="498" y2="87" class="stroke-mark-royal" stroke-width="1.5" marker-end="url(#wdl-arrow-primary)" />

        <rect x="506" y="58" width="222" height="58" rx="10" class="fill-tone-sky-ground stroke-mark-sky" stroke-width="1.5" />
        <text x="617" y="83" font-size="13" font-weight="600" text-anchor="middle">Copy, in Storage locations</text>
        <text x="617" y="101" font-size="11" text-anchor="middle" class="text-muted-foreground">state present, pending or unreachable</text>

        <line x1="344" y1="152" x2="344" y2="124" class="stroke-mark-navy" stroke-width="1.5" stroke-dasharray="4 4" marker-end="url(#wdl-arrow-tagline)" />
        <rect x="204" y="152" width="280" height="50" rx="10" fill="none" class="stroke-mark-navy" stroke-width="1.5" stroke-dasharray="4 4" />
        <text x="344" y="172" font-size="12" font-weight="600" text-anchor="middle">Placement policy</text>
        <text x="344" y="190" font-size="11" text-anchor="middle" class="text-muted-foreground">allows or refuses; it never adds a copy</text>

        <text x="32" y="248" font-size="15" font-weight="600">Two buckets: a sync writes a second one</text>

        <rect x="32" y="266" width="176" height="46" rx="10" class="fill-tone-royal-ground stroke-mark-royal" stroke-width="1.5" />
        <text x="120" y="294" font-size="13" font-weight="600" text-anchor="middle">Bucket A</text>

        <line x1="216" y1="289" x2="322" y2="289" class="stroke-mark-sky" stroke-width="1.5" marker-end="url(#wdl-arrow-sky)" />
        <text x="269" y="281" font-size="11" text-anchor="middle" class="text-tone-sky">sync</text>

        <rect x="330" y="266" width="398" height="46" rx="10" class="fill-tone-sky-ground stroke-mark-sky" stroke-width="1.5" />
        <text x="529" y="288" font-size="13" font-weight="600" text-anchor="middle">Bucket B on another node</text>
        <text x="529" y="304" font-size="11" text-anchor="middle" class="text-muted-foreground">the target owns its copy and serves it under its own name</text>
      </g>
    </svg>

    <svg
      viewBox="0 0 320 560"
      role="img"
      aria-label="An upload goes through a storage backend to a copy, a placement policy allows or refuses that copy, and a bucket sync writes a second bucket on another node"
      class="mx-auto h-auto w-full max-w-sm font-sans sm:hidden"
    >
      <defs>
        <marker id="wdl-tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 2 1 L 8 5 L 2 9" fill="none" stroke="context-stroke" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </marker>
      </defs>
      <g fill="currentColor" text-anchor="middle" class="text-foreground">
        <text x="16" y="28" font-size="14" font-weight="600" text-anchor="start">One node: an upload becomes a copy</text>

        <rect x="16" y="46" width="146" height="54" rx="10" class="fill-tone-royal-ground stroke-mark-royal" stroke-width="1.5" />
        <text x="89" y="70" font-size="13" font-weight="600">Bucket</text>
        <text x="89" y="87" font-size="11" class="text-muted-foreground">an upload arrives</text>
        <line x1="89" y1="104" x2="89" y2="134" class="stroke-mark-royal" stroke-width="1.5" marker-end="url(#wdl-tip)" />

        <rect x="16" y="140" width="146" height="54" rx="10" class="fill-tone-royal-ground stroke-mark-royal" stroke-width="1.5" />
        <text x="89" y="164" font-size="13" font-weight="600">Storage backend</text>
        <text x="89" y="181" font-size="11" class="text-muted-foreground">on this node</text>
        <line x1="89" y1="198" x2="89" y2="228" class="stroke-mark-royal" stroke-width="1.5" marker-end="url(#wdl-tip)" />

        <rect x="184" y="132" width="120" height="70" rx="10" fill="none" class="stroke-mark-navy" stroke-width="1.5" stroke-dasharray="4 4" />
        <text x="244" y="156" font-size="12" font-weight="600">Placement policy</text>
        <text x="244" y="173" font-size="11" class="text-muted-foreground">allows or refuses,</text>
        <text x="244" y="188" font-size="11" class="text-muted-foreground">never adds a copy</text>
        <line x1="184" y1="167" x2="167" y2="167" class="stroke-mark-navy" stroke-width="1.5" marker-end="url(#wdl-tip)" />

        <rect x="16" y="234" width="288" height="54" rx="10" class="fill-tone-sky-ground stroke-mark-sky" stroke-width="1.5" />
        <text x="160" y="258" font-size="13" font-weight="600">Copy, in Storage locations</text>
        <text x="160" y="275" font-size="11" class="text-muted-foreground">state present, pending or unreachable</text>

        <text x="16" y="336" font-size="14" font-weight="600" text-anchor="start">Two buckets: a sync writes a second one</text>
        <rect x="16" y="354" width="288" height="46" rx="10" class="fill-tone-royal-ground stroke-mark-royal" stroke-width="1.5" />
        <text x="160" y="382" font-size="13" font-weight="600">Bucket A</text>
        <line x1="160" y1="404" x2="160" y2="442" class="stroke-mark-sky" stroke-width="1.5" marker-end="url(#wdl-tip)" />
        <text x="172" y="427" font-size="11" text-anchor="start" class="text-tone-sky">sync</text>
        <rect x="16" y="448" width="288" height="72" rx="10" class="fill-tone-sky-ground stroke-mark-sky" stroke-width="1.5" />
        <text x="160" y="472" font-size="13" font-weight="600">Bucket B on another node</text>
        <text x="160" y="490" font-size="11" class="text-muted-foreground">the target owns its copy and serves it</text>
        <text x="160" y="505" font-size="11" class="text-muted-foreground">under its own name</text>
      </g>
    </svg>
  </div>
</template>
