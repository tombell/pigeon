/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PIGEON_PUBLIC_URL?: string;
  readonly VITE_PIGEON_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
