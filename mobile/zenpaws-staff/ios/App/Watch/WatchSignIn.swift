import Foundation
import WidgetKit
import WatchConnectivity

/// The staff member's sign-in on the watch: the clinic site's cookies, sent
/// by the iPhone app and kept in the watch's Keychain.
@MainActor
final class WatchSignIn: NSObject, ObservableObject {
    static let shared = WatchSignIn()

    @Published private(set) var cookies: [HTTPCookie] = []
    @Published private(set) var asking = false
    @Published private(set) var note: String? = nil

    var isSignedIn: Bool { !cookies.isEmpty }

    private var started = false

    override init() {
        super.init()
        cookies = WatchKeychain.cookies()
    }

    func start() {
        guard !started else { return }
        started = true
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// Asks the iPhone for its sign-in now (it must be nearby).
    func askPhone() {
        let session = WCSession.default
        guard session.activationState == .activated else {
            start()
            note = "Connecting to your iPhone…"
            return
        }
        guard session.isReachable else {
            note = "Your iPhone isn't reachable. Keep it nearby with ZenPaws VPM signed in."
            return
        }
        asking = true
        note = nil
        session.sendMessage(["request": "signIn"], replyHandler: { reply in
            let payload = reply["cookies"] as? [[String: Any]]
            Task { @MainActor in
                self.asking = false
                if let payload { self.adopt(payload) }
                if self.cookies.isEmpty {
                    self.note = "Your iPhone isn't signed in. Open ZenPaws VPM there and sign in."
                }
            }
        }, errorHandler: { _ in
            Task { @MainActor in
                self.asking = false
                self.note = "Couldn't reach your iPhone. Open ZenPaws VPM there and try again."
            }
        })
    }

    /// The clinic system turned the sign-in down: forget it and ask again.
    func signInRejected() {
        cookies = []
        WatchKeychain.saveCookies([])
        WidgetCenter.shared.reloadAllTimelines()
        askPhone()
    }

    fileprivate func adopt(_ payload: [[String: Any]]) {
        cookies = WatchKeychain.parse(payload)
        WatchKeychain.saveCookies(cookies.isEmpty ? [] : payload)
        WidgetCenter.shared.reloadAllTimelines()
    }
}

extension WatchSignIn: WCSessionDelegate {
    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        let context = session.receivedApplicationContext
        Task { @MainActor in
            if let payload = context["cookies"] as? [[String: Any]] {
                self.adopt(payload)
            }
            if self.cookies.isEmpty, session.isReachable { self.askPhone() }
        }
    }

    /// The phone sends a new sign-in after the staff member signs in or out.
    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        guard let payload = applicationContext["cookies"] as? [[String: Any]] else { return }
        Task { @MainActor in self.adopt(payload) }
    }
}
