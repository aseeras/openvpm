import SwiftUI

/// ZenPaws VPM on Apple Watch: today's house calls, each visit's details
/// (directions, call the client, mark arrived / start exam / finish), and
/// Ask ZenPaws, the clinic assistant by voice. It uses the sign-in of the
/// ZenPaws VPM iPhone app (`WatchSync.swift` on the phone hands it over).
@main
struct ZenPawsWatchApp: App {
    @StateObject private var signIn = WatchSignIn.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(signIn)
                .tint(Theme.accent)
        }
    }
}

enum Theme {
    /// The staff app's navy, lifted so it reads on a black watch face.
    static let accent = Color(red: 0.36, green: 0.66, blue: 0.86)
}

struct RootView: View {
    @EnvironmentObject private var signIn: WatchSignIn

    var body: some View {
        NavigationStack {
            if signIn.isSignedIn {
                TodayView()
            } else {
                SignedOutView()
            }
        }
        .task { signIn.start() }
    }
}

struct SignedOutView: View {
    @EnvironmentObject private var signIn: WatchSignIn

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                Image(systemName: "pawprint.fill")
                    .font(.title)
                    .foregroundStyle(Theme.accent)
                Text("ZenPaws VPM")
                    .font(.headline)
                Text("Open ZenPaws VPM on your iPhone and sign in. The watch signs in with it.")
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
                Button {
                    signIn.askPhone()
                } label: {
                    if signIn.asking {
                        ProgressView()
                    } else {
                        Text("Try again")
                    }
                }
                .disabled(signIn.asking)
                if let note = signIn.note {
                    Text(note)
                        .font(.caption2)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 4)
        }
    }
}
