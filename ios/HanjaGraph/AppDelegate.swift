import UIKit

// App delegate: no window of its own anymore — the scene manifest in
// Info.plist routes launch through SceneDelegate.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        return true
    }

    // The app never asks to create scenes of its own; UIKit restores the
    // single scene declared in Info.plist. The delegate class is attached
    // programmatically rather than by name: Swift classes are registered with
    // the ObjC runtime under their mangled name, so a plist
    // NSClassFromString("HanjaGraph.SceneDelegate") lookup does not resolve.
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(
            name: "Default Configuration",
            sessionRole: connectingSceneSession.role
        )
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}