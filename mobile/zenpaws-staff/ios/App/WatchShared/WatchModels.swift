import Foundation

// Shared by the watch app and its watch-face complication.

/// Today's visits, as the clinic system sends them (`/api/watch/today`).
struct WatchDay: Codable {
    let date: String
    let visits: [WatchVisit]
}

struct WatchVisit: Codable, Identifiable, Hashable {
    struct NextStep: Codable, Hashable {
        let status: String
        let label: String
    }

    let id: String
    let time: String
    let startsAt: String?
    let endsAt: String?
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

    var startDate: Date? { startsAt.flatMap(WatchVisit.parse) }
    var endDate: Date? { endsAt.flatMap(WatchVisit.parse) }

    private static func parse(_ value: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    }
}

extension WatchDay {
    /// The visit to show on the watch face at `moment`: the one under way,
    /// or else the next one not yet finished.
    func visitToShow(at moment: Date) -> WatchVisit? {
        let open = visits.filter { !$0.isDone }
        if let current = open.first(where: { visit in
            guard let start = visit.startDate, let end = visit.endDate else { return false }
            return start <= moment && moment < end
        }) {
            return current
        }
        return open.first { visit in
            guard let start = visit.startDate else { return false }
            return start >= moment
        }
    }

    /// Visits still to come after the one shown.
    func remaining(after visit: WatchVisit) -> Int {
        guard let index = visits.firstIndex(of: visit) else { return 0 }
        return visits[(index + 1)...].filter { !$0.isDone }.count
    }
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
