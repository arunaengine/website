/// <reference types="vite/client" />

// The version of this portal build, read from package.json by vite.config.ts.
declare const __PORTAL_VERSION__: string

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<{}, {}, any>
  export default component
}
