import SwiftUI
import MapKit
import WatchKit

/// One visit: the pet and owner, directions, a call, and the next step.
struct VisitView: View {
    @State var visit: WatchVisit
    let onChange: () async -> Void

    @State private var working = false
    @State private var message: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(visit.patientName ?? "Visit")
                        .font(.title3.weight(.semibold))
                    if let line = visit.patientLine {
                        Text(line).font(.footnote).foregroundStyle(.secondary)
                    }
                    Text("\(visit.time) · \(visit.statusLabel)")
                        .font(.footnote)
                        .foregroundStyle(Theme.accent)
                }

                if !visit.alerts.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(visit.alerts, id: \.self) { alert in
                            Label(alert, systemImage: "exclamationmark.triangle.fill")
                                .font(.caption2)
                                .foregroundStyle(.orange)
                        }
                    }
                }

                if let type = visit.visitType {
                    Text(type).font(.footnote)
                }
                if let reason = visit.reason {
                    Text(reason).font(.footnote).foregroundStyle(.secondary)
                }

                if let client = visit.clientName {
                    Divider()
                    Text(client).font(.headline)
                    if let address = visit.address {
                        Text(address).font(.caption2).foregroundStyle(.secondary)
                    }
                }

                if let next = visit.next {
                    Button {
                        Task { await advance(to: next) }
                    } label: {
                        if working {
                            ProgressView()
                        } else {
                            Label(next.label, systemImage: icon(for: next.status))
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(working)
                }

                if let address = visit.address {
                    Button {
                        Task { await directions(to: address) }
                    } label: {
                        Label("Directions", systemImage: "car.fill")
                    }
                }

                if let phone = visit.phone, let url = Self.telURL(phone) {
                    Button {
                        WKApplication.shared().openSystemURL(url)
                    } label: {
                        Label("Call client", systemImage: "phone.fill")
                    }
                }

                NavigationLink {
                    AskView(visit: visit)
                } label: {
                    Label("Ask about this visit", systemImage: "waveform")
                }

                if let message {
                    Text(message)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 2)
        }
        .navigationTitle(visit.startTime)
    }

    private func icon(for status: String) -> String {
        switch status {
        case "checked_in": return "house.fill"
        case "in_exam": return "stethoscope"
        default: return "checkmark.circle.fill"
        }
    }

    private func advance(to next: WatchVisit.NextStep) async {
        working = true
        defer { working = false }
        do {
            try await ClinicAPI.setStatus(visitId: visit.id, status: next.status)
            WKInterfaceDevice.current().play(.success)
            message = "Saved: \(next.label)."
            await onChange()
            if let fresh = try? await ClinicAPI.today().visits.first(where: { $0.id == visit.id }) {
                visit = fresh
            }
        } catch {
            WKInterfaceDevice.current().play(.failure)
            message = error.localizedDescription
        }
    }

    private func directions(to address: String) async {
        do {
            let placemarks = try await CLGeocoder().geocodeAddressString(address)
            guard let place = placemarks.first else { throw ClinicError.message("Address not found.") }
            let item = MKMapItem(placemark: MKPlacemark(placemark: place))
            item.name = visit.clientName ?? visit.patientName
            item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDriving])
        } catch {
            message = "Maps couldn't find that address."
        }
    }

    static func telURL(_ phone: String) -> URL? {
        let digits = phone.filter { $0.isNumber || $0 == "+" }
        guard !digits.isEmpty else { return nil }
        return URL(string: "tel:\(digits)")
    }
}
