import SwiftUI
import AVFoundation
import WatchKit

/// Ask ZenPaws: a conversation with the clinic assistant, the same one as
/// the Ask button on the clinic site. Speak (or scribble) a question, ask
/// follow-ups, and tap Yes when it offers to save a change. Answers are
/// read aloud; the speaker button stops or repeats them.
struct AskView: View {
    let visit: WatchVisit?

    @State private var question = ""
    @State private var turns: [AssistantTurn] = []
    @State private var thinking = false
    @State private var awaitingYes = false
    @StateObject private var voice = Voice()

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if turns.isEmpty && !thinking {
                        Text(visit == nil
                             ? "Ask about your day, a patient, open times or what needs your attention."
                             : "Ask about \(visit?.patientName ?? "this visit"): allergies, last visit, what to bring.")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        if visit == nil {
                            Button("My day") { Task { await ask("What does my day look like?") } }
                            Button("Needs my attention") { Task { await ask("What needs my attention?") } }
                        } else {
                            Button("Summary") { Task { await ask("Give me a quick summary of this patient before the visit.") } }
                        }
                    }

                    ForEach(turns) { turn in
                        TurnBubble(turn: turn)
                            .id(turn.id)
                    }

                    if thinking {
                        HStack {
                            ProgressView()
                            Text("Thinking…").font(.footnote)
                        }
                        .id("thinking")
                    }

                    if awaitingYes && !thinking {
                        HStack {
                            Button {
                                Task { await ask("Yes, save it.", approved: true) }
                            } label: {
                                Label("Yes", systemImage: "checkmark")
                            }
                            .buttonStyle(.borderedProminent)
                            Button("No") {
                                awaitingYes = false
                                turns.append(AssistantTurn(role: "user", content: "No, don't save it."))
                                turns.append(AssistantTurn(role: "assistant", content: "OK, nothing was saved."))
                            }
                        }
                    }

                    TextField(turns.isEmpty ? "Ask ZenPaws" : "Ask a follow-up", text: $question)
                        .submitLabel(.send)
                        .onSubmit { Task { await ask() } }
                        .disabled(thinking)
                        .id("input")

                    if !turns.isEmpty {
                        HStack {
                            if let last = turns.last(where: { $0.role == "assistant" }) {
                                Button {
                                    voice.toggle(last.content)
                                } label: {
                                    Image(systemName: voice.speaking ? "stop.fill" : "speaker.wave.2.fill")
                                }
                            }
                            Button {
                                voice.stop()
                                turns = []
                                awaitingYes = false
                            } label: {
                                Label("New", systemImage: "square.and.pencil")
                            }
                        }
                    }
                }
                .padding(.horizontal, 2)
            }
            .onChange(of: turns.count) { _, _ in
                if let last = turns.last { withAnimation { proxy.scrollTo(last.id, anchor: .top) } }
            }
        }
        .navigationTitle("Ask ZenPaws")
        .onDisappear { voice.stop() }
    }

    private func ask(_ preset: String? = nil, approved: Bool = false) async {
        let text = (preset ?? question).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !thinking else { return }
        let history = turns.filter { $0.role == "user" || $0.role == "assistant" }
        thinking = true
        awaitingYes = false
        question = ""
        voice.stop()
        turns.append(AssistantTurn(role: "user", content: text))
        defer { thinking = false }
        do {
            let reply = try await ClinicAPI.ask(text, history: history, visit: visit, approved: approved)
            turns.append(AssistantTurn(role: "assistant", content: reply.answer))
            awaitingYes = reply.needsApproval
            WKInterfaceDevice.current().play(.notification)
            voice.speak(reply.answer)
        } catch {
            // Leave the failed question out of the history sent next time.
            turns.removeLast()
            turns.append(AssistantTurn(role: "error", content: error.localizedDescription))
            WKInterfaceDevice.current().play(.failure)
        }
    }
}

private struct TurnBubble: View {
    let turn: AssistantTurn

    var body: some View {
        switch turn.role {
        case "user":
            Text(turn.content)
                .font(.footnote)
                .padding(6)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .background(Theme.accent.opacity(0.25), in: RoundedRectangle(cornerRadius: 8))
        case "error":
            Text(turn.content)
                .font(.caption2)
                .foregroundStyle(.orange)
        default:
            Text(turn.content)
                .font(.body)
                .frame(maxWidth: .infinity, alignment: .leading)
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
