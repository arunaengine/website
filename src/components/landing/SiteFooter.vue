<script setup lang="ts">
import { RouterLink } from 'vue-router'
import institute from '@/assets/brand/computational-bio.png'
import lockup from '@/assets/brand/lockup-horizontal-white.avif'
import { legalLinks } from '@/lib/config'

const legal = legalLinks()
</script>

<template>
  <footer>
    <div class="foot">
      <img alt="Aruna" class="mark" :src="lockup" />
      <span class="developer">
        Developed by
        <a href="https://computational.bio.uni-giessen.de/"><img alt="computational.bio, Bioinformatics and Systems Biology" :src="institute" /></a>
      </span>
      <span>Open source under Apache 2.0 and MIT</span>
      <div class="flinks">
        <a href="https://github.com/arunaengine/aruna">GitHub</a>
        <RouterLink to="/app/docs/v1">Docs</RouterLink>
        <a href="https://v3.aruna-engine.org">NFDI realm</a>
        <a href="https://github.com/arunaengine/aruna/issues">Issues</a>
        <template v-for="(link, index) in legal" :key="index">
          <a v-if="link.external" :href="link.href">{{ link.label }}</a>
          <RouterLink v-else :to="link.href">{{ link.label }}</RouterLink>
        </template>
      </div>
    </div>
    <p class="foot-note">
      This is an approved de.NBI service. Please help us improve by taking our
      <a href="https://www.surveymonkey.de/r/denbi-service?sc=bigi&amp;tool=aruna">short user survey</a>.
    </p>
  </footer>
</template>
