<script setup lang="ts">
// The portal in small, drawn in the colors of a theme; System shows both halves.
defineProps<{ scheme: string }>()

const LOOKS = {
  light: { ground: '#F6F7FA', card: '#FFFFFF', line: '#E5E7EC', text: '#C3C9D6' },
  dark: { ground: '#0B0B0E', card: '#16161A', line: '#2E2E35', text: '#4A4A55' },
}
const HALVES = {
  light: [{ look: LOOKS.light, clip: '0 0 160 84' }],
  dark: [{ look: LOOKS.dark, clip: '0 0 160 84' }],
  system: [{ look: LOOKS.light, clip: '0 0 80 84' }, { look: LOOKS.dark, clip: '80 0 80 84' }],
}
const halves = (scheme: string) => HALVES[scheme as keyof typeof HALVES] ?? HALVES.system
</script>

<template>
  <span class="flex h-24 max-sm:h-14 overflow-hidden rounded-lg border border-border-subtle" aria-hidden="true">
    <svg v-for="half in halves(scheme)" :key="half.clip" :viewBox="half.clip" preserveAspectRatio="xMidYMid slice" class="h-full min-w-0 flex-1">
      <rect width="160" height="84" :fill="half.look.ground" />
      <rect width="34" height="84" :fill="half.look.card" />
      <path d="M34 0V84M34 14H160" :stroke="half.look.line" fill="none" />
      <rect x="6" y="6" width="16" height="4" rx="2" fill="#335DC6" />
      <rect x="4" y="18" width="26" height="7" rx="2" :fill="half.look.line" />
      <g :fill="half.look.text">
        <rect x="8" y="30" width="16" height="3" rx="1.5" /><rect x="8" y="38" width="20" height="3" rx="1.5" /><rect x="8" y="46" width="14" height="3" rx="1.5" />
        <rect x="42" y="21" width="34" height="5" rx="2" /><rect x="47" y="44" width="20" height="3" rx="1.5" /><rect x="103" y="44" width="24" height="3" rx="1.5" />
        <rect x="47" y="70" width="60" height="3" rx="1.5" />
      </g>
      <g :fill="half.look.card" :stroke="half.look.line"><rect x="42" y="32" width="50" height="22" rx="3" fill-opacity=".6" /><rect x="98" y="32" width="54" height="22" rx="3" fill-opacity=".6" /><rect x="42" y="60" width="110" height="20" rx="3" fill-opacity=".6" /></g>
      <rect x="82" y="36" width="6" height="6" rx="1.5" :fill="half.look.text" /><rect x="142" y="36" width="6" height="6" rx="1.5" :fill="half.look.text" />
      <rect x="132" y="20" width="20" height="7" rx="2" fill="#335DC6" />
    </svg>
  </span>
</template>
