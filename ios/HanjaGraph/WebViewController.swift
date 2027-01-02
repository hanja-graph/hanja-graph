import WebKit

// The single view controller: a full-screen WKWebView serving the web
// bundle over the custom scheme and bridging database calls to native
// SQLite.
final class WebViewController: UIViewController {
    private var webView: WKWebView!
    private let databaseBridge = DatabaseBridge()
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

    override func viewDidLoad() {
        super.viewDidLoad()

        let configuration = WKWebViewConfiguration()

        // Serve the bundled web app over app://bundle/...
        configuration.setURLSchemeHandler(
            BundleSchemeHandler(), forURLScheme: BundleSchemeHandler.scheme)

        // The database bridge; its webView is wired up right below, once the
        // web view exists.
        configuration.userContentController.add(databaseBridge, name: "hanjaBridge")
        databaseBridge.presentingViewController = self

        webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(webView)

        // The bridge now has its web view for sending results back.
        databaseBridge.webView = webView

        // User-data sync runs inside the web app (see src/data/UserDataSync.ts);
        // the Swift side only triggers it and stays alive for it.
        loadWebApp()

        // Trigger a sync whenever the app heads to the background. A
        // background task keeps the JS side alive past the brief
        // suspension window.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(appDidEnterBackground),
            name: UIApplication.didEnterBackgroundNotification,
            object: nil
        )
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    private func loadWebApp() {
        if let url = URL(
            string:
                "\(BundleSchemeHandler.scheme)://\(BundleSchemeHandler.host)/www/index.html") {
            webView.load(URLRequest(url: url))
        }
    }

    @objc private func appDidEnterBackground() {
        let application = UIApplication.shared
        backgroundTask = application.beginBackgroundTask(
            withName: "UserDataSync"
        ) { [weak self] in
            // Time expired: the sync is best-effort, just clean up.
            guard let self else { return }
            if self.backgroundTask != .invalid {
                application.endBackgroundTask(self.backgroundTask)
                self.backgroundTask = .invalid
            }
        }
        // The JS side checks the sync-enabled setting itself; asking it is
        // cheap and a no-op when sync is off.
        webView.evaluateJavaScript(
            "window.__hanjaTriggerSync && window.__hanjaTriggerSync()",
            completionHandler: nil
        )
    }
}