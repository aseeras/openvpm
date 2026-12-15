import Foundation
import WatchConnectivity

/// Hands the staff member's sign-in to the ZenPaws VPM Apple Watch app.
///
/// The watch has no web page to sign in on, so the phone sends it the
/// clinic site's sign-in cookies over WatchConnectivity (end-to-end
/// encrypted between the paired devices). The watch keeps them in its
/// Keychain and calls the clinic system directly, so it also works on the
/// watch's own Wi-Fi or cellular. Signing out on the phone clears the
/// cookies, and the next hand-over signs the watch out too.
@available(iOS 17.0, *)
final class WatchSync: NSObject, WCSessionDelegate {
    static let shared = WatchSync()

    /// Sent to the watch as `cookies`: one dictionary per cookie.
    private var lastSent: [[String: Any]]? = nil

    func start() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
    }

    /// Sends the current sign-in, when it changed. Called after each page
    /// load (so signing in or out on the phone reaches the watch) and when
    /// the app comes to the front.
    func pushSignIn() {
        Task { @MainActor in
            let payload = await Self.cookiePayload()
            send(payload)
        }
    }

    @MainActor
    private func send(_ payload: [[String: Any]]) {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
        if let last = lastSent, NSArray(array: last).isEqual(to: payload) { return }
        do {
            try session.updateApplicationContext(["cookies": payload, "sentAt": Date().timeIntervalSince1970])
            lastSent = payload
        } catch {
            GlassesLog.add("watch: couldn't send sign-in: \(error.localizedDescription)")
        }
    }

    @MainActor
    static func cookiePayload() async -> [[String: Any]] {
        let cookies = await ClinicAssistant.signInCookies()
        return cookies.map { cookie in
            var item: [String: Any] = [
                "name": cookie.name,
                "value": cookie.value,
                "domain": cookie.domain,
                "path": cookie.path,
                "secure": cookie.isSecure,
            ]
            if let expires = cookie.expiresDate { item["expires"] = expires.timeIntervalSince1970 }
            return item
        }
        .sorted { ($0["name"] as? String ?? "") < ($1["name"] as? String ?? "") }
    }

    // MARK: WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        if activationState == .activated { pushSignIn() }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) {
        // Switching to another paired watch: start again with that one.
        lastSent = nil
        session.activate()
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        lastSent = nil
        pushSignIn()
    }

    /// The watch asks for the sign-in when it has none (first open) or the
    /// clinic system turned its sign-in down.
    func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        guard message["request"] as? String == "signIn" else {
            replyHandler([:])
            return
        }
        Task { @MainActor in
            let payload = await Self.cookiePayload()
            self.lastSent = payload
            replyHandler(["cookies": payload])
        }
    }
}
