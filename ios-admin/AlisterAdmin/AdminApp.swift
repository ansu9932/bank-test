import UIKit
import WebKit

@main
final class AdminAppDelegate: UIResponder, UIApplicationDelegate {}

final class AdminSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.overrideUserInterfaceStyle = .dark
        self.window = window
        lock()
        window.makeKeyAndVisible()
    }

    private let shield = UIView()
    private weak var panel: AdminViewController?

    func sceneWillResignActive(_ scene: UIScene) {
        guard let window else { return }
        shield.frame = window.bounds
        shield.backgroundColor = .black
        window.addSubview(shield)
    }

    func sceneDidBecomeActive(_ scene: UIScene) { shield.removeFromSuperview() }

    func sceneDidEnterBackground(_ scene: UIScene) { lock() }

    private func lock() {
        panel?.invalidate()
        panel = nil
        (window?.rootViewController as? PINController)?.face.cancel()
        let pin = PINController()
        pin.unlocked = { [weak self, weak pin] keys in
            guard let self, let pin, self.window?.rootViewController === pin,
                  self.window?.windowScene?.activationState != .background else { return }
            let panel = AdminViewController(keys: keys)
            panel.lockApp = { [weak self] in self?.lock() }
            self.panel = panel
            let navigation = UINavigationController(rootViewController: panel)
            navigation.setNavigationBarHidden(true, animated: false)
            self.window?.rootViewController = navigation
        }
        window?.rootViewController = pin
    }
}

final class AdminViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private static let host = "alisterbank.online"
    private static let startURL = URL(string: "https://alisterbank.online/admin")!
    private let backgroundColor = UIColor(red: 10 / 255, green: 10 / 255, blue: 18 / 255, alpha: 1)
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let statusLabel = UILabel()
    private let statusPanel = UIStackView()
    private var downloadFiles: [ObjectIdentifier: URL] = [:]

    private let keys: PhoneKeys
    private let face = FaceCheck()
    private var locked = false
    private var deletionPending = false
    var lockApp: (() -> Void)?

    init(keys: PhoneKeys) {
        self.keys = keys
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { nil }

    func invalidate() {
        locked = true
        face.cancel()
        if isViewLoaded { browser.stopLoading() }
        for file in downloadFiles.values { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        downloadFiles.removeAll()
    }

    func handle(_ message: WKScriptMessage, reply: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard !locked, viewIfLoaded?.window != nil, message.webView === browser,
              message.frameInfo.isMainFrame, origin.protocol == "https", origin.host == Self.host,
              origin.port == 0 || origin.port == 443, let url = browser.url, isAdminURL(url),
              let fields = message.body as? [String: String] else { reply(nil, "Locked"); return }
        switch fields["kind"] {
        case "identity":
            // The installer can read this public fingerprint from the paired
            // phone to match its pending request without relying on IP or UA.
            let path = FileManager.default.temporaryDirectory.appendingPathComponent("registration.txt")
            try? keys.deviceId.write(to: path, atomically: true, encoding: .utf8)
            reply(["deviceId": keys.deviceId, "loginKey": keys.loginKey, "actionKey": keys.actionKey], nil)
        case "lock":
            reply(true, nil)
            lockApp?()
        case "shareTransaction":
            guard let encoded = fields["png"], encoded.utf8.count < 3_000_000,
                  let data = Data(base64Encoded: encoded), data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]),
                  let image = UIImage(data: data), image.size == CGSize(width: 1080, height: 1248),
                  presentedViewController == nil else { reply(nil, "Invalid image"); return }
            face.run(on: self, reason: "Share this transaction summary", operation: { [weak self] context in
                guard let self, !self.locked, self.browser.url == url else { reply(nil, "Cancelled"); return }
                try self.keys.verifyExport(data, context: context)
                let sheet = UIActivityViewController(activityItems: [image], applicationActivities: nil)
                self.present(sheet, animated: true)
                reply(true, nil)
            }, cancelled: { reply(nil, "Cancelled") })
        case "login", "action", "deleteUser":
            guard let method = fields["method"], ["POST", "PUT", "DELETE", "PATCH"].contains(method),
                  let path = fields["path"], path.range(of: #"^/api/admin/[a-zA-Z0-9_/-]{1,220}$"#, options: .regularExpression) != nil,
                  ["session", "body"].allSatisfy({ fields[$0]?.range(of: #"^[0-9a-f]{64}$"#, options: .regularExpression) != nil })
            else { reply(nil, "Invalid request"); return }
            if fields["kind"] == "login" {
                guard method == "POST", path == "/api/admin/phone-session",
                      let proof = try? keys.sign(fields, context: nil) else { reply(nil, "Sign-in unavailable"); return }
                reply(proof, nil)
                return
            }
            let isDeletion = method == "DELETE" &&
                path.range(of: #"^/api/admin/users/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$"#,
                           options: .regularExpression) != nil
            if fields["kind"] == "deleteUser" {
                guard isDeletion else { reply(nil, "Invalid deletion request"); return }
                authorizeDeletion(fields, page: url, reply: reply)
                return
            }
            guard !isDeletion else { reply(nil, "Use PIN and Face ID to delete a user"); return }
            let action = path.dropFirst("/api/admin/".count).split(separator: "/")
                .filter { $0.count < 28 }.joined(separator: " ").replacingOccurrences(of: "-", with: " ")
            face.run(on: self, reason: "Confirm \(method == "DELETE" ? "delete " : "")\(action)", operation: { [weak self] context in
                guard let self, !self.locked, self.browser.url == url else { reply(nil, "Cancelled"); return }
                reply(try self.keys.sign(fields, context: context), nil)
            }, cancelled: { reply(nil, "Cancelled") })
        default: reply(nil, "Unsupported request")
        }
    }

    private func authorizeDeletion(_ fields: [String: String], page: URL,
                                   reply: @escaping (Any?, String?) -> Void) {
        guard !deletionPending, presentedViewController == nil else { reply(nil, "Verification already open"); return }
        deletionPending = true
        let finish: (Any?, String?) -> Void = { [weak self] result, error in
            self?.deletionPending = false
            reply(result, error)
        }
        let pin = PINController()
        pin.modalPresentationStyle = .fullScreen
        pin.isModalInPresentation = true
        pin.cancelled = { finish(nil, "Cancelled") }
        pin.verifiedDeletionPIN = { [weak self] in
            guard let self, !self.locked, self.browser.url == page else { finish(nil, "Cancelled"); return }
            let expires = Date().addingTimeInterval(90)
            self.face.run(on: self, reason: "Permanently delete this user", operation: { [weak self] context in
                guard let self, !self.locked, self.browser.url == page, Date() < expires else {
                    finish(nil, "Verification expired")
                    return
                }
                finish(try self.keys.sign(fields, context: context, deletingUser: true), nil)
            }, cancelled: { finish(nil, "Cancelled") })
        }
        present(pin, animated: true)
    }

    private lazy var browser: WKWebView = {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.applicationNameForUserAgent = "AlisterAdmin/2.0 AlisterIOSBuild/5"
        configuration.userContentController.addScriptMessageHandler(PhoneBridge(self), contentWorld: .page, name: "adminPhone")

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.underPageBackgroundColor = backgroundColor
        webView.translatesAutoresizingMaskIntoConstraints = false
        return webView
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = backgroundColor
        view.addSubview(browser)
        NSLayoutConstraint.activate([
            browser.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            browser.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            browser.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            browser.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor)
        ])

        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.accessibilityLabel = "Loading admin panel"
        view.addSubview(spinner)

        statusLabel.font = .preferredFont(forTextStyle: .body)
        statusLabel.adjustsFontForContentSizeCategory = true
        statusLabel.textAlignment = .center
        statusLabel.numberOfLines = 0
        let retry = UIButton(type: .system)
        var configuration = UIButton.Configuration.filled()
        configuration.title = "Try again"
        configuration.baseBackgroundColor = UIColor(red: 0.77, green: 0.04, blue: 0.16, alpha: 1)
        retry.configuration = configuration
        retry.addTarget(self, action: #selector(reloadPanel), for: .touchUpInside)
        statusPanel.addArrangedSubview(statusLabel)
        statusPanel.addArrangedSubview(retry)
        statusPanel.axis = .vertical
        statusPanel.alignment = .center
        statusPanel.spacing = 14
        statusPanel.translatesAutoresizingMaskIntoConstraints = false
        statusPanel.isHidden = true
        view.addSubview(statusPanel)

        NSLayoutConstraint.activate([
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            statusPanel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            statusPanel.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            statusPanel.widthAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.widthAnchor, constant: -40),
            retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        reloadPanel()
    }

    @objc private func reloadPanel() {
        statusPanel.isHidden = true
        browser.isHidden = false
        spinner.startAnimating()
        browser.load(URLRequest(url: Self.startURL))
    }

    private func showConnectionError(_ error: Error) {
        let failure = error as NSError
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        spinner.stopAnimating()
        browser.isHidden = true
        statusLabel.text = "The admin panel couldn’t load. Check your connection and try again."
        statusPanel.isHidden = false
    }

    private func isAdminURL(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == Self.host &&
            (url.port == nil || url.port == 443) && url.user == nil && url.password == nil &&
            (url.path == "/admin" || url.path.hasPrefix("/admin/"))
    }

    private func isFileURL(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == "api.alisterbank.online" &&
            (url.port == nil || url.port == 443) && url.user == nil && url.password == nil &&
            url.path.hasPrefix("/uploads/")
    }

    private func isBlobURL(_ url: URL) -> Bool {
        url.absoluteString.hasPrefix("blob:https://\(Self.host)/")
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else {
            decisionHandler(.cancel)
            return
        }

        if isBlobURL(url) && (action.targetFrame == nil || action.targetFrame?.isMainFrame == true) {
            decisionHandler(.download)
        } else if action.targetFrame?.isMainFrame == false {
            // Embedded media remains subject to the site's content security policy.
            decisionHandler(.allow)
        } else if isAdminURL(url) || isFileURL(url) {
            decisionHandler(action.shouldPerformDownload ? .download : .allow)
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated && url.scheme == "https" {
                UIApplication.shared.open(url)
            }
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, isAdminURL(url) || isFileURL(url) {
            webView.load(action.request)
        }
        return nil
    }

    @objc private func returnToAdmin() {
        if browser.canGoBack {
            browser.goBack()
        } else {
            reloadPanel()
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        let showingFile = webView.url.map(isFileURL) ?? false
        navigationItem.title = "Document"
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: "Back to admin", style: .plain, target: self, action: #selector(returnToAdmin)
        )
        navigationController?.setNavigationBarHidden(!showingFile, animated: false)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        spinner.stopAnimating()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, let url = frame.request.url, isAdminURL(url), presentedViewController == nil else {
            completionHandler(false)
            return
        }
        let alert = UIAlertController(title: "Alister Bank Admin", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard frame.isMainFrame, let url = frame.request.url, isAdminURL(url), presentedViewController == nil else {
            completionHandler(nil)
            return
        }
        let alert = UIAlertController(title: "Alister Bank Admin", message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text)
        })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showConnectionError(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showConnectionError(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        reloadPanel()
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [
                .protectionKey: FileProtectionType.complete
            ])
            let basename = (suggestedFilename as NSString).lastPathComponent
            let filename = basename.isEmpty || basename == "." || basename == ".." || basename == "/" ? "document" : basename
            let file = directory.appendingPathComponent(filename)
            downloadFiles[ObjectIdentifier(download)] = file
            completionHandler(file)
        } catch {
            completionHandler(nil)
            showDownloadError()
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloadFiles.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        present(share, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = downloadFiles.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        showDownloadError()
    }

    private func showDownloadError() {
        let alert = UIAlertController(title: "Download failed", message: "Open the document and try downloading it again.",
                                      preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }
}
