import SwiftUI
import WidgetKit

/// Watch-face complication: the visit under way or the next one today
/// (time, pet, visit type), moving on to the next visit by itself. Tapping
/// it opens ZenPaws VPM on the watch.
@main
struct ZenPawsComplications: WidgetBundle {
    var body: some Widget {
        NextVisitComplication()
        VisitsTodayComplication()
        AskZenPawsComplication()
    }
}

struct NextVisitComplication: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextVisit", provider: NextVisitProvider()) { entry in
            NextVisitView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Next visit")
        .description("Your next ZenPaws visit today.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular, .accessoryInline, .accessoryCorner])
    }
}

struct NextVisitEntry: TimelineEntry {
    enum Kind {
        case visit(WatchVisit, more: Int)
        case doneForToday
        case signedOut
        case unknown
    }

    let date: Date
    let kind: Kind
    /// Visits finished (or past their end) by `date`, and all of today's.
    var finished = 0
    var total = 0
}

struct NextVisitProvider: TimelineProvider {
    func placeholder(in context: Context) -> NextVisitEntry {
        NextVisitEntry(date: Date(), kind: .visit(Self.sample, more: 2), finished: 1, total: 4)
    }

    func getSnapshot(in context: Context, completion: @escaping (NextVisitEntry) -> Void) {
        if context.isPreview {
            completion(placeholder(in: context))
            return
        }
        let now = Date()
        completion(Self.entry(for: WatchKeychain.today(), at: now))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NextVisitEntry>) -> Void) {
        Task {
            let now = Date()
            let cookies = WatchKeychain.cookies()
            guard !cookies.isEmpty else {
                completion(Timeline(entries: [NextVisitEntry(date: now, kind: .signedOut)],
                                    policy: .after(now.addingTimeInterval(30 * 60))))
                return
            }
            var day: WatchDay?
            do {
                day = try await ClinicRequest.today(cookies: cookies)
            } catch ClinicError.signedOut {
                completion(Timeline(entries: [NextVisitEntry(date: now, kind: .signedOut)],
                                    policy: .after(now.addingTimeInterval(30 * 60))))
                return
            } catch {
                // Offline: use the last schedule read, if it is today's.
                day = WatchKeychain.today()
            }
            completion(Self.timeline(for: day, from: now))
        }
    }

    /// One entry now and one as each visit starts and ends, so the face
    /// moves on through the day without the network; then a fresh read.
    static func timeline(for day: WatchDay?, from now: Date) -> Timeline<NextVisitEntry> {
        guard let day else {
            return Timeline(entries: [NextVisitEntry(date: now, kind: .unknown)],
                            policy: .after(now.addingTimeInterval(15 * 60)))
        }
        var moments: [Date] = [now]
        for visit in day.visits {
            for moment in [visit.startDate, visit.endDate].compactMap({ $0 }) where moment > now {
                moments.append(moment)
            }
        }
        moments = Array(Set(moments)).sorted().prefix(24).map { $0 }
        let entries = moments.map { entry(for: day, at: $0) }
        // Read the schedule again within 30 minutes, so new bookings and
        // status changes made elsewhere show up.
        return Timeline(entries: entries, policy: .after(now.addingTimeInterval(30 * 60)))
    }

    static func entry(for day: WatchDay?, at moment: Date) -> NextVisitEntry {
        guard let day else { return NextVisitEntry(date: moment, kind: .unknown) }
        let finished = day.visits.filter { visit in
            visit.isDone || (visit.endDate.map { $0 <= moment } ?? false)
        }.count
        if let visit = day.visitToShow(at: moment) {
            return NextVisitEntry(date: moment, kind: .visit(visit, more: day.remaining(after: visit)),
                                  finished: finished, total: day.visits.count)
        }
        return NextVisitEntry(date: moment, kind: .doneForToday, finished: finished, total: day.visits.count)
    }

    static let sample = WatchVisit(
        id: "sample", time: "10:00 AM–11:00 AM", startsAt: nil, endsAt: nil,
        status: "confirmed", statusLabel: "Confirmed", visitType: "Acupuncture",
        reason: nil, patientName: "Bear", patientLine: nil, alerts: [],
        clientName: "Smith", phone: nil, address: nil, next: nil
    )
}

struct NextVisitView: View {
    let entry: NextVisitEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch entry.kind {
        case .visit(let visit, let more):
            visitView(visit, more: more)
        case .doneForToday:
            message(short: "Done", long: "No more visits today", icon: "checkmark.circle")
        case .signedOut:
            message(short: "Sign in", long: "Open ZenPaws VPM on iPhone", icon: "iphone")
        case .unknown:
            message(short: "—", long: "Open ZenPaws to load today", icon: "pawprint")
        }
    }

    @ViewBuilder
    private func visitView(_ visit: WatchVisit, more: Int) -> some View {
        let pet = visit.patientName ?? visit.clientName ?? "Visit"
        switch family {
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 4) {
                    Image(systemName: "pawprint.fill")
                    Text(visit.startTime).fontWeight(.semibold)
                    if visit.status == "checked_in" || visit.status == "in_exam" {
                        Text("· now").foregroundStyle(.secondary)
                    }
                }
                .font(.headline)
                .widgetAccentable()
                Text(pet).font(.body).lineLimit(1)
                Text([visit.visitType, more > 0 ? "+\(more) more" : nil].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        case .accessoryCircular:
            VStack(spacing: 0) {
                Image(systemName: "pawprint.fill").font(.caption2).widgetAccentable()
                Text(Self.compact(visit.startTime))
                    .font(.system(.body, design: .rounded).weight(.semibold))
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
            }
        case .accessoryCorner:
            Image(systemName: "pawprint.fill")
                .font(.title3)
                .widgetAccentable()
                .widgetLabel {
                    Text("\(Self.compact(visit.startTime)) \(pet)")
                }
        default:
            Text("\(Self.compact(visit.startTime)) \(pet)")
        }
    }

    @ViewBuilder
    private func message(short: String, long: String, icon: String) -> some View {
        switch family {
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Label("ZenPaws", systemImage: "pawprint.fill").font(.headline).widgetAccentable()
                Text(long).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        case .accessoryCircular:
            VStack(spacing: 0) {
                Image(systemName: icon).widgetAccentable()
                Text(short).font(.caption2).minimumScaleFactor(0.6).lineLimit(1)
            }
        case .accessoryCorner:
            Image(systemName: icon)
                .font(.title3)
                .widgetAccentable()
                .widgetLabel { Text(long) }
        default:
            Text(long)
        }
    }

    /// "10:00 AM" → "10:00", to fit a small circle.
    static func compact(_ time: String) -> String {
        time.replacingOccurrences(of: " AM", with: "").replacingOccurrences(of: " PM", with: "")
    }
}

// MARK: Visits today

/// How the day is going: visits done out of today's total.
struct VisitsTodayComplication: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "VisitsToday", provider: NextVisitProvider()) { entry in
            VisitsTodayView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Visits today")
        .description("How many of today's ZenPaws visits are done.")
        .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline, .accessoryRectangular])
    }
}

struct VisitsTodayView: View {
    let entry: NextVisitEntry
    @Environment(\.widgetFamily) private var family

    private var known: Bool {
        switch entry.kind {
        case .signedOut, .unknown: return false
        default: return true
        }
    }

    private var progress: Double {
        entry.total == 0 ? 0 : Double(entry.finished) / Double(entry.total)
    }

    var body: some View {
        switch family {
        case .accessoryCircular:
            if known {
                Gauge(value: progress) {
                    Image(systemName: "pawprint.fill")
                } currentValueLabel: {
                    Text("\(entry.finished)/\(entry.total)")
                        .minimumScaleFactor(0.5)
                }
                .gaugeStyle(.accessoryCircularCapacity)
                .widgetAccentable()
            } else {
                Image(systemName: "pawprint.fill").font(.title3).widgetAccentable()
            }
        case .accessoryCorner:
            Image(systemName: "pawprint.fill")
                .font(.title3)
                .widgetAccentable()
                .widgetLabel {
                    if known {
                        Gauge(value: progress) { Text("Visits") } currentValueLabel: {
                            Text("\(entry.finished)/\(entry.total)")
                        }
                    } else {
                        Text("ZenPaws")
                    }
                }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Label("Visits today", systemImage: "pawprint.fill")
                    .font(.headline)
                    .widgetAccentable()
                if known {
                    Text(entry.total == 0 ? "No visits today" : "\(entry.finished) of \(entry.total) done")
                        .font(.body)
                    Gauge(value: progress) { EmptyView() }
                        .gaugeStyle(.accessoryLinearCapacity)
                } else {
                    Text("Open ZenPaws to load today").font(.caption).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            Text(known ? "ZenPaws \(entry.finished)/\(entry.total) visits" : "ZenPaws")
        }
    }
}

// MARK: Ask ZenPaws

/// One tap from the watch face to the clinic assistant.
struct AskZenPawsComplication: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AskZenPaws", provider: AskProvider()) { _ in
            AskZenPawsView()
                .containerBackground(.fill.tertiary, for: .widget)
                .widgetURL(URL(string: "zenpawswatch://ask"))
        }
        .configurationDisplayName("Ask ZenPaws")
        .description("Opens the ZenPaws assistant.")
        .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline, .accessoryRectangular])
    }
}

struct AskEntry: TimelineEntry {
    let date: Date
}

struct AskProvider: TimelineProvider {
    func placeholder(in context: Context) -> AskEntry { AskEntry(date: Date()) }
    func getSnapshot(in context: Context, completion: @escaping (AskEntry) -> Void) {
        completion(AskEntry(date: Date()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<AskEntry>) -> Void) {
        completion(Timeline(entries: [AskEntry(date: Date())], policy: .never))
    }
}

struct AskZenPawsView: View {
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) {
                    Image(systemName: "pawprint.fill").font(.title3)
                    Text("Ask").font(.caption2.weight(.semibold))
                }
                .widgetAccentable()
            }
        case .accessoryCorner:
            Image(systemName: "pawprint.fill")
                .font(.title3)
                .widgetAccentable()
                .widgetLabel { Text("Ask ZenPaws") }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Label("Ask ZenPaws", systemImage: "pawprint.fill")
                    .font(.headline)
                    .widgetAccentable()
                Text("Your day, a patient, a change")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            Text("Ask ZenPaws")
        }
    }
}
