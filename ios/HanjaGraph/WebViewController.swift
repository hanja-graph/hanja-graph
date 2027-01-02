import WebKit

// The single view controller: a full-screen WKWebView serving the web
// bundle over the custom scheme and bridging database calls to native
// SQLite.
final class WebViewController: UIViewController {
    private var webView: WKWebView!
    private let databaseBridge = DatabaseBridge()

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

        if let url = URL(
            string:
                "\(BundleSchemeHandler.scheme)://\(BundleSchemeHandler.host)/www/index.html") {
            webView.load(URLRequest(url: url))
        }
    }
}