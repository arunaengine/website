/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { simulatedNode } from './sim/plugin.ts'

const apiBaseUrl = process.env.VITE_ARUNA_API_BASE_URL?.trim()
const devProxyTarget = process.env.ARUNA_PROXY_TARGET || 'http://127.0.0.1:3000'
// `npm run sim`: a simulated realm answers /api in the dev server; nothing is proxied.
const simulated = process.env.ARUNA_SIM === '1'
const portalVersion = String(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ?? '')

export default defineConfig({
  plugins: [vue(), ...(simulated ? [simulatedNode()] : [])],
  define: {
    __PORTAL_VERSION__: JSON.stringify(portalVersion),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'icons',
              test: /node_modules\/@lucide\/vue\//,
            },
            {
              // Identity-carrying editor core must stay one chunk: a second
              // @codemirror/state or @lezer/highlight instance silently breaks
              // every extension (highlighting, theme, gutters).
              name: 'codemirror',
              test: /node_modules\/(@codemirror\/(state|view|language|commands|autocomplete|lint|search)|@lezer\/(common|highlight|lr)|style-mod|w3c-keyname|crelt)\//,
            },
          ],
        },
      },
    },
  },
  optimizeDeps: {
    // Pre-bundle the whole editor stack eagerly: a mid-session dev
    // re-optimization can split @codemirror/@lezer into duplicate module
    // instances, which silently disables syntax highlighting.
    include: [
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/language',
      '@codemirror/commands',
      '@codemirror/lang-python',
      '@codemirror/lang-javascript',
      '@codemirror/lang-json',
      '@codemirror/lang-css',
      '@codemirror/lang-rust',
      '@codemirror/lang-sql',
      '@codemirror/lang-xml',
      '@codemirror/lang-yaml',
      '@codemirror/legacy-modes/mode/shell',
      '@codemirror/legacy-modes/mode/toml',
      '@codemirror/legacy-modes/mode/properties',
      '@lezer/highlight',
    ],
  },
  test: {
    // Node environment only: the suites under test are the pure profile/SHACL
    // libraries, so no DOM shim is needed and startup stays fast.
    environment: 'node',
    include: ['src/**/*.test.ts', 'sim/**/*.test.ts'],
    // Unbounded workers starve the SFC transforms and the slower suites time
    // out at 5s; four keeps the whole run well inside it.
    maxWorkers: 4,
  },
  server: {
    host: simulated ? '127.0.0.1' : process.env.ARUNA_DEV_HOST || '127.0.0.1',
    port: 5173,
    proxy: apiBaseUrl || simulated
      ? undefined
      : {
          '/api': {
            // Dev-only fallback for same-origin /api/v1. Release builds should
            // set VITE_ARUNA_API_BASE_URL when they need a direct API URL.
            target: devProxyTarget,
            changeOrigin: true,
          },
        },
  },
})
