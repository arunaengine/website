<script setup lang="ts">
import biodiversity from '@/assets/brand/supporters/nfdi4biodiversity.png'
import microbiota from '@/assets/brand/supporters/nfdi4microbiota.png'
import denbi from '@/assets/brand/supporters/denbi.webp'

// Logo heights differ so the three marks look the same size next to each other.
const supporters = [
  { name: 'NFDI4Biodiversity', href: 'https://www.nfdi4biodiversity.org/en/', logo: biodiversity, height: 46 },
  { name: 'NFDI4Microbiota', href: 'https://nfdi4microbiota.de/', logo: microbiota, height: 58 },
  { name: 'de.NBI, German Network for Bioinformatics Infrastructure', href: 'https://www.denbi.de/', logo: denbi, height: 44 },
]
</script>

<template>
  <section class="supporters" aria-label="Supporters">
    <div class="wrap">
      <p class="eb">Supported by</p>
      <ul class="supporter-row">
        <li v-for="supporter in supporters" :key="supporter.name">
          <a :href="supporter.href"><img :alt="supporter.name" :src="supporter.logo" :style="{ height: `${supporter.height}px` }" loading="lazy" /></a>
        </li>
      </ul>
    </div>
  </section>
</template>
