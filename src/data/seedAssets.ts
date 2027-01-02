/**
 * Loads a gzip-compressed seed asset and decompresses it to SQL text.
 *
 * The large seed SQL files are gzip-compressed at generation time (see
 * tools/compress-seeds.mjs) and referenced as standalone assets via `?url`
 * imports instead of being inlined into JS chunks. The fetched URL is
 * normalized to be document-relative so the app works however it is served
 * (the dev server, a GitHub Pages subpath, or the iOS WKWebView custom
 * scheme). Under Vitest, a setup shim resolves such paths from disk (see
 * src/testSetup.ts).
 */
export const fetchGzipSeed = async (url: string): Promise<string> => {
  // `?url` imports resolve to root-relative paths ("/assets/<hash>.gz");
  // dropping the leading slash makes the fetch document-relative, which
  // works no matter what path the app is served from.
  const fetchUrl = url.startsWith("/") ? url.slice(1) : url;
  const response = await fetch(fetchUrl);
  if (!response.ok) {
    throw new Error(`Failed to load seed asset ${url}: HTTP ${response.status}`);
  }
  if (response.body === null) {
    throw new Error(`Seed asset ${url} had no body`);
  }
  const decompressed = response.body.pipeThrough(
    new DecompressionStream("gzip")
  );
  return new Response(decompressed).text();
};