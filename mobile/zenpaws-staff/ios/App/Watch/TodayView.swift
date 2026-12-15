import SwiftUI

/// Today's visits in order, with Ask ZenPaws at the top.
struct TodayView: View {
    @State private var day: WatchDay?
    @State private var error: String?
    @State private var loading = false
    /// Opened from the Ask ZenPaws complication.
    @State private var openAsk = false

    var body: some View {
        List {
            Section {
                NavigationLink {
                    AskView(visit: nil)
                } label: {
                    Label("Ask ZenPaws", systemImage: "waveform")
                        .foregroundStyle(Theme.accent)
                }
            }

            if let error {
                Section {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    Button("Try again") { Task { await load() } }
                }
            }

            if let day {
                Section {
                    if day.visits.isEmpty {
                        Text("No visits today.")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(day.visits) { visit in
                        NavigationLink(value: visit) {
                            VisitRow(visit: visit)
                        }
                    }
                } header: {
                    Text(day.visits.isEmpty ? "Today" : "Today · \(day.visits.count) visit\(day.visits.count == 1 ? "" : "s")")
                }
            } else if loading {
                ProgressView()
                    .frame(maxWidth: .infinity)
            }
        }
        .navigationTitle("ZenPaws")
        .navigationDestination(for: WatchVisit.self) { visit in
            VisitView(visit: visit) { await load() }
        }
        .navigationDestination(isPresented: $openAsk) {
            AskView(visit: nil)
        }
        .onOpenURL { url in
            if url.scheme == "zenpawswatch", url.host == "ask" { openAsk = true }
        }
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            day = try await ClinicAPI.today()
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct VisitRow: View {
    let visit: WatchVisit

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(visit.startTime)
                    .font(.headline)
                Spacer()
                Text(visit.statusLabel)
                    .font(.caption2)
                    .foregroundStyle(visit.isDone ? Color.secondary : Theme.accent)
            }
            Text(visit.patientName ?? visit.clientName ?? "Visit")
                .font(.body)
                .lineLimit(1)
            if let type = visit.visitType {
                Text(type)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .opacity(visit.isDone ? 0.6 : 1)
        .padding(.vertical, 2)
    }
}
