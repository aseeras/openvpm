import Foundation
import WidgetKit

struct AssistantReply {
    let answer: String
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

    /// Asks the clinic assistant, read-only, the same as Siri on the phone.
    static func ask(_ question: String, visit: WatchVisit? = nil) async throws -> AssistantReply {
        var body: [String: Any] = ["question": question]
        if let visit { body["context"] = ["appointmentId": visit.id] }
        let data = try await send("api/assistant/ask", method: "POST", body: body, timeout: 60)
        let answer = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["answer"] as? String
        guard let answer, !answer.isEmpty else {
            throw ClinicError.message("I couldn't get an answer. Try again.")
        }
        return AssistantReply(answer: answer)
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
