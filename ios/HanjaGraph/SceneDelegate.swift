import UIKit

// Scene-based lifecycle entry point (required by the iOS 27 SDK). The scene
// owns the window; the whole app is a single WebViewController filling it.
//
// NOTE: the `scene(_:willConnectTo:options:)` parameter MUST be typed `UIScene`
// (the protocol's own signature), not `UIWindowScene`. A method whose signature
// does not exactly match the protocol requirement is not a witness, so Swift
// never exposes it to the ObjC runtime and UIKit's respondsToSelector: check
// fails silently — the delegate is created but the method is never called,
// leaving a black screen. We cast to UIWindowScene inside instead.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = WebViewController()
        window.makeKeyAndVisible()
        self.window = window
    }
}