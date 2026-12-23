<script setup lang="ts">
import AppLogo from '@/components/layout/AppLogo.vue'
import GithubIcon from '@/components/icons/GithubIcon.vue'
import { BookOpen } from '@lucide/vue'
import { RouterLink } from 'vue-router'
import { legalLinks } from '@/lib/config'

const legal = legalLinks()
</script>

<template>
  <footer class="border-t border-border bg-background">
    <div class="mx-auto grid max-w-[1264px] gap-8 px-4 py-10 min-[901px]:px-8 md:grid-cols-4">
      <div class="md:col-span-2">
        <AppLogo :size="24" subtitle="the data orchestration engine" />
        <p class="mt-4 max-w-sm text-sm text-muted-foreground">
          Data management for research. Each organization runs its own node,
          keeps authority over its data and shares through the realm.
        </p>
      </div>
      <div>
        <h4
          class="text-xs font-semibold text-muted-foreground"
        >
          Portal
        </h4>
        <ul class="mt-3 space-y-2 text-sm text-foreground/80">
          <li><a href="/app" class="hover:text-foreground">Dashboard</a></li>
          <li><a href="/app/buckets" class="hover:text-foreground">Data</a></li>
          <li><a href="/app/datasets" class="hover:text-foreground">Datasets</a></li>
          <li><a href="/app/datasets?expert=1" class="hover:text-foreground">SPARQL workbench</a></li>
          <li><a href="/app/groups" class="hover:text-foreground">Groups &amp; access</a></li>
        </ul>
      </div>
      <div>
        <h4
          class="text-xs font-semibold text-muted-foreground"
        >
          Engine &amp; spec
        </h4>
        <ul class="mt-3 space-y-2 text-sm text-foreground/80">
          <li>
            <a href="https://github.com/arunaengine/aruna" class="inline-flex items-center gap-1 hover:text-foreground" target="_blank" rel="noopener">
              <GithubIcon class="h-3 w-3" /> Aruna engine (Rust)
            </a>
          </li>
          <li><a href="/app/profiles" class="hover:text-foreground">RO-Crate profiles</a></li>
          <li><a href="/app/docs/v1" class="hover:text-foreground">Documentation</a></li>
          <li><RouterLink to="/news" class="hover:text-foreground">News</RouterLink></li>
        </ul>
      </div>
    </div>
    <div class="border-t border-border bg-muted/20">
      <div
        class="mx-auto flex max-w-[1264px] flex-col items-start justify-between gap-3 px-4 py-5 min-[901px]:px-8 text-xs text-muted-foreground md:flex-row md:items-center"
      >
        <div>
          © 2026 the Aruna project · Apache 2.0 and MIT licensed
        </div>
        <div class="flex items-center gap-3">
          <template v-for="(link, index) in legal" :key="index">
            <a v-if="link.external" :href="link.href" target="_blank" rel="noopener" class="hover:text-foreground">{{ link.label }}</a>
            <RouterLink v-else :to="link.href" class="hover:text-foreground">{{ link.label }}</RouterLink>
          </template>
          <a
            href="https://github.com/arunaengine/aruna"
            target="_blank"
            rel="noopener"
            aria-label="Aruna on GitHub"
            class="hover:text-foreground"
          ><GithubIcon class="h-4 w-4" /></a>
          <a href="/app/docs/v1" aria-label="Documentation" class="hover:text-foreground"><BookOpen class="h-4 w-4" /></a>
        </div>
      </div>
    </div>
  </footer>
</template>
