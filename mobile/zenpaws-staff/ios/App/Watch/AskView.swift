import SwiftUI
import AVFoundation
import WatchKit

/// Ask ZenPaws: speak (or scribble) a question for the clinic assistant.
/// The answer shows on screen and is read aloud. Read-only, like Siri on
/// the phone: nothing in the chart changes from the watch's assistant.
struct AskView: View {
    let visit: WatchVisit?

    @State private var question = ""
    @State private var answer: String?
    @State private var asked: String?
    @State private var thinking = false
    @StateObject private var voice = Voice()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                TextField(visit == nil ? "Ask ZenPaws" : "Ask about \(visit?.patientName ?? "this visit")",
                          text: $question)
                    .submitLabel(.send)
                    .onSubmit { Task { await ask() } }
                    .disabled(thinking)

                if answer == nil && !thinking {
                    Text(visit == nil
                         ? "Try “What does my day look like?” or “What needs my attention?”"
                         : "Try “Any allergies?” or “What did we do last time?”")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    if visit == nil {
                        Button("My day") { Task { await ask("What does my day look like? List my visits in order with the time, pet, client and town.") } }
                        Button("Needs my attention") { Task { await ask("What needs my attention?") } }
                    }
                }

                if thinking {
                    HStack {
                        ProgressView()
                        Text("Thinking…").font(.footnote)
                    }
                }

                if let asked {
                    Text(asked)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                if let answer {
                    Text(answer)
                        .font(.body)
                    HStack {
                        Button {
                            voice.toggle(answer)
                        } label: {
                            Image(systemName: voice.speaking ? "stop.fill" : "speaker.wave.2.fill")
                        }
                        Button {
                            self.answer = nil
                            self.asked = nil
                            voice.stop()
                        } label: {
                            Image(systemName: "arrow.counterclockwise")
                        }
                    }
                }
            }
            .padding(.horizontal, 2)
        }
        .navigationTitle("Ask ZenPaws")
        .onDisappear { voice.stop() }
    }

    private func ask(_ preset: String? = nil) async {
        let text = (preset ?? question).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !thinking else { return }
        thinking = true
        answer = nil
        asked = text
        question = ""
        voice.stop()
        defer { thinking = false }
        do {
            let reply = try await ClinicAPI.ask(text, visit: visit)
            answer = reply.answer
            WKInterfaceDevice.current().play(.notification)
            voice.speak(reply.answer)
        } catch {
            answer = error.localizedDescription
            WKInterfaceDevice.current().play(.failure)
        }
    }
}

/// Reads answers aloud through the watch speaker (or connected AirPods).
@MainActor
final class Voice: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    @Published private(set) var speaking = false
    private let synthesizer = AVSpeechSynthesizer()

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    func speak(_ text: String) {
        stop()
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = AVSpeechSynthesisVoice(language: "en-US")
        synthesizer.speak(utterance)
        speaking = true
    }

    func toggle(_ text: String) {
        if speaking { stop() } else { speak(text) }
    }

    func stop() {
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        speaking = false
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in self.speaking = false }
    }
}
