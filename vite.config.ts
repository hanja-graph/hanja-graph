import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
} from "node:zlib";
import react from "@vitejs/plugin-react";
import mkcert from "vite-plugin-mkcert";

// --- Dev-server response compression -------------------------------------
//
// Vite's preview server already gzips (via @polka/compression), but the dev
// server has no compression middleware. This plugin adds one so the large
// lazy-loaded seed chunks are transferred compressed during development.
//
// Strategy: intercept res.writeHead / res.write / res.end, buffer the whole
// response body, then flush it with a corrected Content-Encoding. We verified
// on Node 24 that writeHead() latches headers (a later setHeader throws
// ERR_HTTP_HEADERS_SENT) and that writeHead's header arguments take precedence
// over setHeader values, so we capture writeHead's arguments and defer the
// call until we are ready to send the (possibly compressed) body.
const MIN_COMPRESS_BYTES = 1024;

// Content types worth compressing. Anything already-compressed (fonts,
// raster images, video/audio) or Range-served is left untouched.
function isCompressibleType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  const ct = contentType.toLowerCase();
  if (ct.startsWith("text/")) return true;
  return (
    ct.startsWith("application/javascript") ||
    ct.startsWith("application/json") ||
    ct.startsWith("application/xml") ||
    ct.startsWith("application/wasm") ||
    ct.startsWith("image/svg+xml")
  );
}

// Case-insensitive header lookup (HTTP header names are case-insensitive).
function getHeader(
  headers: Record<string, unknown>,
  name: string
): string | undefined {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const value = headers[key];
      return Array.isArray(value) ? value.join(", ") : String(value);
    }
  }
  return undefined;
}

function compressionMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void
): void {
  // Never touch HEAD requests (no body) or clients that can't accept one of
  // our encodings.
  if (req.method === "HEAD") {
    next();
    return;
  }
  const acceptEncoding = req.headers["accept-encoding"] ?? "";
  const wantsBrotli = /(^|[,\s])br\b/.test(acceptEncoding);
  const wantsGzip = /(^|[,\s])gzip\b/.test(acceptEncoding);
  if (!wantsBrotli && !wantsGzip) {
    next();
    return;
  }

  const originalWriteHead = res.writeHead.bind(res);
  const originalWrite = res.write.bind(res);
  const originalEnd = res.end.bind(res);

  // Captured writeHead arguments; the real call is deferred until end().
  let headArgs: unknown[] | undefined;
  const chunks: Buffer[] = [];

  res.writeHead = ((...args: unknown[]) => {
    headArgs = args;
    return res;
  }) as typeof res.writeHead;

  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (typeof chunk === "string" || Buffer.isBuffer(chunk)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return true;
  }) as typeof res.write;

  res.end = ((chunk?: unknown, ...rest: unknown[]) => {
    if (typeof chunk === "string" || Buffer.isBuffer(chunk)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const body = Buffer.concat(chunks);

    // Determine status and headers that the downstream middleware intended.
    let status = res.statusCode;
    let reason: string | undefined;
    let headHeaders: Record<string, unknown> | undefined;
    let endCallback: (() => void) | undefined;
    if (headArgs) {
      for (const arg of headArgs) {
        if (typeof arg === "number") status = arg;
        else if (typeof arg === "string") reason = arg;
        else if (typeof arg === "function") endCallback = arg as () => void;
        else if (arg && typeof arg === "object") {
          headHeaders = arg as Record<string, unknown>;
        }
      }
    }
    // setHeader values are the baseline; writeHead arguments override them.
    const headers: Record<string, unknown> = { ...res.getHeaders() };
    if (headHeaders) Object.assign(headers, headHeaders);

    const contentType = getHeader(headers, "content-type");
    const existingEncoding = getHeader(headers, "content-encoding");
    const shouldCompress =
      status === 200 &&
      !existingEncoding &&
      body.length >= MIN_COMPRESS_BYTES &&
      isCompressibleType(contentType);

    let payload = body;
    if (shouldCompress) {
      if (wantsBrotli) {
        payload = brotliCompressSync(body, {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: 5,
            [zlibConstants.BROTLI_PARAM_SIZE_HINT]: body.length,
          },
        });
        headers["Content-Encoding"] = "br";
      } else {
        payload = gzipSync(body);
        headers["Content-Encoding"] = "gzip";
      }
      headers["Content-Length"] = String(payload.length);
      // Advertise that the response varies by encoding.
      const vary = getHeader(headers, "vary");
      if (!vary || !/(^|[,\s])accept-encoding\b/i.test(vary)) {
        headers["Vary"] = vary ? `${vary}, Accept-Encoding` : "Accept-Encoding";
      }
    }
    // Otherwise pass through with the original headers untouched.

    // Restore the real writeHead/write/end before re-emitting. Node's HTTP/2
    // compatibility layer re-emits the body through this.write() inside end();
    // if our buffering override were still installed, the payload would be
    // swallowed into the (already-consumed) chunks array and the h2 stream
    // would terminate with headers but no DATA frames (ERR_HTTP2_STREAM_ERROR).
    res.writeHead = originalWriteHead;
    res.write = originalWrite;
    res.end = originalEnd;

    // Re-emit the deferred writeHead with the final headers, then the body.
    if (reason !== undefined) {
      originalWriteHead(status, reason, headers);
    } else {
      originalWriteHead(status, headers);
    }
    originalEnd(payload, endCallback);
    return res;
  }) as typeof res.end;

  next();
}

function compressionPlugin(): Plugin {
  return {
    name: "hanja-graph:dev-compression",
    // Preview already gzips; only the dev server needs this.
    apply: "serve",
    configureServer(server) {
      // Registered here so it wraps every content-serving middleware (sirv,
      // transform, etc.), which all run after the configureServer hook.
      server.middlewares.use(compressionMiddleware);
    },
  };
}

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
  plugins: [react(), mkcert(), compressionPlugin()],
  test: {
    // Teach fetch to read root-relative `?url` asset paths from disk so the
    // gzip-compressed seed loaders work under Vitest (src/testSetup.ts).
    setupFiles: ["./src/testSetup.ts"],
  },
});