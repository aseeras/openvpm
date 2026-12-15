import AVFoundation
import Foundation
import Speech
import UIKit
import MWDATCore
import MWDATDisplay
import MWDATInputs

/// Glasses mode: ZenPaws through Meta glasses, hands-free.
///
/// - Capture button, short press: photo for the patient on screen.
/// - Capture button, press and hold (or the action button, or tapping the
///   lens on Meta Ray-Ban Display): listen for a request.
/// - Capture button, double press: stop recording the visit.
/// - Requests: "record visit", "stop recording", "take a photo", "turn off
///   glasses", or any question for the clinic assistant, which already knows
///   the patient or visit that is open in the app.
/// - Replies are spoken in the glasses and, on glasses with a display, shown
///   on the lens. A question about an acupuncture point ("where is ST-36?")
///   also shows the map's close-up of that point on the lens.
///
/// Phone mode: the same assistant, photos and pictures without glasses.
/// The phone's microphone and speaker take the glasses' place, the Talk
/// button on screen takes the capture button's, photos come from the
/// phone's camera, and acupuncture pictures show on the phone's screen.
///
/// Speech is recognized on the phone (on-device when the phone supports it)
/// from the glasses' Bluetooth microphone, and answers come from the same
/// assistant as the Siri actions. It only changes something (a SOAP draft,
/// vitals) after reading the change out and hearing the vet say yes. Photos and recordings are handed
/// to the open page so they land on the right patient and visit, exactly as
/// if the buttons on screen were used.
@MainActor
final class GlassesMode {
    static let shared = GlassesMode()

    /// What the page and the phone screen show.
    struct State {
        var active = false
        var listening = false
        var busy = false
        var display = false
        var buttons = false
        /// Phone mode: the phone's microphone, speaker and camera, no glasses.
        var phone = false
        var heard: String?
        var reply: String?
        /// The acupuncture point (or "+"-joined points) the last answer was
        /// about, so the phone screen can show its picture.
        var picture: String?

        var dictionary: [String: Any] {
            [
                "active": active,
                "listening": listening,
                "busy": busy,
                "display": display,
                "buttons": buttons,
                "phone": phone,
                "heard": heard ?? "",
                "reply": reply ?? "",
                "picture": picture ?? "",
            ]
        }
    }

    private(set) var state = State() {
        didSet { onChange?(state) }
    }

    /// Set by the web view controller: sends state changes to the page.
    var onChange: ((State) -> Void)?
    /// Set by the web view controller: runs a page action ("photo",
    /// "recordStart", "recordStop") and returns what to say, or nil when the
    /// open page has no such action.
    var runPageAction: ((String) async -> String?)?
    /// Set by the web view controller: the patient or visit on screen.
    var pageContext: (() -> [String: String])?
    /// Set by the web view controller: draws an acupuncture point's
    /// close-up for the lens ("ST-36"), or nil when the page can't.
    var acupointPicture: ((String) async -> UIImage?)?

    /// A picture to show with the next reply on the lens.
    private var replyPicture: (title: String, image: UIImage)?

    private var inputs: Inputs?
    private var inputsTask: Task<Void, Never>?
    private let inputTokens = ListenerTokenBag()
    private var lens: GlassesLens?
    private let speech = GlassesSpeech()
    private var starting = false
    /// Whether Meta's toolkit connected; without it, glasses mode is voice only.
    private var linked = false

    private init() {
        GlassesSession.shared.onEnded = { [weak self] in
            Task { @MainActor in self?.ended() }
        }
    }

    // MARK: On and off

    /// Turns on glasses mode, or with `usePhone` phone mode (no glasses).
    func start(usePhone: Bool = false) async throws {
        if starting { return }
        if state.active {
            if state.phone == usePhone { return }
            stop()
        }
        starting = true
        defer { starting = false }

        try await speech.prepare(phone: usePhone)
        if usePhone {
            await ClinicAssistant.refreshSignInCookies()
            state = State(active: true, phone: true)
            await show(
                reply: "ZenPaws is listening on this phone. Tap the microphone and ask a question, or say \"take a photo\" or \"record visit\".",
                speak: "ZenPaws is on."
            )
            return
        }

        // Save the sign-in now, while the phone is unlocked.
        await ClinicAssistant.refreshSignInCookies()
        // Talking to the assistant only needs the glasses as a Bluetooth
        // headset, so glasses mode still starts when Meta's toolkit can't
        // reach them; only the capture button, the lens and glasses photos
        // need the toolkit's connection.
        var session: DeviceSession?
        do {
            session = try await GlassesSession.shared.acquire(.mode)
        } catch let failure as GlassesFailure {
            GlassesLog.add("glasses mode without the toolkit: \(failure.message)")
        } catch {
            GlassesLog.add("glasses mode without the toolkit: \(MetaGlasses.describe(error))")
        }
        linked = session != nil

        if let session {
            attachInputs(to: session)
            if session.device?.supportsDisplay() == true {
                let lens = GlassesLens()
                if await lens.attach(to: session, onTap: { [weak self] in
                    Task { @MainActor in self?.listen() }
                }) {
                    self.lens = lens
                }
            }
        }
        state = State(active: true, display: lens != nil, buttons: inputs != nil)
        let hint: String
        if inputs != nil {
            hint = "Press the capture button for a photo, or hold it to talk."
        } else if linked {
            hint = "Tap Talk on the phone to ask me something."
        } else {
            hint = "Tap Talk on the phone to ask me something. The glasses camera and buttons aren't connected yet."
        }
        await show(reply: "ZenPaws is on. \(hint)", speak: "ZenPaws is on.")
    }

    /// "Hey Meta, start ZenPaws": turn on if needed, then listen.
    func startFromVoice() async {
        do {
            if !state.active { try await start() }
            listen()
        } catch let failure as GlassesFailure {
            await speech.say(failure.message)
        } catch {
            await speech.say("I couldn't start glasses mode. Open ZenPaws on the phone.")
        }
    }

    func stop() {
        guard state.active else { return }
        speech.cancel()
        detachInputs()
        lens?.detach()
        lens = nil
        if linked { GlassesSession.shared.release(.mode) }
        linked = false
        speech.finish()
        state = State()
    }

    /// The glasses disconnected or were folded.
    private func ended() {
        guard state.active, linked else { return }
        linked = false
        speech.cancel()
        inputsTask?.cancel()
        inputsTask = nil
        inputTokens.clear()
        inputs = nil
        lens = nil
        speech.finish()
        state = State()
    }

    // MARK: Buttons

    private func attachInputs(to session: DeviceSession) {
        do {
            guard let added = try session.addInputs(configuration: InputsConfiguration(consumeBack: false)) else { return }
            inputs = added
            added.errorPublisher.listen { error in
                NSLog("[glasses] Glasses buttons unavailable: \(error.description)")
                Task { @MainActor [weak self] in
                    guard let self, self.state.active else { return }
                    self.state.buttons = false
                }
            }.store(in: inputTokens)
            let events = added.events
            inputsTask = Task { @MainActor [weak self] in
                for await event in events {
                    self?.handle(event)
                }
            }
        } catch {
            // Needs Inputs enabled for ZenPaws in Meta's Wearables Developer
            // Center; voice and the phone's Talk button still work without it.
            NSLog("[glasses] Glasses buttons unavailable: \(MetaGlasses.describe(error))")
        }
    }

    private func detachInputs() {
        inputsTask?.cancel()
        inputsTask = nil
        inputTokens.clear()
        if inputs != nil, let session = GlassesSession.shared.session {
            try? session.removeInputs()
        }
        inputs = nil
    }

    private func handle(_ event: InputEvent) {
        switch event {
        case .capture(.shortPress, _, _):
            perform(.photo)
        case .capture(.hold, _, _), .button(.action, _, _):
            listen()
        case .capture(.doublePress, _, _):
            perform(.recordStop)
        case .select:
            // A tap on the touchpad while a card is on the lens. It usually
            // reaches the card's own tap handler, but with a picture on the
            // card it can arrive here instead; either way it means "talk".
            GlassesLog.add("input: select")
            listen()
        case .nav, .back, .drag:
            break
        @unknown default:
            break
        }
    }

    // MARK: Requests

    /// Listens through the glasses microphone for one request.
    func listen() {
        guard state.active, !state.listening, !state.busy else { return }
        state.listening = true
        state.heard = nil
        // Show "Listening..." without waiting for the lens: if the lens is
        // slow (still receiving a picture), the vet's words must not be lost.
        let lens = self.lens
        Task { @MainActor in await lens?.show(title: "Listening...", body: nil) }
        Task { @MainActor in
            let result = await withTimeout(30) { await self.speech.transcribeOnce() }
            if result == nil { speech.cancel() } // stop a listen that never ended
            let heard = result ?? nil
            state.listening = false
            guard let heard, !heard.isEmpty else {
                let how = state.phone ? "Tap the microphone" : "Hold the capture button"
                await show(reply: "I didn't catch that. \(how) and try again.",
                           speak: "I didn't catch that.")
                return
            }
            state.heard = heard
            perform(GlassesCommand(heard))
        }
    }

    private func perform(_ command: GlassesCommand) {
        guard state.active, !state.busy else { return }
        if case .turnOff = command {
            Task { @MainActor in
                await speech.say("ZenPaws is off.")
                stop()
            }
            return
        }
        Task { @MainActor in
            state.busy = true
            await lens?.show(title: command.workingTitle, body: state.heard)
            replyPicture = nil
            state.picture = nil
            // Nothing may keep glasses mode busy for good: a page that
            // never answers (the phone locked, the web view suspended) or a
            // lens update that never returns would otherwise block every
            // later request.
            let reply = await withTimeout(self.answerSeconds(command)) { await self.answer(command) }
                ?? "That took too long. Check the phone, then try again."
            state.busy = false
            await show(reply: reply, speak: reply)
            replyPicture = nil
        }
    }

    /// How long one request may take before glasses mode gives up on it.
    /// Taking a photo or confirming a change waits on the vet, so those get longer.
    private func answerSeconds(_ command: GlassesCommand) -> Double {
        switch command {
        // The phone's camera waits on the vet to frame and take the shot.
        case .photo where state.phone: return 300
        case .photo, .recordStart, .recordStop: return 90
        case .ask: return 120
        case .turnOff: return 10
        }
    }

    private func answer(_ command: GlassesCommand) async -> String {
        switch command {
        case .photo:
            // With the phone unlocked the page takes it (some pages put the
            // photo somewhere better than the chart). Locked, the page can't
            // run, so the app takes and saves it itself.
            if UIApplication.shared.applicationState == .active {
                return await runPageAction?("photo")
                    ?? "Open a patient or a visit first, then take the photo."
            }
            if state.phone { return "Unlock the phone to take a photo." }
            return await photoWithPhoneLocked()
        case .recordStart:
            return await runPageAction?("recordStart")
                ?? "Open the visit in ZenPaws on the phone to record it."
        case .recordStop:
            return await runPageAction?("recordStop")
                ?? "Nothing is recording on the open page."
        case .ask(let question):
            let context = pageContext?() ?? [:]
            let first = await ClinicAssistant.reply(to: question, context: context, confirm: true)
            // The phone screen shows the point's picture under the answer.
            state.picture = first.acupoint
            // The page draws the picture; if it can't within a few seconds
            // (for example the phone is locked), answer without it.
            if let code = first.acupoint, lens != nil, let draw = acupointPicture,
               let image = await withTimeout(5, { await draw(code) }) ?? nil {
                replyPicture = (title: code.contains("+") ? "Points to use" : code, image: image)
            }
            guard first.needsApproval else { return first.answer }
            return await confirmChange(question: question, proposal: first.answer, context: context)
        case .turnOff:
            return "ZenPaws is off."
        }
    }

    private func photoWithPhoneLocked() async -> String {
        guard let patientId = pageContext?()["patientId"] else {
            return "Open the patient in ZenPaws before locking the phone, then take the photo."
        }
        let jpeg: Data
        do {
            jpeg = try await GlassesCamera.shared.takePhoto()
        } catch let failure as GlassesFailure {
            GlassesLog.add("photo: \(failure.message)")
            return failure.message
        } catch {
            GlassesLog.add("photo: \(MetaGlasses.describe(error))")
            return "The glasses didn't take a photo. Try again."
        }
        return await ClinicAssistant.uploadClinicalPhoto(jpeg, patientId: patientId)
    }

    /// The assistant wants to save something: read out what, and save it
    /// only if the vet says yes, as the web assistant's "Allow this change"
    /// button does.
    private func confirmChange(question: String, proposal: String, context: [String: String]) async -> String {
        await show(reply: proposal, speak: proposal)
        await speech.say("Yes or no?")
        await lens?.show(title: "Say yes or no", body: proposal)
        state.listening = true
        let heard = await speech.transcribeOnce()
        state.listening = false
        state.heard = heard
        guard let heard, Self.isYes(heard) else {
            return "Okay, I didn't change anything."
        }
        await lens?.show(title: "Saving...", body: nil)
        let approval = "Yes, go ahead and make that change. (Original request: \(question))"
        let done = await ClinicAssistant.reply(
            to: String(approval.prefix(2000)),
            context: context,
            confirm: true,
            approved: true,
            history: [(role: "user", content: question), (role: "assistant", content: proposal)]
        )
        return done.answer
    }

    /// A clear yes. Anything with a no in it, or nothing heard, is a no.
    static func isYes(_ heard: String) -> Bool {
        let words = Set(heard.lowercased()
            .components(separatedBy: CharacterSet.letters.inverted)
            .filter { !$0.isEmpty })
        let no: Set<String> = ["no", "nope", "don", "dont", "cancel", "stop", "wait", "not"]
        if !words.isDisjoint(with: no) { return false }
        let yes: Set<String> = ["yes", "yeah", "yep", "yup", "sure", "okay", "ok", "confirm", "save", "approve", "correct"]
        return !words.isDisjoint(with: yes) || heard.lowercased().contains("go ahead") || heard.lowercased().contains("do it")
    }

    private func show(reply: String, speak spoken: String) async {
        state.reply = reply
        if let picture = replyPicture {
            await lens?.show(title: picture.title, body: reply, image: picture.image)
        } else {
            await lens?.show(title: nil, body: reply)
        }
        await speech.say(spoken)
    }
}

/// What the vet asked for.
enum GlassesCommand {
    case photo
    case recordStart
    case recordStop
    case turnOff
    case ask(String)

    init(_ heard: String) {
        let text = heard.lowercased()
            .components(separatedBy: CharacterSet.letters.union(.whitespaces).inverted).joined()
            .split(separator: " ").joined(separator: " ")
        func has(_ phrases: String...) -> Bool { phrases.contains { text.contains($0) } }

        if has("stop recording", "end recording", "stop the recording", "end the recording", "finish recording") {
            self = .recordStop
        } else if has("record visit", "record the visit", "record this visit", "start recording", "begin recording") {
            self = .recordStart
        } else if has("take a photo", "take photo", "take a picture", "take picture", "snap a photo") || text == "photo" {
            self = .photo
        } else if has("turn off glasses", "stop glasses", "exit glasses", "glasses off", "turn off zenpaws", "stop zenpaws") {
            self = .turnOff
        } else {
            self = .ask(heard)
        }
    }

    var workingTitle: String {
        switch self {
        case .photo: return "Taking a photo..."
        case .recordStart: return "Starting the recording..."
        case .recordStop: return "Stopping the recording..."
        case .turnOff: return "Turning off..."
        case .ask: return "Thinking..."
        }
    }
}

/// The lens on Meta Ray-Ban Display glasses. Only attached when the
/// connected glasses have a display; everything else works without it.
@MainActor
final class GlassesLens {
    private var display: Display?
    private let tokens = ListenerTokenBag()
    private var onTap: (@Sendable () -> Void)?
    private static let startTimeoutSeconds: UInt64 = 10

    /// Returns whether the lens is ready to show text.
    func attach(to session: DeviceSession, onTap: @escaping @Sendable () -> Void) async -> Bool {
        let display: Display
        do {
            display = try session.addDisplay()
        } catch {
            NSLog("[glasses] Lens display unavailable: \(MetaGlasses.describe(error))")
            return false
        }
        self.onTap = onTap
        let started: Bool = await withCheckedContinuation { continuation in
            let once = OnceBool(continuation)
            display.statePublisher.listen { state in
                if state == .started { once.finish(true) }
                if state == .stopped { once.finish(false) }
            }.store(in: tokens)
            display.start()
            DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(Int(Self.startTimeoutSeconds))) {
                once.finish(false)
            }
        }
        guard started else {
            display.stop()
            tokens.clear()
            return false
        }
        self.display = display
        return true
    }

    private static func shrink(_ image: UIImage, to side: CGFloat) -> UIImage {
        let size = image.size
        guard size.width > side || size.height > side else { return image }
        let scale = side / max(size.width, size.height)
        let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }

    func detach() {
        display?.stop()
        display = nil
        tokens.clear()
    }

    /// Replaces what the lens shows. Tapping the card starts listening.
    /// With an `image` (an acupuncture point's close-up), the picture takes
    /// most of the lens and the text is cut to a line or two; the full
    /// answer is still spoken.
    func show(title: String?, body: String?, image: UIImage? = nil) async {
        guard let display else { return }
        let heading = title ?? "ZenPaws"
        let limit = image == nil ? 400 : 140
        // Smaller pictures cross Bluetooth faster; the lens is 600 x 600 and
        // the picture shares it with text.
        let image = image.map { Self.shrink($0, to: 440) }
        let text = body.map { $0.count > limit ? String($0.prefix(limit - 3)) + "..." : $0 }
        let tap = onTap ?? {}
        // A lens update that never returns (Bluetooth trouble, a picture
        // too big to send) must not hold up the spoken answer.
        let sent = await withTimeout(8) { () async -> Bool in
          do {
            try await display.send(
                FlexBox(direction: .column, spacing: 8) {
                    Text(heading, style: .heading)
                    if let image {
                        Image(image: image, sizePreset: .fill, cornerRadius: .none)
                            .flexGrow(1)
                    }
                    if let text {
                        Text(text, style: .body)
                    }
                    Text("Tap to talk", style: .meta, color: .secondary)
                }
                .padding(20)
                .background(.card)
                .onTap(tap)
            )
            return true
          } catch {
            NSLog("[glasses] Lens update failed: \(MetaGlasses.describe(error))")
            return false
          }
        }
        if sent == nil { GlassesLog.add("lens update timed out (picture: \(image != nil))") }
    }
}

/// Resumes a Bool continuation exactly once.
private final class OnceBool: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<Bool, Never>?

    init(_ continuation: CheckedContinuation<Bool, Never>) {
        self.continuation = continuation
    }

    func finish(_ value: Bool) {
        lock.lock()
        let pending = continuation
        continuation = nil
        lock.unlock()
        pending?.resume(returning: value)
    }
}

/// Hearing and speaking through the glasses. While glasses mode is on, the
/// phone's audio goes to the glasses over Bluetooth, so the vet hears replies
/// in the glasses' speakers and the glasses' microphones pick up requests.
@MainActor
final class GlassesSpeech: NSObject, AVSpeechSynthesizerDelegate {
    private let synthesizer = AVSpeechSynthesizer()
    /// Who is waiting for which utterance to finish.
    private var speaking: [ObjectIdentifier: CheckedContinuation<Void, Never>] = [:]
    private var finishListening: (@MainActor () -> Void)?
    /// Keeps the app running with the phone locked while glasses mode is on.
    private let keepAwake = KeepAwake()
    /// The microphone runs for as long as glasses mode is on: iOS doesn't let
    /// an app start recording while the phone is locked, only keep going.
    private let microphone = GlassesMicrophone()

    /// Silence after speech that ends a request.
    private static let silenceSeconds = 1.5
    /// Longest wait for the vet to start talking.
    private static let waitForSpeechSeconds = 6.0
    /// Longest single request.
    private static let maxSeconds = 15.0

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    /// Phone mode: the phone's own microphone and speaker; the microphone
    /// only runs while listening, and the phone isn't kept awake when locked.
    private var phoneMode = false

    /// Asks for microphone and speech recognition access and routes audio to
    /// the glasses, or with `phone` to the phone's speaker and microphone.
    func prepare(phone: Bool = false) async throws {
        phoneMode = phone
        let speechAllowed = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { status in
                continuation.resume(returning: status == .authorized)
            }
        }
        guard speechAllowed else {
            throw GlassesFailure(message: "Allow Speech Recognition for ZenPaws in the iPhone's Settings, then try again.")
        }
        guard await AVAudioApplication.requestRecordPermission() else {
            throw GlassesFailure(message: "Allow the microphone for ZenPaws in the iPhone's Settings, then try again.")
        }
        let audio = AVAudioSession.sharedInstance()
        if phone {
            do {
                // The loudspeaker, not the earpiece; a Bluetooth headset the
                // vet is wearing (AirPods) still takes over.
                try audio.setCategory(.playAndRecord, mode: .default,
                                      options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP, .duckOthers])
                try audio.setActive(true)
            } catch {
                throw GlassesFailure(message: "Couldn't use the phone's microphone and speaker. Try again.")
            }
            return
        }
        do {
            try audio.setCategory(.playAndRecord, mode: .default,
                                  options: [.allowBluetooth, .allowBluetoothA2DP, .duckOthers])
            try audio.setActive(true)
            // Prefer the glasses' microphone over the phone's.
            if let glasses = audio.availableInputs?.first(where: { $0.portType == .bluetoothHFP }) {
                try? audio.setPreferredInput(glasses)
            }
            keepAwake.start()
        } catch {
            throw GlassesFailure(message: "Couldn't use the glasses' audio. Check they're connected to the phone over Bluetooth.")
        }
        if !microphone.start() {
            throw GlassesFailure(message: "Couldn't start the microphone. Check the glasses are connected to the phone, then try again.")
        }
    }

    /// Lets other apps' audio return to normal.
    func finish() {
        microphone.stop()
        keepAwake.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    func say(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        let utterance = AVSpeechUtterance(string: trimmed)
        utterance.voice = AVSpeechSynthesisVoice(language: "en-US")
        let id = ObjectIdentifier(utterance)
        // About 15 characters a second; if the synthesizer never reports
        // the end (an audio route change), stop waiting and stop it.
        let limit = 10 + Double(trimmed.count) / 12
        let finished = await withTimeout(limit) { () async -> Bool in
            await withCheckedContinuation { continuation in
                self.speaking[id] = continuation
                self.synthesizer.speak(utterance)
            }
            return true
        }
        if finished == nil {
            speaking.removeValue(forKey: id)?.resume()
            if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        }
    }

    func cancel() {
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        finishListening?()
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in self.doneSpeaking(id) }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in self.doneSpeaking(id) }
    }

    private func doneSpeaking(_ id: ObjectIdentifier) {
        speaking.removeValue(forKey: id)?.resume()
    }

    /// Listens for one request and returns what was said, or nil.
    func transcribeOnce() async -> String? {
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US")),
              recognizer.isAvailable else {
            GlassesLog.add("listen: speech recognition not available")
            return nil
        }
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.taskHint = .search
        if recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true
        }

        // Normally already running; this only helps if it stopped (a call,
        // a route change) and the phone is unlocked.
        guard microphone.start() else {
            GlassesLog.add("listen: microphone not running")
            return nil
        }
        // Phone mode turns the microphone off between requests.
        defer { if phoneMode { microphone.stop() } }
        microphone.feed(to: request)

        let mic = microphone
        let listening = Listening(request: request, stopFeeding: { mic.feed(to: nil) })
        finishListening = { listening.finish() }
        defer { finishListening = nil }
        let heard: String? = await withCheckedContinuation { continuation in
            listening.begin(
                continuation: continuation,
                waitForSpeech: Self.waitForSpeechSeconds,
                maxSeconds: Self.maxSeconds
            )
            listening.task = recognizer.recognitionTask(with: request) { result, error in
                let text = result?.bestTranscription.formattedString
                let isFinal = result?.isFinal ?? false
                let failed = error != nil
                if let error { Task { @MainActor in GlassesLog.add("listen: \(error.localizedDescription)") } }
                Task { @MainActor in
                    if let text, !text.isEmpty { listening.heard(text, silence: Self.silenceSeconds) }
                    if isFinal || failed { listening.finish() }
                }
            }
        }
        return heard
    }
}

/// One request being listened to: ends after a pause in speech, when nothing
/// is said, or at the length limit, whichever comes first.
@MainActor
private final class Listening {
    private let request: SFSpeechAudioBufferRecognitionRequest
    private let stopFeeding: @MainActor () -> Void
    var task: SFSpeechRecognitionTask?
    private var continuation: CheckedContinuation<String?, Never>?
    private var latest: String?
    private var silenceTimer: Timer?
    private var deadline: Timer?

    init(request: SFSpeechAudioBufferRecognitionRequest, stopFeeding: @escaping @MainActor () -> Void) {
        self.request = request
        self.stopFeeding = stopFeeding
    }

    func begin(continuation: CheckedContinuation<String?, Never>, waitForSpeech: TimeInterval, maxSeconds: TimeInterval) {
        self.continuation = continuation
        armSilence(waitForSpeech)
        deadline = Timer.scheduledTimer(withTimeInterval: maxSeconds, repeats: false) { [weak self] _ in
            Task { @MainActor in self?.finish() }
        }
    }

    func heard(_ text: String, silence: TimeInterval) {
        guard continuation != nil else { return }
        latest = text
        armSilence(silence)
    }

    func finish() {
        guard let continuation else { return }
        self.continuation = nil
        silenceTimer?.invalidate()
        deadline?.invalidate()
        stopFeeding()
        request.endAudio()
        task?.cancel()
        task = nil
        continuation.resume(returning: latest?.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private func armSilence(_ seconds: TimeInterval) {
        silenceTimer?.invalidate()
        silenceTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            Task { @MainActor in self?.finish() }
        }
    }
}

/// Runs `operation` and returns its result, or nil if it hasn't finished
/// after `seconds`. The operation keeps running in the background, but the
/// caller moves on: used so one stuck step can't freeze glasses mode.
@MainActor
func withTimeout<T>(_ seconds: Double, _ operation: @escaping @MainActor () async -> T) async -> T? {
    await withCheckedContinuation { (continuation: CheckedContinuation<T?, Never>) in
        let once = OnceValue<T?>(continuation)
        Task { @MainActor in once.finish(await operation()) }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            once.finish(nil)
        }
    }
}

/// Resumes a continuation exactly once.
private final class OnceValue<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<T, Never>?

    init(_ continuation: CheckedContinuation<T, Never>) {
        self.continuation = continuation
    }

    func finish(_ value: T) {
        lock.lock()
        let pending = continuation
        continuation = nil
        lock.unlock()
        pending?.resume(returning: value)
    }
}

/// iOS suspends an app soon after the phone locks unless it is playing
/// audio, and a suspended app can't hear the glasses' buttons or answer.
/// While glasses mode is on this plays silence on a loop (the app has the
/// audio background mode), so it keeps running until glasses mode is off.
@MainActor
final class KeepAwake {
    private var player: AVAudioPlayer?
    private var observer: NSObjectProtocol?

    func start() {
        if player == nil {
            player = try? AVAudioPlayer(data: Self.silence())
            player?.numberOfLoops = -1
            player?.volume = 0
        }
        player?.play()
        if observer == nil {
            // A call or Siri interrupts audio; start again when it ends.
            observer = NotificationCenter.default.addObserver(
                forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
            ) { [weak self] note in
                let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                guard raw == AVAudioSession.InterruptionType.ended.rawValue else { return }
                Task { @MainActor in
                    try? AVAudioSession.sharedInstance().setActive(true)
                    self?.player?.play()
                }
            }
        }
        GlassesLog.add("keep awake: \(player?.isPlaying == true ? "on" : "failed")")
    }

    func stop() {
        player?.stop()
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
    }

    /// One second of silent 8 kHz, 16-bit mono WAV.
    private static func silence() -> Data {
        let rate: UInt32 = 8000
        let samples = Int(rate)
        var data = Data()
        func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        let bytes = UInt32(samples * 2)
        data.append(contentsOf: Array("RIFF".utf8)); add(UInt32(36) + bytes)
        data.append(contentsOf: Array("WAVE".utf8))
        data.append(contentsOf: Array("fmt ".utf8)); add(UInt32(16)); add(UInt16(1)); add(UInt16(1))
        add(rate); add(rate * 2); add(UInt16(2)); add(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); add(bytes)
        data.append(Data(count: samples * 2))
        return data
    }
}

/// The microphone for glasses mode. It starts while the phone is unlocked
/// (when glasses mode turns on) and keeps running, and each request is fed
/// only while the vet is being listened to. iOS won't start recording in
/// the background, so stopping between requests would break listening with
/// the phone locked.
@MainActor
final class GlassesMicrophone {
    private var engine: AVAudioEngine?
    private let sink = RequestSink()
    private var observer: NSObjectProtocol?

    /// Starts the microphone if it isn't running. False if it can't.
    func start() -> Bool {
        if let engine, engine.isRunning { return true }
        stopEngine()
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else {
            GlassesLog.add("microphone: no input")
            return false
        }
        let sink = self.sink
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            sink.append(buffer)
        }
        engine.prepare()
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            GlassesLog.add("microphone: \(error.localizedDescription)")
            return false
        }
        self.engine = engine
        if observer == nil {
            // The audio route changed (glasses reconnected): the engine
            // stops, so start it again with the new input.
            observer = NotificationCenter.default.addObserver(
                forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main
            ) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.engine != nil else { return }
                    self.stopEngine()
                    GlassesLog.add("microphone: route changed, restarting \(self.start() ? "ok" : "failed")")
                }
            }
        }
        GlassesLog.add("microphone: on")
        return true
    }

    func feed(to request: SFSpeechAudioBufferRecognitionRequest?) {
        sink.set(request)
    }

    func stop() {
        sink.set(nil)
        stopEngine()
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
    }

    private func stopEngine() {
        guard let engine else { return }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        self.engine = nil
    }
}

/// Where the microphone's audio goes right now; written on the main actor,
/// read on the audio thread.
final class RequestSink: @unchecked Sendable {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?

    func set(_ request: SFSpeechAudioBufferRecognitionRequest?) {
        lock.lock(); self.request = request; lock.unlock()
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        lock.lock(); let request = self.request; lock.unlock()
        request?.append(buffer)
    }
}
