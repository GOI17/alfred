import UIKit
import Capacitor
import WebKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = ConnectedWorkspaceController.fromConfiguration() ?? CAPBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

// Remote content runs in its own WebView, without a Capacitor bridge.
private final class ConnectedWorkspaceController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private let workspace: URL
    private let access: URL?
    private let web: WKWebView = {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .audio
        return WKWebView(frame: .zero, configuration: configuration)
    }()
    private let retry = UIButton(type: .system)

    private struct Configuration: Decodable {
        var workspaceOrigin: String?
        var workspaceAccessOrigin: String?
    }

    static func fromConfiguration() -> UIViewController? {
        guard let file = Bundle.main.url(forResource: "capacitor.config", withExtension: "json"),
              let data = try? Data(contentsOf: file),
              let config = try? JSONDecoder().decode(Configuration.self, from: data),
              let workspace = config.workspaceOrigin, let url = URL(string: workspace),
              url.scheme == "https", url.host != nil else { return nil }
        return ConnectedWorkspaceController(workspace: url, access: config.workspaceAccessOrigin.flatMap { URL(string: $0) })
    }

    private init(workspace: URL, access: URL?) {
        self.workspace = workspace
        self.access = access
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { return nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let safe = view.safeAreaLayoutGuide
        web.translatesAutoresizingMaskIntoConstraints = false
        web.navigationDelegate = self
        web.uiDelegate = self
        view.addSubview(web)
        retry.translatesAutoresizingMaskIntoConstraints = false
        retry.titleLabel?.numberOfLines = 0
        retry.titleLabel?.textAlignment = .center
        retry.setTitle("No se pudo conectar a Workspace. Reintentar", for: .normal)
        retry.addTarget(self, action: #selector(loadWorkspace), for: .touchUpInside)
        view.addSubview(retry)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor), web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor), web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            retry.centerXAnchor.constraint(equalTo: safe.centerXAnchor), retry.centerYAnchor.constraint(equalTo: safe.centerYAnchor),
            retry.leadingAnchor.constraint(greaterThanOrEqualTo: safe.leadingAnchor, constant: 24),
            retry.trailingAnchor.constraint(lessThanOrEqualTo: safe.trailingAnchor, constant: -24),
        ])
        loadWorkspace()
    }

    @objc private func loadWorkspace() {
        retry.isHidden = true
        web.isHidden = false
        web.load(URLRequest(url: workspace))
    }

    private func allows(_ url: URL?) -> Bool {
        guard let url, url.scheme == "https", url.user == nil, url.password == nil else { return false }
        return [workspace, access].compactMap { $0 }.contains {
            url.host?.lowercased() == $0.host?.lowercased() && (url.port ?? 443) == ($0.port ?? 443)
        }
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // The Access login is allowed to navigate, but must not get camera access.
        guard frame.isMainFrame, type == .camera, origin.`protocol` == "https",
              origin.host.lowercased() == workspace.host?.lowercased(),
              (origin.port > 0 ? origin.port : 443) == (workspace.port ?? 443) else {
            decisionHandler(.deny)
            return
        }
        decisionHandler(.prompt)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame != nil && allows(action.request.url) ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let status = (response.response as? HTTPURLResponse)?.statusCode ?? 200
        if !allows(response.response.url) || (response.isForMainFrame && status >= 500) {
            if response.isForMainFrame { showRetry() }
            decisionHandler(.cancel)
        } else {
            decisionHandler(.allow)
        }
    }

    private func showRetry() { web.isHidden = true; retry.isHidden = false }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { showRetry() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { showRetry() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { showRetry() }
}
