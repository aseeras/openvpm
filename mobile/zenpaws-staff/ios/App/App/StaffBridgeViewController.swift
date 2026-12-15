import UIKit
import WebKit
import Capacitor
import AuthenticationServices

/// The staff app's web view controller. The whole clinic system runs as the
/// live website; this adds what a phone needs around it:
/// - the page sits inside the safe area, clear of the notch and home bar;
/// - files the system offers (reports, exports, documents) are downloaded and
///   handed to the share sheet, so they can be saved, printed or sent;
/// - links that open a new tab on the clinic's own site stay in the app, so
///   staff stay signed in;
/// - pull down to reload;
/// - Sign in with Apple (`StaffAppleSignInPlugin` below);
/// - Meta smart glasses photos and glasses mode (`MetaGlasses.swift`,
///   `GlassesMode.swift`).
class StaffBridgeViewController: CAPBridgeViewController {
    private var webDelegate: StaffWebViewDelegate?
    private let refresh = UIRefreshControl()

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(StaffAppleSignInPlugin())
        bridge?.registerPluginInstance(ZenPawsGlassesPlugin())
        connectGlassesMode()
    }

    func pageDidFinishLoading() {
        adoptPageBackground()
        // A page loaded while glasses mode is on shows it straight away.
        if GlassesMode.shared.state.active {
            sendGlassesState(GlassesMode.shared.state)
        }
        // Draw the acupuncture lens pictures while the app is open, so the
        // glasses can show them later with the phone locked.
        warmAcupointPictures()
        // Signing in or out on the phone reaches the Apple Watch app.
        WatchSync.shared.pushSignIn()
    }

    // MARK: Glasses mode

    /// Glasses mode works through the open page: it asks the page to take a
    /// photo or start recording (so they land on the patient and visit on
    /// screen) and tells the page what the glasses are doing.
    private func connectGlassesMode() {
        let mode = GlassesMode.shared
        mode.onChange = { [weak self] state in self?.sendGlassesState(state) }
        mode.runPageAction = { [weak self] name in await self?.runGlassesAction(name) }
        mode.pageContext = { [weak self] in StaffBridgeViewController.glassesContext(for: self?.webView?.url) }
        mode.acupointPicture = { [weak self] code in await self?.acupointPicture(code) }
    }

    /// An acupuncture point's close-up for the lens. Pictures drawn ahead
    /// of time (see `warmAcupointPictures`) work with the phone locked;
    /// otherwise the open page draws it, which only works while the app is
    /// on screen.
    private func acupointPicture(_ code: String) async -> UIImage? {
        if let saved = AcupointPictures.shared.image(for: code) { return saved }
        guard UIApplication.shared.applicationState == .active else { return nil }
        guard let base64 = await runPictureScript(
            "return await pictures.acupoint(code);", arguments: ["code": code]
        ) as? String, let data = Data(base64Encoded: base64), let image = UIImage(data: data) else { return nil }
        return image
    }

    private var warming = false

    /// Draws every point's lens picture once per version of the map and
    /// keeps them on the phone (`AcupointPictures`). Runs in the background
    /// a page at a time; only signed-in staff pages offer the drawings.
    private func warmAcupointPictures() {
        guard !warming, UIApplication.shared.applicationState == .active else { return }
        warming = true
        Task { @MainActor in
            defer { warming = false }
            // The page's React code installs the drawings shortly after load.
            var catalog: [String: Any]?
            for _ in 0..<10 {
                catalog = await runPictureScript("return await pictures.acupointCatalog();", arguments: [:]) as? [String: Any]
                if catalog != nil { break }
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
            guard let catalog,
                  let version = catalog["version"] as? String,
                  let codes = catalog["codes"] as? [String] else { return }
            let store = AcupointPictures.shared
            store.use(version: version)
            for code in codes where !store.has(code) {
                guard UIApplication.shared.applicationState == .active else { return }
                guard let base64 = await runPictureScript(
                    "return await pictures.acupoint(code);", arguments: ["code": code]
                ) as? String, let data = Data(base64Encoded: base64) else { continue }
                store.save(data, for: code)
            }
            GlassesLog.add("acupuncture lens pictures ready: \(codes.count) (\(version))")
        }
    }

    /// Runs `script` with `pictures` bound to `window.zenpawsGlassesPictures`
    /// (see `apps/web/lib/glasses/lens-pictures.ts`). Nil when the page has
    /// no drawings, fails, or takes longer than 8 seconds.
    private func runPictureScript(_ body: String, arguments: [String: Any]) async -> Any? {
        guard let webView = webView else { return nil }
        let script = """
        const pictures = window.zenpawsGlassesPictures;
        if (!pictures) return null;
        \(body)
        """
        let result: Any?? = await withTimeout(8) {
            await withCheckedContinuation { (continuation: CheckedContinuation<Any?, Never>) in
                webView.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page) { result in
                    switch result {
                    case .success(let value): continuation.resume(returning: value)
                    case .failure: continuation.resume(returning: nil)
                    }
                }
            }
        }
        return result ?? nil
    }

    private func sendGlassesState(_ state: GlassesMode.State) {
        guard let webView = webView,
              let data = try? JSONSerialization.data(withJSONObject: state.dictionary),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('zenpaws:glasses-mode', { detail: \(json) }))"
        )
    }

    /// Runs `window.zenpawsGlassesActions[name]` on the page (see
    /// `apps/web/lib/glasses/page-actions.ts`) and returns what to say, or
    /// nil when the open page has no such action.
    private func runGlassesAction(_ name: String) async -> String? {
        guard let webView = webView else { return nil }
        let script = """
        const run = window.zenpawsGlassesActions && window.zenpawsGlassesActions[name];
        if (typeof run !== "function") return null;
        const said = await run();
        return typeof said === "string" ? said : "Done.";
        """
        return await withCheckedContinuation { continuation in
            webView.callAsyncJavaScript(script, arguments: ["name": name], in: nil, in: .page) { result in
                switch result {
                case .success(let value):
                    continuation.resume(returning: value as? String)
                case .failure:
                    continuation.resume(returning: "That didn't work. Check the phone.")
                }
            }
        }
    }

    /// The patient or visit open in the app, from the page address.
    static func glassesContext(for url: URL?) -> [String: String] {
        guard let url, url.host == "app.zenpawsdvm.com" else { return [:] }
        let parts = url.path.split(separator: "/").map(String.init)
        guard parts.count >= 2, UUID(uuidString: parts[1]) != nil else { return [:] }
        switch parts[0] {
        case "patients": return ["patientId": parts[1]]
        case "encounters": return ["appointmentId": parts[1]]
        default: return [:]
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        guard let webView = webView else { return }

        // Put the web view in a container pinned to the safe area.
        let container = UIView(frame: view.frame)
        container.backgroundColor = .white
        view = container
        webView.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: container.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: container.safeAreaLayoutGuide.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: container.safeAreaLayoutGuide.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.safeAreaLayoutGuide.trailingAnchor),
        ])
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = true

        // A page saved before a server update points at scripts and styles
        // that may be gone, which shows an unstyled page. Start each launch
        // from a fresh copy; sign-in cookies are kept.
        WKWebsiteDataStore.default().removeData(
            ofTypes: [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache],
            modifiedSince: Date(timeIntervalSince1970: 0)
        ) { [weak webView] in
            webView?.reload()
        }

        refresh.addTarget(self, action: #selector(reloadPage), for: .valueChanged)
        webView.scrollView.refreshControl = refresh

        if let capacitorHandler = webView.navigationDelegate as? WebViewDelegationHandler {
            let delegate = StaffWebViewDelegate(forwardingTo: capacitorHandler, controller: self)
            webDelegate = delegate
            webView.navigationDelegate = delegate
            webView.uiDelegate = delegate
        }
    }

    @objc private func reloadPage() {
        webView?.reload()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            self?.refresh.endRefreshing()
        }
    }

    /// Match the bars around the page to the page's own background.
    func adoptPageBackground() {
        webView?.evaluateJavaScript("getComputedStyle(document.body).backgroundColor") { [weak self] value, _ in
            guard let css = value as? String, let color = UIColor(cssRGB: css) else { return }
            self?.view.backgroundColor = color
        }
    }

    /// Shows a clinic file (a patient photo, a PDF) over the page; WebKit
    /// loads it into the returned view.
    func presentFileViewer(configuration: WKWebViewConfiguration) -> WKWebView {
        let viewer = FileViewerController(configuration: configuration)
        let navigation = UINavigationController(rootViewController: viewer)
        navigation.modalPresentationStyle = .fullScreen
        (presentedViewController ?? self).present(navigation, animated: true)
        return viewer.webView
    }

    /// Offer a downloaded file to save, print, AirDrop or send.
    func share(fileAt url: URL) {
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 80, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        (presentedViewController ?? self).present(sheet, animated: true)
    }
}

/// Sits in front of Capacitor's web view delegate: handles downloads and
/// new-tab links, and passes everything else through unchanged.
/// A photo or file from the clinic site, over the app, with a Done button.
final class FileViewerController: UIViewController {
    let webView: WKWebView

    init(configuration: WKWebViewConfiguration) {
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func loadView() {
        webView.backgroundColor = .black
        webView.isOpaque = false
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .done, target: self, action: #selector(done)
        )
    }

    @objc private func done() {
        dismiss(animated: true)
    }
}

final class StaffWebViewDelegate: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let capacitor: WebViewDelegationHandler
    private weak var controller: StaffBridgeViewController?
    private var destinations: [ObjectIdentifier: URL] = [:]

    init(forwardingTo capacitor: WebViewDelegationHandler, controller: StaffBridgeViewController) {
        self.capacitor = capacitor
        self.controller = controller
    }

    // Anything not handled here goes to Capacitor.
    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || capacitor.responds(to: aSelector)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        capacitor.responds(to: aSelector) ? capacitor : super.forwardingTarget(for: aSelector)
    }

    private static func isClinicSite(_ url: URL?) -> Bool {
        url?.host == "app.zenpawsdvm.com"
    }

    // MARK: Navigation

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // <a download> links, including files the page builds itself (blob:).
        if navigationAction.shouldPerformDownload || navigationAction.request.url?.scheme == "blob" {
            decisionHandler(.download)
            return
        }
        capacitor.webView(webView, decidePolicyFor: navigationAction, decisionHandler: decisionHandler)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let disposition = (navigationResponse.response as? HTTPURLResponse)?
            .value(forHTTPHeaderField: "Content-Disposition")?.lowercased() ?? ""
        if disposition.hasPrefix("attachment") || !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        capacitor.webView(webView, didFinish: navigation)
        controller?.pageDidFinishLoading()
    }

    // MARK: New tabs

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // The clinic's own pages open here, where staff are signed in; other
        // sites open in Safari.
        if Self.isClinicSite(navigationAction.request.url) {
            // Files (photos, PDFs) open in a viewer with a Done button;
            // in the main view there'd be no way back to the page.
            if navigationAction.request.url?.path.hasPrefix("/api/") == true, let controller {
                return controller.presentFileViewer(configuration: configuration)
            }
            webView.load(navigationAction.request)
            return nil
        }
        return capacitor.webView(webView, createWebViewWith: configuration, for: navigationAction, windowFeatures: windowFeatures)
    }

    // MARK: Downloads

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("downloads-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = suggestedFilename.isEmpty ? "download" : suggestedFilename
        let destination = folder.appendingPathComponent(name)
        destinations[ObjectIdentifier(download)] = destination
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = destinations.removeValue(forKey: ObjectIdentifier(download)) else { return }
        DispatchQueue.main.async { self.controller?.share(fileAt: url) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        destinations.removeValue(forKey: ObjectIdentifier(download))
        DispatchQueue.main.async {
            let alert = UIAlertController(title: "Download failed", message: error.localizedDescription, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            self.controller?.present(alert, animated: true)
        }
    }
}

private extension UIColor {
    /// Parses "rgb(r, g, b)" or "rgba(r, g, b, a)"; nil for transparent.
    convenience init?(cssRGB css: String) {
        let numbers = css
            .components(separatedBy: CharacterSet(charactersIn: "0123456789.").inverted)
            .compactMap { Double($0) }
        guard numbers.count >= 3 else { return nil }
        if numbers.count >= 4 && numbers[3] == 0 { return nil }
        self.init(red: numbers[0] / 255, green: numbers[1] / 255, blue: numbers[2] / 255, alpha: 1)
    }
}

/// Sign in with Apple for staff. The sign-in page passes a one-time nonce
/// from the server; Apple returns an identity token carrying it, which the
/// page sends back to the server to check and sign the staff member in. The
/// JavaScript name matches the client app's plugin so the site can use one
/// code path for both apps.
@objc(StaffAppleSignInPlugin)
public class StaffAppleSignInPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "StaffAppleSignInPlugin"
    public let jsName = "ZenPawsAppleSignIn"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
    ]

    private var pendingCall: CAPPluginCall?

    @objc func authorize(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce"), !nonce.isEmpty else {
            call.reject("A nonce is required")
            return
        }
        DispatchQueue.main.async {
            if let previous = self.pendingCall {
                previous.reject("Superseded by a new sign-in request", "1001")
            }
            self.pendingCall = call

            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.email, .fullName]
            request.nonce = nonce

            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            controller.performRequests()
        }
    }
}

extension StaffAppleSignInPlugin: ASAuthorizationControllerDelegate {
    public func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        guard let call = pendingCall else { return }
        pendingCall = nil
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let identityToken = String(data: tokenData, encoding: .utf8) else {
            call.reject("Apple did not return an identity token")
            return
        }
        call.resolve([
            "identityToken": identityToken,
            "user": credential.user,
            "email": credential.email ?? NSNull(),
            "givenName": credential.fullName?.givenName ?? NSNull(),
            "familyName": credential.fullName?.familyName ?? NSNull(),
        ])
    }

    public func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithError error: Error
    ) {
        guard let call = pendingCall else { return }
        pendingCall = nil
        let code = (error as? ASAuthorizationError)?.code
        if code == .canceled {
            call.reject("Sign in with Apple was cancelled", "1001")
        } else {
            call.reject(error.localizedDescription, String((error as NSError).code))
        }
    }
}

extension StaffAppleSignInPlugin: ASAuthorizationControllerPresentationContextProviding {
    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}

/// Acupuncture lens pictures kept on the phone, one folder per version of
/// the map, so the glasses can show a point while the phone is locked.
@MainActor
final class AcupointPictures {
    static let shared = AcupointPictures()

    private let root: URL? = FileManager.default
        .urls(for: .cachesDirectory, in: .userDomainMask).first?
        .appendingPathComponent("acupoint-pictures", isDirectory: true)
    private var folder: URL?
    private var memory: [String: UIImage] = [:]
    private static let versionKey = "acupointPicturesVersion"

    private init() {
        if let version = UserDefaults.standard.string(forKey: Self.versionKey) {
            folder = root?.appendingPathComponent(Self.safe(version), isDirectory: true)
        }
    }

    /// Switches to `version`, removing pictures from older versions.
    func use(version: String) {
        guard let root else { return }
        let target = root.appendingPathComponent(Self.safe(version), isDirectory: true)
        if folder != target {
            memory.removeAll()
            if let old = try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) {
                for url in old where url != target { try? FileManager.default.removeItem(at: url) }
            }
            folder = target
            UserDefaults.standard.set(version, forKey: Self.versionKey)
        }
        try? FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
    }

    func has(_ code: String) -> Bool {
        guard let url = file(for: code) else { return false }
        return FileManager.default.fileExists(atPath: url.path)
    }

    func save(_ png: Data, for code: String) {
        guard let url = file(for: code) else { return }
        try? png.write(to: url, options: .atomic)
    }

    func image(for code: String) -> UIImage? {
        if let cached = memory[code] { return cached }
        guard let url = file(for: code), let data = try? Data(contentsOf: url),
              let image = UIImage(data: data) else { return nil }
        memory[code] = image
        return image
    }

    private func file(for code: String) -> URL? {
        folder?.appendingPathComponent(Self.safe(code) + ".png")
    }

    private static func safe(_ name: String) -> String {
        String(name.map { $0.isLetter || $0.isNumber || $0 == "-" ? $0 : "_" })
    }
}
