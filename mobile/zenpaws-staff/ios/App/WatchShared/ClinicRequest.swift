import Foundation

/// One call to the clinic system with the watch's sign-in cookies.
enum ClinicRequest {
    static let baseURL = URL(string: "https://app.zenpawsdvm.com")!

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        // The watch sends the phone's cookies itself.
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    /// The response body and HTTP status.
    static func send(_ path: String, method: String, body: [String: Any]?, timeout: TimeInterval,
                     cookies: [HTTPCookie]) async throws -> (Data, Int) {
        var request = URLRequest(url: baseURL.appendingPathComponent(path))
        request.httpMethod = method
        request.timeoutInterval = timeout
        request.setValue("staff-watch", forHTTPHeaderField: "X-OpenVPM-Client")
        request.setValue(baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")),
                         forHTTPHeaderField: "Origin")
        for (name, value) in HTTPCookie.requestHeaderFields(with: cookies) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        do {
            let (data, response) = try await session.data(for: request)
            return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
        } catch {
            throw ClinicError.message("Couldn't reach the clinic system. Check the connection and try again.")
        }
    }

    /// Today's visits; also kept as the last schedule read.
    static func today(cookies: [HTTPCookie]) async throws -> WatchDay {
        let (data, status) = try await send("api/watch/today", method: "GET", body: nil, timeout: 20, cookies: cookies)
        if status == 401 { throw ClinicError.signedOut }
        guard (200..<300).contains(status) else { throw failure(data) }
        guard let day = try? JSONDecoder().decode(WatchDay.self, from: data) else {
            throw ClinicError.message("The schedule couldn't be read. Try again.")
        }
        WatchKeychain.saveToday(day)
        return day
    }

    static func failure(_ data: Data) -> ClinicError {
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        let text = (json?["error"] as? String) ?? (json?["answer"] as? String)
        return .message(text ?? "Something went wrong. Try again.")
    }
}
