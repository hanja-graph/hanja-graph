# AGENTS.md – Quick reference for developers



## 📦 Project overview
- Single‑package React + TypeScript web app (`src/`).
- Uses Vite for dev server & build.
- SQLite database persisted via OPFS / LocalStorage (see `src/db`).
- No monorepo, no separate packages.

## 🚀 Development workflow (high‑signal commands)
| Step | Command | What it does |
|------|---------|--------------|
| Install deps (once) | `npm ci` | Installs exact versions from `package-lock.json`. Must be run before any other npm command.
| Start dev server | `npm run dev` | Runs `vite --host` with HTTPS (configured in `vite.config.ts`). Serves the app at **https://localhost:3000/index.html**. Uses `vite-plugin-mkcert` to generate a local cert automatically.
| Build for production | `npm run build` | Runs `tsc && vite build`. `tsc` type‑checks the code; on success the bundled output is placed in `dist/`.
| Preview built bundle (quick local test) | `npm run preview` | Runs `vite preview` (default port 4173). Useful for a quick sanity check without the custom Python server.
| Serve built bundle with original headers | `./test-server.py` | Python HTTPS server on **localhost:3001** serving `dist/`. Generates a self‑signed cert with `openssl` if `cert/server.pem` is missing. Adds `Cross-Origin-Embedder-Policy` and `Cross-Origin-Opener-Policy` headers required for WebAssembly.
| Full production test flow | ```bash
npm run build
./test-server.py   # then open https://localhost:3001/index.html
``` |

## ⚙️ Important config details developers must know
- **Vite config (`vite.config.ts`)**
  ```ts
  export default defineConfig({
    base: "",
    server: { port: 3000 },
    plugins: [react(), mkcert()],
  });
  ```
  * `base: ""` means assets are relative – essential when the app is served from a sub‑path.
  * HTTPS is forced; the dev server will not start without a cert (mkcert creates one on‑the‑fly). Note: `server.https` was removed in Vite 5+ – vite-plugin-mkcert v2 injects the certificate itself, so no `https` key is needed here.
- **Node version** – the toolchain (Vite 8, Vitest 5) requires Node ≥ 22.12; the repo pins Node 24 via `.nvmrc` (`nvm use` to switch). CI uses the same version.
- **Build order** – `npm run build` runs `tsc` first; if TypeScript errors exist the build aborts. No separate lint step.
- **Python server requirements** – `openssl` must be on the PATH; otherwise the script throws with a clear error.
- **Database** – SQLite is loaded via `src/db/CardDatabase.js` using OPFS (browser file system). No extra setup is required; data lives in the browser's storage.

## ❗ Gotchas & developer‑specific reminders
- **Never run `npm install`** – the repo pins exact versions; use `npm ci` to avoid version drift.
- **HTTPS requirement** – opening `http://localhost:3000` will fail because Vite serves HTTPS only. **Developers** should always use `https://` URLs.
- **Running `./test-server.py`** after a fresh clone will create a self‑signed cert in `cert/server.pem`. If you see certificate errors in the browser, delete that file and rerun the script.
- **Testing loop** – run `npm test && npm run typecheck && npm run build` to verify the suite, type‑checking and build all succeed. **All code changes must keep these commands passing.**
- **Test suite** – the repository now includes a Vitest test suite; run `npm test` to verify functionality.
- **Sandbox binary links** – if the `sandbox-bin/` directory does not contain symbolic links named `node`, `npm`, and `npx`, inform the developer to create them pointing to their nvm‑installed binaries (e.g., `ln -s $(which node) sandbox-bin/node`).

**Example (macOS/Linux with nvm):**
```bash
ln -s "$(which node)" sandbox-bin/node
ln -s "$(which npm)" sandbox-bin/npm
ln -s "$(which npx)" sandbox-bin/npx
```
- **CI workflow** (GitHub Pages) mirrors the local build steps:
  1. Detect package manager → npm → `npm ci`
  2. `npm run build`
  3. Upload `dist/` as Pages artifact.
  This confirms that the commands above are the canonical build path.

## 📚 Where developers can find more info
- **README.md** – high‑level instructions and URLs for dev & prod builds.
- **design/technical.md** – explains the local‑first architecture and SQLite persistence.
- **.github/workflows/publish-pages.yml** – authoritative build script used by CI.
- **src/** – entry point is `src/main.tsx`; all routes are defined in `src/App.tsx`.

---
*This guide focuses on the essential workflow for developers, highlighting the commands and configuration details they need to work with the project.*
