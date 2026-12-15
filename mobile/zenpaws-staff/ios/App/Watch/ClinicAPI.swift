import Foundation
import WidgetKit

struct AssistantReply {
    let answer: String
    /// The assistant wants to save a change and waits for a Yes.
    let needsApproval: Bool
}

/// One turn of a conversation with the assistant.
struct AssistantTurn: Identifiable, Hashable {
    let id = UUID()
    let role: String // "user" or "assistant"
    let content: String
}

/// The watch app's calls to the clinic system, with the sign-in the iPhone
/// handed over. A turned-down sign-in makes the watch ask the phone again.
@MainActor
enum ClinicAPI {
    static func today() async throws -> WatchDay {
        let signIn = WatchSignIn.shared
        guard signIn.isSignedIn else { throw ClinicError.signedOut }
        do {
            let day = try await ClinicRequest.today(cookies: signIn.cookies)
            WidgetCenter.shared.reloadAllTimelines()
            return day
        } catch ClinicError.signedOut {
            signIn.signInRejected()
            throw ClinicError.signedOut
        }
    }

    static func setStatus(visitId: String, status: String) async throws {
        _ = try await send("api/watch/visit-status", method: "POST",
                           body: ["id": visitId, "status": status], timeout: 20)
    }

    /// Asks the clinic assistant, the same one as the Ask button on the
    /// clinic site. `history` holds the earlier turns of this conversation
    /// (oldest first). `approved` runs the change proposed in the last answer,
    /// after the staff member tapped Yes.
    static func ask(_ question: String, history: [AssistantTurn] = [], visit: WatchVisit? = nil,
                    approved: Bool = false) async throws -> AssistantReply {
        var body: [String: Any] = ["question": question]
        if !history.isEmpty {
            body["history"] = history.suffix(20).map { ["role": $0.role, "content": $0.content] }
        }
        if let visit { body["context"] = ["appointmentId": visit.id] }
        if approved { body["approved"] = true }
        let data = try await send("api/watch/ask", method: "POST", body: body, timeout: 60)
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard let answer = json?["answer"] as? String, !answer.isEmpty else {
            throw ClinicError.message("I couldn't get an answer. Try again.")
        }
        return AssistantReply(answer: answer, needsApproval: json?["needsApproval"] as? Bool == true)
    }

    private static func send(_ path: String, method: String, body: [String: Any]?, timeout: TimeInterval) async throws -> Data {
        let signIn = WatchSignIn.shared
        guard signIn.isSignedIn else { throw ClinicError.signedOut }
        let (data, status) = try await ClinicRequest.send(path, method: method, body: body,
                                                          timeout: timeout, cookies: signIn.cookies)
        if status == 401 {
            signIn.signInRejected()
            throw ClinicError.signedOut
        }
        guard (200..<300).contains(status) else { throw ClinicRequest.failure(data) }
        return data
    }
}
