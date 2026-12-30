import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import mkcert from "vite-plugin-mkcert";

// The package's main entry re-exports the deprecated Worker1/Promiser1 API,
// whose `new Worker(new URL(...))` pattern breaks Vite's worker plugin at
// build time. This app does not use that API, so resolve the package straight
// to its bundler-friendly build instead. Note: the hashed filename is part of
// the published package; if the dependency is ever upgraded and the build
// fails to resolve this alias, update the filename here (see
// node_modules/@sqlite.org/sqlite-wasm/dist).
const SQLITE_WASM_BUNDLE = fileURLToPath(
  new URL(
    "./node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3-bundler-friendly-CKJF5XEn.mjs",
    import.meta.url
  )
);

// https://vitejs.dev/config/
export default defineConfig({
  base: "",
  server: {
    // Note: `https: true` was removed in Vite 5+; vite-plugin-mkcert v2
    // injects the generated certificate into server.https itself.
    port: 3000,
    // Required by @sqlite.org/sqlite-wasm for OPFS (SharedArrayBuffer) support.
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  optimizeDeps: {
    // The sqlite-wasm package resolves its .wasm asset via a static
    // new URL() reference; pre-bundling it would break that resolution.
    exclude: ["@sqlite.org/sqlite-wasm"],
  },
  resolve: {
    alias: {
      "@sqlite.org/sqlite-wasm": SQLITE_WASM_BUNDLE,
    },
  },
  plugins: [react(), mkcert()],
});