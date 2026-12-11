/// <reference types="vite/client" />
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<object, object, unknown>;
  export default component;
}

// The version the app was built as (vite.config.ts).
declare const __ZURY_VER__: { v: string; commit: string; built: string };
