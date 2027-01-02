/**
 * Vitest setup: teaches `fetch` to read scheme-less (root-relative) asset
 * paths from disk.
 *
 * The seed loaders fetch gzip-compressed seeds via URLs from `?url` imports.
 * Under Vitest those resolve to paths like
 * "/src/assets/sources/krdict/word_list.sql.gz" (there is no HTTP server),
 * so we resolve them against the repo root and read the file from disk.
 * Anything with a real URL scheme (http:, data:, …) is passed through to
 * the original fetch.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const originalFetch = globalThis.fetch;
const repoRoot = process.cwd();

globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(url)) {
    try {
      return Promise.resolve(
        new Response(readFileSync(join(repoRoot, url)), { status: 200 })
      );
    } catch {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
  }
  return originalFetch(input, init);
}) as typeof globalThis.fetch;