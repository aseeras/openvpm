import Foundation

/// Today's visits, as the clinic system sends them (`/api/watch/today`).
struct WatchDay: Decodable {
    let date: String
    let visits: [WatchVisit]
}

struct WatchVisit: Decodable, Identifiable, Hashable {
    struct NextStep: Decodable, Hashable {
        let status: String
        let label: String
    }

    let id: String
    let time: String
    let status: String
    let statusLabel: String
    let visitType: String?
    let reason: String?
    let patientName: String?
    let patientLine: String?
    let alerts: [String]
    let clientName: String?
    let phone: String?
    let address: String?
    let next: NextStep?

    /// The start of "9:00 AM–10:00 AM", for the list.
    var startTime: String {
        time.components(separatedBy: "–").first ?? time
    }

    var isDone: Bool { status == "checked_out" }
}

struct AssistantReply {
    let answer: String
}

enum ClinicError: LocalizedError {
    case signedOut
    case message(String)

    var errorDescription: String? {
        switch self {
        case .signedOut: return "Open ZenPaws VPM on your iPhone and sign in."
        case .message(let text): return text
        }
    }
}

/// Calls the clinic system with the sign-in the iPhone handed over.
@MainActor
enum ClinicAPI {
    static let baseURL = URL(string: "https://app.zenpawsdvm.com")!

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        // The watch sends the phone's cookies itself.
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    static func today() async throws -> WatchDay {
        let data = try await send("api/watch/today", method: "GET", body: nil, timeout: 20)
        do {
            return try JSONDecoder().decode(WatchDay.self, from: data)
        } catch {
            throw ClinicError.message("The schedule couldn't be read. Try again.")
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

        var request = URLRequest(url: baseURL.appendingPathComponent(path))
        request.httpMethod = method
        request.timeoutInterval = timeout
        request.setValue("staff-watch", forHTTPHeaderField: "X-OpenVPM-Client")
        request.setValue(baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")),
                         forHTTPHeaderField: "Origin")
        for (name, value) in HTTPCookie.requestHeaderFields(with: signIn.cookies) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw ClinicError.message("Couldn't reach the clinic system. Check the connection and try again.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 {
            signIn.signInRejected()
            throw ClinicError.signedOut
        }
        guard (200..<300).contains(status) else {
            let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            let text = (json?["error"] as? String) ?? (json?["answer"] as? String)
            throw ClinicError.message(text ?? "Something went wrong. Try again.")
        }
        return data
    }
}
