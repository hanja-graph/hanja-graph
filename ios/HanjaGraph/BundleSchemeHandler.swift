import WebKit

// Serves the web bundle from inside the .app over a custom scheme.
//
// WKWebView blocks module scripts under file://, so the bundle is loaded as
// app://bundle/www/index.html instead of with loadFileURL. The web build uses
// Vite `base: ""`, so every asset URL is relative and resolves within the
// same scheme+host (same-origin), including fetch() of the gzip seed assets.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "app"
    static let host = "bundle"

    private static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json",
        "svg": "image/svg+xml",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "gif": "image/gif",
        "webp": "image/webp",
        "ico": "image/x-icon",
        "wasm": "application/wasm",
        "gz": "application/gzip",
        "sql": "text/plain; charset=utf-8",
        "woff": "font/woff",
        "woff2": "font/woff2",
        "ttf": "font/ttf",
        "txt": "text/plain; charset=utf-8",
    ]

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url,
            let fileURL = resolvedFileURL(path: url.path)
        else {
            urlSchemeTask.didFailWithError(
                NSError(
                    domain: "BundleSchemeHandler",
                    code: 404,
                    userInfo: [NSLocalizedDescriptionKey: "Resource not found in app bundle"]
                )
            )
            return
        }

        do {
            let data = try Data(contentsOf: fileURL)
            let mimeType =
                Self.mimeTypes[fileURL.pathExtension.lowercased()] ?? "application/octet-stream"
            // WebKit only treats a custom-scheme document as HTML when the
            // task response is an HTTPURLResponse carrying a status code and
            // Content-Type header; a bare URLResponse with just a mimeType
            // is rendered as plain text.
            let response = HTTPURLResponse(
                url: url,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": mimeType,
                    "Content-Length": String(data.count),
                ]
            )!
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } catch {
            urlSchemeTask.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Nothing to cancel: reads are synchronous and fast for bundled assets.
    }

    // Maps a URL path like "/www/index.html" to a file inside the main
    // bundle, refusing anything that escapes the bundle directory.
    private func resolvedFileURL(path: String) -> URL? {
        let bundleURL = Bundle.main.bundleURL
        let trimmed = path.hasPrefix("/") ? String(path.drop(while: { $0 == "/" })) : path
        guard !trimmed.isEmpty else { return nil }
        let candidate = bundleURL.appendingPathComponent(trimmed)
        guard candidate.path.hasPrefix(bundleURL.path + "/") else { return nil }
        guard FileManager.default.fileExists(atPath: candidate.path) else { return nil }
        return candidate
    }
}