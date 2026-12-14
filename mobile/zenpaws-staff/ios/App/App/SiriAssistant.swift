import AppIntents
import Foundation
import WebKit

/// Siri and Shortcuts actions for the clinic assistant.
///
/// "Hey Siri, ask ZenPaws" (or "ask ZenPaws VPM") asks for a question, sends it to the clinic
/// system with the sign-in the app already holds, and Siri reads the answer
/// aloud. Answers are read-only: nothing in the chart can be changed by
/// voice. If nobody is signed in on this phone, Siri says to open the app.
@available(iOS 17.0, *)
enum ClinicAssistant {
    static let baseURL = URL(string: "https://app.zenpawsdvm.com")!

    /// `context` names what is open in the app (`patientId`,
    /// `appointmentId`) so "this patient" works from the glasses.
    static func ask(_ question: String, context: [String: String] = [:]) async -> String {
        await reply(to: question, context: context).answer
    }

    /// The assistant's answer, and whether it wants to make a change that
    /// needs the staff member's yes. `confirm` lets it propose changes
    /// (glasses mode asks aloud); `approved` runs the proposed change in
    /// `history` after a yes. Siri sends neither, so it stays read-only.
    struct Reply {
        let answer: String
        let needsApproval: Bool
        /// The acupuncture point the answer is about ("ST-36"), so glasses
        /// with a display can show its picture.
        var acupoint: String? = nil
    }

    static func reply(
        to question: String,
        context: [String: String] = [:],
        confirm: Bool = false,
        approved: Bool = false,
        history: [(role: String, content: String)] = []
    ) async -> Reply {
        let cookies = await signInCookies()
        guard !cookies.isEmpty else {
            return Reply(answer: "Open ZenPaws VPM and sign in first, then ask again.", needsApproval: false)
        }

        var request = URLRequest(url: baseURL.appendingPathComponent("api/assistant/ask"))
        request.httpMethod = "POST"
        request.timeoutInterval = 45
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")),
                         forHTTPHeaderField: "Origin")
        request.setValue(confirm ? "staff-ios-glasses" : "staff-ios-siri", forHTTPHeaderField: "X-OpenVPM-Client")
        for (name, value) in HTTPCookie.requestHeaderFields(with: cookies) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        var body: [String: Any] = ["question": question]
        if !context.isEmpty { body["context"] = context }
        if confirm { body["confirm"] = true }
        if approved {
            body["approved"] = true
            body["history"] = history.map { ["role": $0.role, "content": $0.content] }
        }
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, _) = try await URLSession.shared.data(for: request)
            if let body = try JSONSerialization.jsonObject(with: data) as? [String: Any],
               let answer = body["answer"] as? String,
               !answer.isEmpty {
                let acupoint = (body["acupoint"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                return Reply(answer: answer, needsApproval: body["needsApproval"] as? Bool == true, acupoint: acupoint)
            }
            return Reply(answer: "I couldn't get an answer. Try again in the app.", needsApproval: false)
        } catch {
            return Reply(answer: "I couldn't reach the clinic system. Check your connection and try again.", needsApproval: false)
        }
    }

    /// The clinic site's cookies from the app's web view, which hold the
    /// staff member's sign-in. Kept from the last read, because with the
    /// phone locked the web view's cookie store may not answer.
    @MainActor private static var lastCookies: [HTTPCookie] = []

    @MainActor
    static func refreshSignInCookies() async {
        _ = await signInCookies()
    }

    @MainActor
    static func signInCookies() async -> [HTTPCookie] {
        let read = await withTimeout(3) { await WKWebsiteDataStore.default().httpCookieStore.allCookies() }
        guard let all = read else {
            GlassesLog.add("cookies: store didn't answer, using saved sign-in")
            return lastCookies
        }
        let host = baseURL.host ?? ""
        let mine = all.filter { cookie in
            let domain = cookie.domain.hasPrefix(".") ? String(cookie.domain.dropFirst()) : cookie.domain
            return host == domain || host.hasSuffix("." + domain)
        }
        if mine.isEmpty { return lastCookies }
        lastCookies = mine
        return mine
    }
}

@available(iOS 17.0, *)
extension ClinicAssistant {
    /// Saves a photo to a patient's chart as a clinical photo, the same as
    /// the page's upload, straight from the app so it works with the phone
    /// locked. Returns what to say.
    @MainActor
    static func uploadClinicalPhoto(_ jpeg: Data, patientId: String) async -> String {
        let cookies = await signInCookies()
        guard !cookies.isEmpty else { return "Open ZenPaws on the phone and sign in, then try again." }
        let boundary = "zenpaws-\(UUID().uuidString)"
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
        }
        field("category", "patient-photos")
        field("purpose", "clinical")
        field("patientId", patientId)
        body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"glasses-photo.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".utf8))
        body.append(jpeg)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))

        var request = URLRequest(url: baseURL.appendingPathComponent("api/upload"))
        request.httpMethod = "POST"
        request.timeoutInterval = 60
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.setValue(UUID().uuidString, forHTTPHeaderField: "Idempotency-Key")
        request.setValue(baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")),
                         forHTTPHeaderField: "Origin")
        for (name, value) in HTTPCookie.requestHeaderFields(with: cookies) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        do {
            let (data, response) = try await URLSession.shared.upload(for: request, from: body)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) { return "Photo saved to the chart." }
            let error = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            GlassesLog.add("photo upload \(status): \(error ?? "no message")")
            return "The photo didn't save. Check the phone."
        } catch {
            GlassesLog.add("photo upload: \(error.localizedDescription)")
            return "The photo didn't save. Check the connection and try again."
        }
    }
}

@available(iOS 17.0, *)
struct AskClinicAssistantIntent: AppIntent {
    static var title: LocalizedStringResource = "Ask the Assistant"
    static var description = IntentDescription(
        "Ask the clinic assistant about your day, a patient or what needs your attention. Answers are read-only."
    )
    static var openAppWhenRun = false

    @Parameter(title: "Question", requestValueDialog: "What would you like to know?")
    var question: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let answer = await ClinicAssistant.ask(question)
        return .result(dialog: IntentDialog(stringLiteral: answer))
    }
}

@available(iOS 17.0, *)
struct MyDayIntent: AppIntent {
    static var title: LocalizedStringResource = "My Day"
    static var description = IntentDescription("Hear today's visits in order.")
    static var openAppWhenRun = false

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let answer = await ClinicAssistant.ask(
            "What does my day look like? List my visits in order with the time, pet, client and town."
        )
        return .result(dialog: IntentDialog(stringLiteral: answer))
    }
}

@available(iOS 17.0, *)
struct NeedsAttentionIntent: AppIntent {
    static var title: LocalizedStringResource = "What Needs My Attention"
    static var description = IntentDescription(
        "Hear unread messages, replies to approve, labs to review and unsigned notes."
    )
    static var openAppWhenRun = false

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let answer = await ClinicAssistant.ask("What needs my attention?")
        return .result(dialog: IntentDialog(stringLiteral: answer))
    }
}

/// Phrases Siri recognizes with no setup. Each must include the app name.
@available(iOS 17.0, *)
struct ClinicAssistantShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AskClinicAssistantIntent(),
            phrases: [
                "Ask \(.applicationName)",
                "Ask the \(.applicationName) assistant",
                "Ask \(.applicationName) a question",
            ],
            shortTitle: "Ask the Assistant",
            systemImageName: "sparkles"
        )
        AppShortcut(
            intent: MyDayIntent(),
            phrases: [
                "My day in \(.applicationName)",
                "What's my day in \(.applicationName)",
            ],
            shortTitle: "My Day",
            systemImageName: "calendar"
        )
        AppShortcut(
            intent: NeedsAttentionIntent(),
            phrases: [
                "What needs my attention in \(.applicationName)",
            ],
            shortTitle: "Needs My Attention",
            systemImageName: "tray"
        )
    }
}
