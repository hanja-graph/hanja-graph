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

        // iCloud snapshot sync: adopt any newer snapshot before the web app
        // gets a chance to seed or query, then start the web view.
        if let databaseURL = SnapshotSync.databaseURL() {
            SnapshotSync.pullSnapshot(databaseURL: databaseURL) { [weak self] _ in
                self?.loadWebApp()
            }
        } else {
            loadWebApp()
        }

        // Push a consistent snapshot whenever the app heads to the
        // background. A background task keeps the VACUUM alive past the
        // brief suspension window.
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
        guard let databaseURL = SnapshotSync.databaseURL() else { return }
        let application = UIApplication.shared
        backgroundTask = application.beginBackgroundTask(
            withName: "SnapshotSync.push"
        ) { [weak self] in
            // Time expired: the push is best-effort, just clean up.
            guard let self else { return }
            if self.backgroundTask != .invalid {
                application.endBackgroundTask(self.backgroundTask)
                self.backgroundTask = .invalid
            }
        }
        SnapshotSync.pushSnapshot(databaseURL: databaseURL) { [weak self] _ in
            guard let self else { return }
            if self.backgroundTask != .invalid {
                application.endBackgroundTask(self.backgroundTask)
                self.backgroundTask = .invalid
            }
        }
    }
}