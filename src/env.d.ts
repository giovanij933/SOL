/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Package version, injected by Vite (vite.config.ts `define`). */
declare const __APP_VERSION__: string;

/** The service worker's cache of maps larger than 1024 px (vite.config.ts). */
declare const __MAPS_CACHE__: string;

/** The service worker's cache of DE440 chunks, named after the chunk list (vite.config.ts). */
declare const __DE440_CACHE__: string;
declare const __MOONS_CACHE__: string;
declare const __SB_CACHE__: string;
