/**
 * Stable entry point for the SQLite WASM initializer.
 *
 * The @sqlite.org/sqlite-wasm package's main entry (index.mjs) statically
 * re-exports the deprecated Worker1/Promiser1 API, whose
 * `new Worker(new URL(...))` pattern crashes Vite 4's worker plugin at build
 * time. This app does not use that API, so vite.config.ts aliases the package
 * to its bundler-friendly build, which exports the initializer under a
 * minified name (`t`). This module re-exports it under a stable name so the
 * rest of the app can import it cleanly and the fragility stays in one place.
 *
 * If the dependency is ever upgraded and this fails to resolve, update the
 * alias in vite.config.ts (the hashed filename is part of the published
 * package — see node_modules/@sqlite.org/sqlite-wasm/dist).
 */
export { t as sqlite3InitModule } from "@sqlite.org/sqlite-wasm";