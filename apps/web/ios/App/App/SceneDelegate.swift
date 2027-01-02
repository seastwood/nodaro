import UIKit
import UIKit.UIGestureRecognizerSubclass
import WebKit
import Vision
import Speech
import UniformTypeIdentifiers
import QuickLook
import VisionKit
import AppIntents
import AVFoundation
import Capacitor
import LocalAuthentication
import Security

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = NodaroBridgeViewController()
        window?.makeKeyAndVisible()

        // Opened with a file ("Open in Nodaro" / "Copy to Nodaro") while not running
        ShareInboxPlugin.importFiles(connectionOptions.urlContexts.map(\.url).filter(\.isFileURL))
        // …or with a nodaro:// link (widget, Shortcuts, setup link)
        connectionOptions.urlContexts.map(\.url).filter { !$0.isFileURL }.forEach(AppLinksPlugin.open)

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        let files = URLContexts.map(\.url).filter(\.isFileURL)
        if !files.isEmpty {
            ShareInboxPlugin.importFiles(files)
            (window?.rootViewController as? CAPBridgeViewController)?.bridge?.triggerWindowJSEvent(eventName: "nodaro:share-inbox")
        }
        URLContexts.map(\.url).filter { !$0.isFileURL }.forEach(AppLinksPlugin.open)
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

/// Passes on messages to native code from the app's own page, and drops those from frames in it.
final class MainFrameOnly: NSObject, WKScriptMessageHandler {
    private weak var target: (NSObject & WKScriptMessageHandler)?

    init(_ target: NSObject & WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// Hosts the Nodaro web app and forwards Apple Pencil side-button gestures to it.
///
/// Web pages can't see Apple Pencil double-tap (2nd gen / USB-C) or squeeze
/// (Pencil Pro), so we attach a UIPencilInteraction to the web view and
/// re-dispatch each gesture as a DOM event:
///
///     window.dispatchEvent(new CustomEvent('nodaro:pencil', { detail }))
///
/// with detail = { kind: 'tap' | 'squeeze', action: <user preference>, x?, y? }.
/// `action` is the user's choice in Settings › Apple Pencil, and x/y is where
/// the pencil is hovering (in CSS pixels), so the palette can open next to it.
class NodaroBridgeViewController: CAPBridgeViewController, UIPencilInteractionDelegate, UIScribbleInteractionDelegate {

    /// The app's bridge view controller, for the Scribble plugin.
    static weak var current: NodaroBridgeViewController?
    /// Whether iPadOS Scribble (handwriting → typed text) may run. Off by
    /// default so Pencil writing stays ink; the web app turns it on when the
    /// user picks "Use Scribble" and no drawing is being edited.
    private(set) var scribbleEnabled = false
    private var scribbleBlockers: [UIScribbleInteraction] = []
    private var offsetObservation: NSKeyValueObservation?

    /// WebKit gives every frame the way to native code, also a closed-off one with a stranger's page in it (a lesson in
    /// a note, a previewed project), and Capacitor doesn't ask which frame is calling. Here only the app's own page is heard.
    /// The web app plays lessons only once it's told so (`nodaroFramesShut`, lib/lesson.ts).
    private func keepFramesOut() {
        guard let handler = (bridge as? CapacitorBridge)?.webViewDelegationHandler else { return }
        let controller = handler.contentController
        controller.removeScriptMessageHandler(forName: "bridge")
        controller.add(MainFrameOnly(handler), name: "bridge")
        controller.addUserScript(WKUserScript(source: "window.nodaroFramesShut = true", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        keepFramesOut()
        // On-device handwriting/text recognition for the web app (see TextRecognitionPlugin below).
        bridge?.registerPluginInstance(TextRecognitionPlugin())
        // On-device speech recognition for recordings and audio files (see SpeechRecognitionPlugin below).
        bridge?.registerPluginInstance(SpeechRecognitionPlugin())
        // Turn a note into a PDF and open the share sheet (see PdfSharePlugin below).
        bridge?.registerPluginInstance(PdfSharePlugin())
        // Things shared to Nodaro (share sheet / Open in…), see ShareInboxPlugin below.
        bridge?.registerPluginInstance(ShareInboxPlugin())
        // Open attached files in Quick Look / share them (see FilePreviewPlugin below).
        bridge?.registerPluginInstance(FilePreviewPlugin())
        bridge?.registerPluginInstance(ScribblePlugin())
        // "Look up" on handwriting (see DictionaryPlugin below).
        bridge?.registerPluginInstance(DictionaryPlugin())
        // Scan paper documents with the camera (see DocumentScannerPlugin below).
        bridge?.registerPluginInstance(DocumentScannerPlugin())
        // nodaro:// links from the widget, Siri / Shortcuts and setup links (see AppLinksPlugin below).
        bridge?.registerPluginInstance(AppLinksPlugin())
        // Recordings that keep going with the screen locked (see AudioRecorderPlugin below).
        bridge?.registerPluginInstance(AudioRecorderPlugin())
        // Reading a book aloud is heard in silent mode too (see SpeechAudioPlugin below).
        bridge?.registerPluginInstance(SpeechAudioPlugin())
        // …and through the car's speakers (see SpeechVoicePlugin below).
        bridge?.registerPluginInstance(SpeechVoicePlugin())
        // Face ID / Touch ID for locked folders (see BiometricPlugin below).
        bridge?.registerPluginInstance(BiometricPlugin())
        // Copying text with pictures (see NativeClipboardPlugin below).
        bridge?.registerPluginInstance(NativeClipboardPlugin())
        // Daily backups to iCloud Drive, and restoring them (see ICloudBackupPlugin below).
        bridge?.registerPluginInstance(ICloudBackupPlugin())
        // Trust your Nodaro server's own (private) certificate, so HTTPS just works (see ServerTrustPlugin below).
        bridge?.registerPluginInstance(ServerTrustPlugin())
        Self.current = self
        guard let webView = webView else { return }
        installScribbleBlocker(in: webView)
        // WebKit can create its content view lazily; check again once the page has loaded.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self = self, !self.scribbleEnabled else { return }
            self.installScribbleBlocker(in: webView)
        }
        let pencil = UIPencilInteraction()
        pencil.delegate = self
        webView.addInteraction(pencil)
        if #available(iOS 17.5, *) {
            webView.addGestureRecognizer(PencilRollWatcher { [weak webView] angle, down in
                webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('nodaro:pencil-roll', { detail: { angle: \(angle), down: \(down) } }))")
            })
        }
        // Let the web app draw edge-to-edge and handle Pencil input itself.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        // The app's panels scroll inside the page; the page itself must never
        // move. iOS otherwise slides it up when the keyboard or Scribble
        // appears, taking the toolbars out of view.
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        offsetObservation = webView.scrollView.observe(\.contentOffset, options: [.new]) { scrollView, _ in
            guard scrollView.zoomScale <= 1.01, scrollView.contentOffset != .zero else { return }
            scrollView.contentOffset = .zero
        }
        webView.allowsLinkPreview = false
        // No ˄ ˅ ✓ bar above the keyboard: it takes a lot of room and the app
        // has its own Done/back buttons. WebKit can swap its content view, so
        // check again whenever the keyboard is about to appear.
        hideKeyboardAccessoryBar(in: webView)
        NotificationCenter.default.addObserver(forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main) { [weak self] _ in
            guard let webView = self?.webView else { return }
            self?.hideKeyboardAccessoryBar(in: webView)
        }
    }

    // MARK: - Keyboard accessory bar

    /// WebKit's content view supplies the form accessory bar through
    /// `inputAccessoryView`. Give it a subclass that returns nil instead (the
    /// same thing Capacitor's Keyboard plugin and Cordova do).
    private func hideKeyboardAccessoryBar(in webView: WKWebView) {
        for view in webView.scrollView.subviews where String(describing: type(of: view)).hasPrefix("WKContent") {
            let base: AnyClass = type(of: view)
            let baseName = String(cString: class_getName(base))
            if baseName.hasSuffix("_NoAccessoryBar") { continue }
            let name = baseName + "_NoAccessoryBar"
            var subclass: AnyClass? = NSClassFromString(name)
            if subclass == nil, let made = objc_allocateClassPair(base, name, 0) {
                let selector = #selector(getter: UIResponder.inputAccessoryView)
                let none: @convention(block) (AnyObject) -> AnyObject? = { _ in nil }
                if let method = class_getInstanceMethod(base, selector) {
                    class_addMethod(made, selector, imp_implementationWithBlock(none), method_getTypeEncoding(method))
                }
                objc_registerClassPair(made)
                subclass = made
            }
            if let subclass = subclass {
                object_setClass(view, subclass)
                view.reloadInputViews()
            }
        }
    }

    // MARK: - Scribble

    /// Attach a UIScribbleInteraction whose delegate vetoes Scribble to
    /// WebKit's content view (the view that hosts editable text). It has to
    /// be removed again for Scribble to work: while attached it takes over
    /// from WebKit's own Scribble support even when it allows it.
    private func installScribbleBlocker(in webView: WKWebView) {
        let candidates = [webView.scrollView] + webView.scrollView.subviews.filter {
            String(describing: type(of: $0)).hasPrefix("WKContent")
        }
        for view in candidates where !scribbleBlockers.contains(where: { $0.view === view }) {
            let blocker = UIScribbleInteraction(delegate: self)
            view.addInteraction(blocker)
            scribbleBlockers.append(blocker)
        }
    }

    private func removeScribbleBlockers() {
        for blocker in scribbleBlockers { blocker.view?.removeInteraction(blocker) }
        scribbleBlockers.removeAll()
    }

    func setScribbleEnabled(_ enabled: Bool) {
        scribbleEnabled = enabled
        if enabled { removeScribbleBlockers() } else if let webView = webView { installScribbleBlocker(in: webView) }
    }

    func scribbleInteraction(_ interaction: UIScribbleInteraction, shouldBeginAt location: CGPoint) -> Bool {
        false
    }

    // MARK: - UIPencilInteractionDelegate

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        send(kind: "tap", action: Self.name(of: UIPencilInteraction.preferredTapAction), location: tap.hoverPose?.location, in: interaction.view)
    }

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        // Fire once, when the squeeze completes (like Apple Notes).
        guard squeeze.phase == .ended else { return }
        send(kind: "squeeze", action: Self.name(of: UIPencilInteraction.preferredSqueezeAction), location: squeeze.hoverPose?.location, in: interaction.view)
    }

    /// Pre-iOS 17.5 double-tap callback.
    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        if #available(iOS 17.5, *) { return } // handled by didReceiveTap
        send(kind: "tap", action: Self.name(of: UIPencilInteraction.preferredTapAction), location: nil, in: nil)
    }

    private static func name(of action: UIPencilPreferredAction) -> String {
        switch action {
        case .ignore: return "ignore"
        case .switchEraser: return "switchEraser"
        case .switchPrevious: return "switchPrevious"
        case .showColorPalette: return "showColorPalette"
        default:
            if #available(iOS 16.0, *), action == .showInkAttributes { return "showInkAttributes" }
            if #available(iOS 17.5, *), action == .showContextualPalette { return "showColorPalette" }
            if #available(iOS 17.5, *), action == .runSystemShortcut { return "ignore" }
            return "switchEraser"
        }
    }

    private func send(kind: String, action: String, location: CGPoint?, in view: UIView?) {
        guard let webView = webView else { return }
        var detail: [String: Any] = ["kind": kind, "action": action]
        if let location = location, let view = view {
            let p = view.convert(location, to: webView)
            detail["x"] = p.x
            detail["y"] = p.y
        }
        guard let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('nodaro:pencil', { detail: \(json) }))")
    }
}

// MARK: - Barrel roll

/// Tells how far an Apple Pencil Pro is rolled while it touches the screen, in
/// whole degrees: WebKit may leave PointerEvent.twist at 0. It only watches:
/// it never recognizes anything, so the web view gets its touches as always.
/// Other Pencils always report 0, and nothing is sent for them.
@available(iOS 17.5, *)
final class PencilRollWatcher: UIGestureRecognizer {
    private let onRoll: (_ angle: Int, _ down: Bool) -> Void
    private var last: Int?
    private var rolls = false

    init(onRoll: @escaping (_ angle: Int, _ down: Bool) -> Void) {
        self.onRoll = onRoll
        super.init(target: nil, action: nil)
        allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    private func look(_ touches: Set<UITouch>, down: Bool) {
        guard let touch = touches.first else { return }
        let angle = Int((touch.rollAngle * 180 / .pi).rounded())
        if angle != 0 { rolls = true }
        guard rolls, down || angle != last else { return }
        last = angle
        onRoll(angle, down)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { look(touches, down: true) }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) { look(touches, down: false) }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { state = .failed }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { state = .failed }
    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }
}

// MARK: - On-device text recognition

/// Exposes Apple's Vision text recognizer to the web app as the
/// `TextRecognition` Capacitor plugin (see apps/web/src/lib/deviceOcr.ts).
///
///     TextRecognition.recognize({ image: <base64 PNG/JPEG>, languages?: ["en-US"] })
///       → { lines: [{ text, confidence, x, y, w, h, words: [{ text, x, y, w, h }] }], width, height }
///
/// Boxes are normalised (0–1) with the origin at the top-left. Recognition
/// runs on the device, works offline and handles handwriting.
@objc(TextRecognitionPlugin)
public class TextRecognitionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TextRecognitionPlugin"
    public let jsName = "TextRecognition"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "recognize", returnType: CAPPluginReturnPromise)
    ]

    @objc func recognize(_ call: CAPPluginCall) {
        guard let base64 = call.getString("image"),
              let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters),
              let image = UIImage(data: data),
              let cgImage = image.cgImage else {
            call.reject("Could not read the image")
            return
        }
        let languages = (call.getArray("languages") as? [String]) ?? []

        let request = VNRecognizeTextRequest { request, error in
            if let error = error {
                call.reject(error.localizedDescription)
                return
            }
            let observations = (request.results as? [VNRecognizedTextObservation]) ?? []
            let lines: [[String: Any]] = observations.compactMap { observation in
                guard let best = observation.topCandidates(1).first else { return nil }
                let box = observation.boundingBox // normalised, origin bottom-left
                // each word's own box, for highlighting search matches in pictures
                var words: [[String: Any]] = []
                let text = best.string
                text.enumerateSubstrings(in: text.startIndex..<text.endIndex, options: .byWords) { word, range, _, _ in
                    guard let word = word, let wordBox = (try? best.boundingBox(for: range))?.boundingBox else { return }
                    words.append([
                        "text": word,
                        "x": Double(wordBox.minX),
                        "y": Double(1 - wordBox.maxY),
                        "w": Double(wordBox.width),
                        "h": Double(wordBox.height),
                    ])
                }
                return [
                    "words": words,
                    "text": best.string,
                    "confidence": Double(best.confidence),
                    "x": Double(box.minX),
                    "y": Double(1 - box.maxY),
                    "w": Double(box.width),
                    "h": Double(box.height),
                ]
            }
            call.resolve(["lines": lines, "width": cgImage.width, "height": cgImage.height])
        }
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        if !languages.isEmpty {
            request.recognitionLanguages = languages
        } else if #available(iOS 16.0, *) {
            request.automaticallyDetectsLanguage = true
        }

        let orientation = CGImagePropertyOrientation(image.imageOrientation)
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try VNImageRequestHandler(cgImage: cgImage, orientation: orientation, options: [:]).perform([request])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }
}

/// Transcribes recordings and audio files with Apple's speech recognizer,
/// on the device when the language supports it (private, free, offline):
///     SpeechRecognition.transcribe({ audio: <base64>, ext: 'm4a' }) → { text, onDevice }
@objc(SpeechRecognitionPlugin)
public class SpeechRecognitionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SpeechRecognitionPlugin"
    public let jsName = "SpeechRecognition"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "transcribe", returnType: CAPPluginReturnPromise)
    ]
    /// Running recognitions (kept alive until they finish).
    private var tasks: [UUID: SFSpeechRecognitionTask] = [:]

    @objc func transcribe(_ call: CAPPluginCall) {
        guard let base64 = call.getString("audio"),
              let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else {
            call.reject("Could not read the audio")
            return
        }
        let ext = call.getString("ext") ?? "m4a"
        let id = UUID()
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(id.uuidString).appendingPathExtension(ext)
        do {
            try data.write(to: url)
        } catch {
            call.reject("Could not save the audio: \(error.localizedDescription)")
            return
        }
        let cleanup = { [weak self] in
            try? FileManager.default.removeItem(at: url)
            DispatchQueue.main.async { self?.tasks[id] = nil }
        }

        SFSpeechRecognizer.requestAuthorization { status in
            DispatchQueue.main.async {
                guard status == .authorized else {
                    cleanup()
                    call.reject("Speech recognition is turned off for Nodaro. Allow it in Settings › Privacy & Security › Speech Recognition.")
                    return
                }
                let locale = call.getString("locale").map { Locale(identifier: $0) } ?? Locale.current
                guard let recognizer = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(), recognizer.isAvailable else {
                    cleanup()
                    call.reject("Speech recognition isn't available for this language right now.")
                    return
                }
                let request = SFSpeechURLRecognitionRequest(url: url)
                // Partial results are needed to keep the whole recording: on the
                // device, recognition starts over after each pause and the final
                // result only holds the last stretch.
                request.shouldReportPartialResults = true
                request.taskHint = .dictation
                // On the device: private, works offline, and no 1-minute limit.
                let onDevice = recognizer.supportsOnDeviceRecognition
                request.requiresOnDeviceRecognition = onDevice
                if #available(iOS 16.0, *) { request.addsPunctuation = true }

                var done = false
                var finished: [String] = [] // stretches recognition has moved on from
                var current = ""
                var currentStart: TimeInterval = -1
                // each word and when it's said (seconds into the recording): the transcript can
                // then follow along as it plays, like subtitles – on the device, no server needed
                var finishedWords: [[String: Any]] = []
                var currentWords: [[String: Any]] = []
                let whole = { () -> String in (finished + [current]).filter { !$0.isEmpty }.joined(separator: " ") }
                let allWords = { () -> [[String: Any]] in finishedWords + currentWords }
                self.tasks[id] = recognizer.recognitionTask(with: request) { result, error in
                    if done { return }
                    if let result = result {
                        let text = result.bestTranscription.formattedString
                        let start = result.bestTranscription.segments.first?.timestamp ?? 0
                        // A later stretch of the recording: keep the previous one. Seen
                        // either by its start time (when the timings are known) or by
                        // the text starting over shorter and with a different word.
                        let firstWord = { (t: String) in t.split(separator: " ").first.map { $0.lowercased() } ?? "" }
                        let movedOn = start > currentStart + 0.5 || (text.count < current.count && firstWord(text) != firstWord(current))
                        if !current.isEmpty && movedOn && !text.hasPrefix(current) {
                            finished.append(current)
                            finishedWords.append(contentsOf: currentWords)
                        }
                        current = text
                        currentStart = start
                        currentWords = result.bestTranscription.segments.map {
                            ["word": $0.substring, "start": $0.timestamp, "end": $0.timestamp + $0.duration]
                        }
                        if result.isFinal {
                            done = true
                            cleanup()
                            call.resolve(["text": whole(), "words": allWords(), "onDevice": onDevice])
                            return
                        }
                    }
                    if let error = error {
                        done = true
                        cleanup()
                        let soFar = whole()
                        if !soFar.isEmpty {
                            call.resolve(["text": soFar, "words": allWords(), "onDevice": onDevice]) // keep what was recognised
                        } else if (error as NSError).code == 1110 {
                            call.resolve(["text": "", "onDevice": onDevice]) // no speech in the recording
                        } else {
                            call.reject(error.localizedDescription)
                        }
                    }
                }
            }
        }
    }
}

/// Turns a note (as a self-contained HTML page) into a paginated PDF and
/// opens the share sheet – Save to Files, Mail, Print, AirDrop…
///     PdfShare.share({ html, fileName }) → { completed }
@objc(PdfSharePlugin)
public class PdfSharePlugin: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate {
    public let identifier = "PdfSharePlugin"
    public let jsName = "PdfShare"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise)
    ]
    private var renderView: WKWebView?
    private var pending: CAPPluginCall?
    private var fileName = "Note"

    @objc func share(_ call: CAPPluginCall) {
        guard let html = call.getString("html") else {
            call.reject("Nothing to share")
            return
        }
        DispatchQueue.main.async {
            self.pending?.reject("Replaced by a newer request")
            self.pending = call
            self.fileName = call.getString("fileName") ?? "Note"
            let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 600, height: 800))
            view.navigationDelegate = self
            self.renderView = view
            view.loadHTMLString(html, baseURL: nil)
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // give pictures a moment to decode before laying out the pages
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.makePdf(from: webView) }
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        pending?.reject(error.localizedDescription)
        pending = nil
        renderView = nil
    }

    private func makePdf(from webView: WKWebView) {
        guard let call = pending else { return }
        pending = nil
        // A4, or US Letter in the US and Canada
        let region = (Locale.current as NSLocale).object(forKey: .countryCode) as? String ?? ""
        let paper = ["US", "CA"].contains(region) ? CGRect(x: 0, y: 0, width: 612, height: 792) : CGRect(x: 0, y: 0, width: 595, height: 842)
        let renderer = UIPrintPageRenderer()
        renderer.addPrintFormatter(webView.viewPrintFormatter(), startingAtPageAt: 0)
        renderer.setValue(NSValue(cgRect: paper), forKey: "paperRect")
        renderer.setValue(NSValue(cgRect: paper.insetBy(dx: 42, dy: 48)), forKey: "printableRect")
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, paper, nil)
        renderer.prepare(forDrawingPages: NSRange(location: 0, length: renderer.numberOfPages))
        for page in 0..<renderer.numberOfPages {
            UIGraphicsBeginPDFPage()
            renderer.drawPage(at: page, in: UIGraphicsGetPDFContextBounds())
        }
        UIGraphicsEndPDFContext()
        renderView = nil

        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(fileName).pdf")
        do {
            try data.write(to: url, options: .atomic)
        } catch {
            call.reject("Couldn't save the PDF: \(error.localizedDescription)")
            return
        }
        guard let presenter = bridge?.viewController else {
            call.reject("Nothing to show the share sheet on")
            return
        }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            // iPad: the sheet points at the top right, where the ⋯ menu is
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(x: presenter.view.bounds.maxX - 40, y: presenter.view.safeAreaInsets.top + 30, width: 1, height: 1)
            popover.permittedArrowDirections = [.up]
        }
        sheet.completionWithItemsHandler = { _, completed, _, _ in call.resolve(["completed": completed]) }
        presenter.present(sheet, animated: true)
    }
}

/// Things shared to Nodaro wait in an inbox until the app turns them
/// into a note: from the Share Extension (via the App Group container) and
/// from "Open in / Copy to Nodaro" (the app's own Library folder).
///
/// Each share is a folder holding `share.json` and any files:
///     { id, createdAt, title?, items: [{ kind: "url" | "text" | "file", url?, text?, name?, mime?, file? }] }
///
///     ShareInbox.take() → { shares: [{ …share.json, dir }] }
///     ShareInbox.remove({ ids })
///     ShareInbox.setTargets({ notes: [{ id, title }] }) – the notes the Share Extension offers to
///       add to (pinned and recent ones), written to the App Group as ShareTargets.json; a share
///       for one of them has `target: <note id>`. `newspaper: true` also offers "My next newspaper"
///       for links; a share for it has `newspaper: true`
@objc(ShareInboxPlugin)
public class ShareInboxPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ShareInboxPlugin"
    public let jsName = "ShareInbox"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "take", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTargets", returnType: CAPPluginReturnPromise),
    ]

    static var appGroup: String {
        Bundle.main.object(forInfoDictionaryKey: "NodaroAppGroup") as? String ?? "group.com.nodaro.app"
    }

    static var localInbox: URL {
        FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("ShareInbox", isDirectory: true)
    }

    static var inboxes: [URL] {
        var dirs = [localInbox]
        if let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) {
            dirs.append(group.appendingPathComponent("ShareInbox", isDirectory: true))
        }
        return dirs
    }

    /// Copy opened files into the inbox as one share.
    static func importFiles(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        let id = UUID().uuidString
        let dir = localInbox.appendingPathComponent(id, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var items: [[String: Any]] = []
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let name = url.lastPathComponent
            let dest = dir.appendingPathComponent(name)
            do {
                try FileManager.default.copyItem(at: url, to: dest)
                let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                items.append(["kind": "file", "name": name, "mime": mime, "file": name])
            } catch {
                NSLog("Nodaro: couldn't import \(url): \(error)")
            }
        }
        let share: [String: Any] = ["id": id, "createdAt": Date().timeIntervalSince1970 * 1000, "items": items]
        if let data = try? JSONSerialization.data(withJSONObject: share) {
            try? data.write(to: dir.appendingPathComponent("share.json"))
        }
    }

    @objc func take(_ call: CAPPluginCall) {
        var shares: [[String: Any]] = []
        for inbox in Self.inboxes {
            let dirs = (try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil)) ?? []
            for dir in dirs {
                guard let data = try? Data(contentsOf: dir.appendingPathComponent("share.json")),
                      var share = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                share["dir"] = dir.path
                shares.append(share)
            }
        }
        call.resolve(["shares": shares])
    }

    @objc func setTargets(_ call: CAPPluginCall) {
        guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup) else { return call.resolve() }
        let notes: [[String: String]] = (call.getArray("notes") ?? []).prefix(10).compactMap { value in
            guard let n = value as? JSObject, let id = n["id"] as? String, let title = n["title"] as? String else { return nil }
            return ["id": id, "title": title]
        }
        if let data = try? JSONSerialization.data(withJSONObject: ["notes": notes, "newspaper": call.getBool("newspaper") ?? false]) {
            try? data.write(to: group.appendingPathComponent("ShareTargets.json"))
        }
        call.resolve()
    }

    @objc func remove(_ call: CAPPluginCall) {
        let ids = call.getArray("ids", String.self) ?? []
        for inbox in Self.inboxes {
            for id in ids where !id.contains("/") && !id.contains("..") {
                try? FileManager.default.removeItem(at: inbox.appendingPathComponent(id, isDirectory: true))
            }
        }
        call.resolve()
    }
}

/// Shows an attached file with Quick Look (PDF, Word, Excel, Pages, Numbers,
/// Keynote, text, pictures…) or hands it to the share sheet:
///     FilePreview.open({ data: <base64>, name })
///     FilePreview.share({ data: <base64>, name })
///     FilePreview.shareMany({ files: [{ data: <base64>, name }] })  – several at once (a note's Markdown with its pictures)
@objc(FilePreviewPlugin)
public class FilePreviewPlugin: CAPPlugin, CAPBridgedPlugin, QLPreviewControllerDataSource {
    public let identifier = "FilePreviewPlugin"
    public let jsName = "FilePreview"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareMany", returnType: CAPPluginReturnPromise),
    ]
    private var previewURL: URL?

    /// Write the file to a temporary folder under its own name (Quick Look and other apps go by the extension).
    private func temporaryFile(_ call: CAPPluginCall) -> URL? {
        guard let b64 = call.getString("data"), let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
            call.reject("Could not read the file")
            return nil
        }
        let name = (call.getString("name") ?? "File").replacingOccurrences(of: "/", with: "-")
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appendingPathComponent(name)
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            call.reject("Could not save the file: \(error.localizedDescription)")
            return nil
        }
    }

    @objc func open(_ call: CAPPluginCall) {
        guard let url = temporaryFile(call) else { return }
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { return call.reject("Nothing to show the file on") }
            self.previewURL = url
            let preview = QLPreviewController()
            preview.dataSource = self
            presenter.present(preview, animated: true)
            call.resolve()
        }
    }

    @objc func share(_ call: CAPPluginCall) {
        guard let url = temporaryFile(call) else { return }
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { return call.reject("Nothing to show the share sheet on") }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            if let popover = sheet.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
                popover.permittedArrowDirections = []
            }
            sheet.completionWithItemsHandler = { _, _, _, _ in call.resolve() }
            presenter.present(sheet, animated: true)
        }
    }

    /// Several files in one share sheet, each under its own name in one temporary folder.
    @objc func shareMany(_ call: CAPPluginCall) {
        guard let list = call.getArray("files", JSObject.self), !list.isEmpty else {
            call.reject("Nothing to share")
            return
        }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        var urls: [URL] = []
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            for f in list {
                guard let b64 = f["data"] as? String, let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else { continue }
                let name = ((f["name"] as? String) ?? "File").replacingOccurrences(of: "/", with: "-")
                let url = dir.appendingPathComponent(name)
                try data.write(to: url, options: .atomic)
                urls.append(url)
            }
        } catch {
            call.reject("Could not save the files: \(error.localizedDescription)")
            return
        }
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { return call.reject("Nothing to show the share sheet on") }
            let sheet = UIActivityViewController(activityItems: urls, applicationActivities: nil)
            if let popover = sheet.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
                popover.permittedArrowDirections = []
            }
            sheet.completionWithItemsHandler = { _, _, _, _ in call.resolve() }
            presenter.present(sheet, animated: true)
        }
    }

    public func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
        previewURL == nil ? 0 : 1
    }

    public func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        (previewURL ?? URL(fileURLWithPath: "/")) as NSURL
    }
}

extension CGImagePropertyOrientation {
    /// Photos keep their rotation in EXIF; tell Vision which way is up.
    init(_ orientation: UIImage.Orientation) {
        switch orientation {
        case .up: self = .up
        case .down: self = .down
        case .left: self = .left
        case .right: self = .right
        case .upMirrored: self = .upMirrored
        case .downMirrored: self = .downMirrored
        case .leftMirrored: self = .leftMirrored
        case .rightMirrored: self = .rightMirrored
        @unknown default: self = .up
        }
    }
}

/// Lets the web app turn iPadOS Scribble on or off:
///     Scribble.setEnabled({ enabled: false })
@objc(ScribblePlugin)
public class ScribblePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ScribblePlugin"
    public let jsName = "Scribble"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setEnabled", returnType: CAPPluginReturnPromise)
    ]

    @objc func setEnabled(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        DispatchQueue.main.async {
            NodaroBridgeViewController.current?.setScribbleEnabled(enabled)
            call.resolve()
        }
    }
}


// MARK: - Dictionary

/// Apple's dictionary panel ("Look Up") for a word the web app read from handwriting:
///
///     Dictionary.lookUp({ text, x, y, w, h })   (the word's box on screen, in points: the panel points to it on iPad)
@objc(DictionaryPlugin)
public class DictionaryPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DictionaryPlugin"
    public let jsName = "Dictionary"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "lookUp", returnType: CAPPluginReturnPromise)
    ]

    @objc func lookUp(_ call: CAPPluginCall) {
        let text = (call.getString("text") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return call.reject("Nothing to look up") }
        let box = CGRect(x: call.getDouble("x") ?? 0, y: call.getDouble("y") ?? 0, width: call.getDouble("w") ?? 1, height: call.getDouble("h") ?? 1)
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { return call.reject("Nothing to show the dictionary on") }
            let dictionary = UIReferenceLibraryViewController(term: text)
            // a popover on iPad; iPhone shows it as a sheet
            dictionary.modalPresentationStyle = .popover
            if let popover = dictionary.popoverPresentationController {
                popover.sourceView = self.bridge?.webView ?? presenter.view
                popover.sourceRect = box
            }
            presenter.present(dictionary, animated: true) { call.resolve() }
        }
    }
}


// MARK: - Document scanner

/// Apple's document scanner (the one in Notes and Files): finds the page,
/// crops and straightens it, several pages in a row.
///
///     DocumentScanner.scan() → { pages: [<base64 JPEG>], title }   (pages: [] if cancelled)
@objc(DocumentScannerPlugin)
public class DocumentScannerPlugin: CAPPlugin, CAPBridgedPlugin, VNDocumentCameraViewControllerDelegate {
    public let identifier = "DocumentScannerPlugin"
    public let jsName = "DocumentScanner"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
    ]
    private var pending: CAPPluginCall?

    @objc func isAvailable(_ call: CAPPluginCall) {
        call.resolve(["available": VNDocumentCameraViewController.isSupported])
    }

    @objc func scan(_ call: CAPPluginCall) {
        guard VNDocumentCameraViewController.isSupported else {
            call.reject("Document scanning isn’t available on this device.")
            return
        }
        DispatchQueue.main.async {
            self.pending = call
            let scanner = VNDocumentCameraViewController()
            scanner.delegate = self
            self.bridge?.viewController?.present(scanner, animated: true)
        }
    }

    public func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
        let call = pending
        pending = nil
        controller.dismiss(animated: true)
        DispatchQueue.global(qos: .userInitiated).async {
            var pages: [String] = []
            for i in 0..<scan.pageCount {
                let image = Self.downscaled(scan.imageOfPage(at: i), longest: 2400)
                if let data = image.jpegData(compressionQuality: 0.82) { pages.append(data.base64EncodedString()) }
            }
            call?.resolve(["pages": pages, "title": scan.title])
        }
    }

    public func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        controller.dismiss(animated: true)
        pending?.resolve(["pages": [], "title": ""])
        pending = nil
    }

    public func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
        controller.dismiss(animated: true)
        pending?.reject(error.localizedDescription)
        pending = nil
    }

    private static func downscaled(_ image: UIImage, longest: CGFloat) -> UIImage {
        let size = image.size
        let scale = min(1, longest / max(size.width, size.height))
        if scale >= 1 { return image }
        let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: target)) }
    }
}


// MARK: - nodaro:// links, Siri and Shortcuts

/// Links that start something in the app – from the Home Screen widget,
/// Siri / the Shortcuts app, or a setup link:
///
///     nodaro://new[?text=…]   nodaro://record   nodaro://scan
///     nodaro://open?note=<id> nodaro://search?q=…
///     nodaro://connect?data=…
///
/// They wait here until the web app takes them (it may still be starting),
/// and the web app is told when one arrives.
@objc(AppLinksPlugin)
public class AppLinksPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppLinksPlugin"
    public let jsName = "AppLinks"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "take", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openExternal", returnType: CAPPluginReturnPromise),
    ]
    private static var pending: [String] = []

    /// Open a link from a note outside the app: web pages in Safari,
    /// mailto:/tel:/maps links in their apps.
    @objc func openExternal(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw),
              let scheme = url.scheme?.lowercased(), ["http", "https", "mailto", "tel", "sms", "maps", "facetime"].contains(scheme) else {
            call.reject("Not a link that can be opened")
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:]) { ok in
                ok ? call.resolve() : call.reject("Couldn't open the link")
            }
        }
    }
    private static let lock = NSLock()

    static func open(_ url: URL) {
        guard url.scheme?.lowercased() == "nodaro" else { return }
        lock.lock()
        pending.append(url.absoluteString)
        lock.unlock()
        DispatchQueue.main.async {
            NodaroBridgeViewController.current?.bridge?.triggerWindowJSEvent(eventName: "nodaro:app-link")
        }
    }

    @objc func take(_ call: CAPPluginCall) {
        Self.lock.lock()
        let urls = Self.pending
        Self.pending = []
        Self.lock.unlock()
        call.resolve(["urls": urls])
    }
}

/// "New note in Nodaro", "Record a Nodaro voice note", "Scan into
/// Nodaro" – for Siri, Spotlight, the Action button and the Shortcuts app.
@available(iOS 16.0, *)
struct NewNoteIntent: AppIntent {
    static var title: LocalizedStringResource = "New Note"
    static var description = IntentDescription("Start a new note in Nodaro, optionally with some text in it.")
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Text")
    var text: String?

    @MainActor
    func perform() async throws -> some IntentResult {
        var link = URLComponents(string: "nodaro://new")!
        if let text = text, !text.isEmpty { link.queryItems = [URLQueryItem(name: "text", value: text)] }
        if let url = link.url { AppLinksPlugin.open(url) }
        return .result()
    }
}

@available(iOS 16.0, *)
struct RecordVoiceNoteIntent: AppIntent {
    static var title: LocalizedStringResource = "Record a Voice Note"
    static var description = IntentDescription("Start a new note and begin recording.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult {
        AppLinksPlugin.open(URL(string: "nodaro://record")!)
        return .result()
    }
}

@available(iOS 16.0, *)
struct ScanDocumentIntent: AppIntent {
    static var title: LocalizedStringResource = "Scan a Document"
    static var description = IntentDescription("Scan paper pages into a new note.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult {
        AppLinksPlugin.open(URL(string: "nodaro://scan")!)
        return .result()
    }
}

@available(iOS 16.0, *)
struct NodaroShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: NewNoteIntent(),
            phrases: ["New note in \(.applicationName)", "Start a \(.applicationName) note", "Take a note in \(.applicationName)"],
            shortTitle: "New Note",
            systemImageName: "square.and.pencil"
        )
        AppShortcut(
            intent: RecordVoiceNoteIntent(),
            phrases: ["Record a \(.applicationName) voice note", "Record in \(.applicationName)"],
            shortTitle: "Record",
            systemImageName: "mic"
        )
        AppShortcut(
            intent: ScanDocumentIntent(),
            phrases: ["Scan into \(.applicationName)", "Scan a document with \(.applicationName)"],
            shortTitle: "Scan",
            systemImageName: "doc.viewfinder"
        )
    }
}


// MARK: - Audio recorder

/// Records audio natively (like Voice Memos), so a recording keeps going when
/// the screen locks or you switch apps – a web page's microphone is cut off
/// then. The screen is also kept from dimming and locking while recording.
///
///     AudioRecorder.start() → { startedAt }
///     AudioRecorder.stop()  → { path, startedAt, endedAt, mime }   (an .m4a file; read it with Capacitor.convertFileSrc)
///     AudioRecorder.status() → { recording, startedAt }
///     AudioRecorder.remove({ path })
@objc(AudioRecorderPlugin)
public class AudioRecorderPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioRecorderDelegate {
    public let identifier = "AudioRecorderPlugin"
    public let jsName = "AudioRecorder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    /// The one recording now, if any: the app's sound is set up for it.
    static weak var current: AVAudioRecorder?
    private var recorder: AVAudioRecorder? {
        didSet { Self.current = recorder }
    }
    private var fileURL: URL?
    private var startedAt: Date?

    private static func millis(_ d: Date) -> Double { d.timeIntervalSince1970 * 1000 }

    private func askPermission(_ done: @escaping (Bool) -> Void) {
        if #available(iOS 17.0, *) {
            AVAudioApplication.requestRecordPermission { granted in DispatchQueue.main.async { done(granted) } }
        } else {
            AVAudioSession.sharedInstance().requestRecordPermission { granted in DispatchQueue.main.async { done(granted) } }
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        if let r = recorder, r.isRecording, let at = startedAt {
            return call.resolve(["startedAt": Self.millis(at)])
        }
        askPermission { granted in
            guard granted else {
                return call.reject("Microphone access was denied. Allow it in Settings › Nodaro › Microphone.", "denied")
            }
            do {
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
                try session.setActive(true)
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("recording-\(UUID().uuidString).m4a")
                let settings: [String: Any] = [
                    AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                    AVSampleRateKey: 44100,
                    AVNumberOfChannelsKey: 1,
                    AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
                ]
                let r = try AVAudioRecorder(url: url, settings: settings)
                r.delegate = self
                guard r.record() else { return call.reject("The recording couldn’t start.") }
                let now = Date()
                self.recorder = r
                self.fileURL = url
                self.startedAt = now
                // don't let the screen dim and lock while recording
                UIApplication.shared.isIdleTimerDisabled = true
                call.resolve(["startedAt": Self.millis(now)])
            } catch {
                call.reject("The recording couldn’t start: \(error.localizedDescription)")
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let r = self.recorder, let url = self.fileURL, let at = self.startedAt else {
                return call.reject("Not recording.", "not-recording")
            }
            r.stop()
            self.recorder = nil
            self.fileURL = nil
            self.startedAt = nil
            UIApplication.shared.isIdleTimerDisabled = false
            // (a book being read goes on: the sound is for listening again)
            if SpeechAudioPlugin.reading {
                try? SpeechAudioPlugin.listen()
            } else {
                try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            }
            call.resolve(["path": url.path, "startedAt": Self.millis(at), "endedAt": Self.millis(Date()), "mime": "audio/mp4"])
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let r = self.recorder, r.isRecording, let at = self.startedAt {
                call.resolve(["recording": true, "startedAt": Self.millis(at)])
            } else {
                call.resolve(["recording": false])
            }
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        if let path = call.getString("path"), path.hasPrefix(FileManager.default.temporaryDirectory.path) {
            try? FileManager.default.removeItem(atPath: path)
        }
        call.resolve()
    }

    /// iOS stopped it (e.g. another app took the microphone): the app saves what was recorded.
    public func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        if self.recorder === recorder {
            notifyListeners("interrupted", data: ["successfully": flag])
        }
    }
}


// MARK: - Sound for reading aloud

/// The voice (SpeechVoicePlugin) speaks through the app's own audio session.
/// As it is by default, silent mode mutes that, while the page is told it's
/// being said. So while a book is read aloud the session is for playback, like
/// an audiobook's.
///
///     SpeechAudio.begin()
///     SpeechAudio.end()
@objc(SpeechAudioPlugin)
public class SpeechAudioPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SpeechAudioPlugin"
    public let jsName = "SpeechAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "begin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise)
    ]

    /// A book is being read (only used on the main thread).
    static private(set) var reading = false
    static func listen() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .spokenAudio)
        try session.setActive(true)
    }
    private var ending: DispatchWorkItem?

    @objc func begin(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            Self.reading = true
            self.ending?.cancel()
            self.ending = nil
            // a recording has the session (and isn't muted): changing it would cut the microphone off
            if AudioRecorderPlugin.current?.isRecording == true { return call.resolve() }
            do {
                try Self.listen()
                call.resolve()
            } catch {
                call.reject("The sound couldn’t be set up: \(error.localizedDescription)")
            }
        }
    }

    @objc func end(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            Self.reading = false
            self.ending?.cancel()
            // the voice is still stopping, and a session in use can't be put away
            let work = DispatchWorkItem {
                let session = AVAudioSession.sharedInstance()
                // (a recording begun meanwhile has set it up for itself)
                guard session.category == .playback else { return }
                try? session.setActive(false, options: .notifyOthersOnDeactivation)
                try? session.setCategory(.soloAmbient, mode: .default)
            }
            self.ending = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: work)
            call.resolve()
        }
    }
}


// MARK: - The voice for reading aloud

/// WebKit's own voice (`speechSynthesis`) has an audio session apart from the
/// app's, one that mixes with other sound: in a car with CarPlay nothing may be
/// heard of it. This one speaks on the app's session, which SpeechAudioPlugin
/// sets up for playback, so it goes wherever an audiobook would.
///
///     SpeechVoice.voices() → { voices: [{ id, name, lang, default }] }
///     SpeechVoice.speak({ id, text, lang, voice?, rate })   (rate as on the web: 1 is normal)
///     SpeechVoice.cancel()
///     'said' { id, what: 'start' | 'end' | 'stopped' }   (stopped: by a call, or the car or headphones went away)
@objc(SpeechVoicePlugin)
public class SpeechVoicePlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate {
    public let identifier = "SpeechVoicePlugin"
    public let jsName = "SpeechVoice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "voices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise)
    ]

    private lazy var synthesizer: AVSpeechSynthesizer = {
        let s = AVSpeechSynthesizer()
        s.usesApplicationAudioSession = true
        s.delegate = self
        return s
    }()
    /// What's being said (only used on the main thread).
    private var now: (id: Int, utterance: AVSpeechUtterance)?

    override public func load() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(interrupted), name: AVAudioSession.interruptionNotification, object: nil)
        center.addObserver(self, selector: #selector(routeChanged), name: AVAudioSession.routeChangeNotification, object: nil)
    }

    @objc func voices(_ call: CAPPluginCall) {
        // (the first time, the list takes a moment)
        DispatchQueue.global(qos: .userInitiated).async {
            var usual: [String: String] = [:]
            let all = AVSpeechSynthesisVoice.speechVoices().filter { voice in
                if #available(iOS 17.0, *) { return !voice.voiceTraits.contains(.isNoveltyVoice) }
                return true
            }
            for lang in Set(all.map(\.language)) { usual[lang] = AVSpeechSynthesisVoice(language: lang)?.identifier }
            call.resolve(["voices": all.map { ["id": $0.identifier, "name": $0.name, "lang": $0.language, "default": usual[$0.language] == $0.identifier] as [String: Any] }])
        }
    }

    @objc func speak(_ call: CAPPluginCall) {
        guard let id = call.getInt("id"), let text = call.getString("text") else { return call.reject("id and text are needed") }
        let u = AVSpeechUtterance(string: text)
        let lang = call.getString("lang") ?? ""
        u.voice = call.getString("voice").flatMap { AVSpeechSynthesisVoice(identifier: $0) } ?? (lang.isEmpty ? nil : AVSpeechSynthesisVoice(language: lang))
        // Apple's scale isn't "times as fast" (WebKit's 2× comes out at some 7×): these slopes were measured.
        let rate = call.getFloat("rate") ?? 1
        u.rate = max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, AVSpeechUtteranceDefaultSpeechRate + (rate - 1) * (rate < 1 ? 0.75 : 0.23)))
        DispatchQueue.main.async {
            self.hush()
            self.now = (id, u)
            self.synthesizer.speak(u)
            call.resolve()
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.hush()
            call.resolve()
        }
    }

    private func hush() {
        now = nil
        if synthesizer.isSpeaking || synthesizer.isPaused { synthesizer.stopSpeaking(at: .immediate) }
    }

    private func tell(_ what: String, of utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard let now = self.now, now.utterance === utterance else { return }
            if what != "start" { self.now = nil }
            self.notifyListeners("said", data: ["id": now.id, "what": what])
        }
    }
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) { tell("start", of: utterance) }
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) { tell("end", of: utterance) }
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) { tell("stopped", of: utterance) }

    private func stopped() {
        DispatchQueue.main.async {
            // (also between two sentences, when nothing is being said: the next one has to wait)
            let id = self.now?.id ?? 0
            self.hush()
            self.notifyListeners("said", data: ["id": id, "what": "stopped"])
        }
    }
    @objc private func interrupted(_ note: Notification) {
        if note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue { stopped() }
    }
    /// Unplugged from the car or the headphones: it doesn't go on out loud.
    @objc private func routeChanged(_ note: Notification) {
        if note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { stopped() }
    }
}


// MARK: - Face ID / Touch ID

/// Keeps a locked folder's password in the Keychain, readable only after Face
/// ID / Touch ID, so the folder opens with a glance instead of typing it.
/// The item stays on this device (not synced to iCloud) and is dropped if the
/// enrolled faces / fingers change. Works with a free (Personal Team) signing.
///
///     Biometric.available() → { available, kind: 'faceID' | 'touchID' | 'opticID' | 'none' }
///     Biometric.save({ key, secret })
///     Biometric.read({ key, reason }) → { secret }   (rejects 'cancelled' / 'not-found')
///     Biometric.remove({ key })
@objc(BiometricPlugin)
public class BiometricPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BiometricPlugin"
    public let jsName = "Biometric"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]
    private static let service = "com.nodaro.folder-lock"

    private func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: Self.service, kSecAttrAccount as String: key]
    }

    @objc func available(_ call: CAPPluginCall) {
        let ctx = LAContext()
        var err: NSError?
        let ok = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err)
        var kind = "none"
        switch ctx.biometryType {
        case .faceID: kind = "faceID"
        case .touchID: kind = "touchID"
        default:
            if #available(iOS 17.0, *), ctx.biometryType == .opticID { kind = "opticID" }
        }
        call.resolve(["available": ok, "kind": ok ? kind : "none"])
    }

    @objc func save(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), let secret = call.getString("secret") else { return call.reject("key and secret are needed") }
        var cfErr: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, &cfErr) else {
            return call.reject("Face ID isn’t set up on this device.", "unavailable")
        }
        SecItemDelete(query(key) as CFDictionary)
        var item = query(key)
        item[kSecValueData as String] = Data(secret.utf8)
        item[kSecAttrAccessControl as String] = access
        let status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecSuccess { call.resolve() } else { call.reject("Couldn’t save to the Keychain (\(status)).") }
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let key = call.getString("key") else { return call.reject("key is needed") }
        let reason = call.getString("reason") ?? "Unlock the folder"
        // a Keychain read with a Face ID prompt blocks: keep it off the main thread
        DispatchQueue.global(qos: .userInitiated).async {
            let ctx = LAContext()
            ctx.localizedFallbackTitle = ""
            ctx.localizedReason = reason
            var q = self.query(key)
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            q[kSecUseAuthenticationContext as String] = ctx
            var out: CFTypeRef?
            let status = SecItemCopyMatching(q as CFDictionary, &out)
            if status == errSecSuccess, let data = out as? Data, let secret = String(data: data, encoding: .utf8) {
                call.resolve(["secret": secret])
            } else if status == errSecUserCanceled || status == errSecAuthFailed {
                call.reject("Cancelled", "cancelled")
            } else if status == errSecItemNotFound {
                call.reject("Not saved", "not-found")
            } else {
                call.reject("Keychain error \(status)")
            }
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        if let key = call.getString("key") { SecItemDelete(query(key) as CFDictionary) }
        call.resolve()
    }
}


// MARK: - Clipboard with pictures

/// Puts text (plain + rich) and pictures on the clipboard at once, like
/// copying from Notes: a web page can only do that during a tap, and only
/// one picture. The first item is the text (with Nodaro' own copy of the
/// note content in its HTML, for pasting back into a note); each picture is
/// an item of its own, so Notes, Messages and Mail paste them too.
///
///     NativeClipboard.write({ text, html?, images?: [{ data (base64), mime }] })
@objc(NativeClipboardPlugin)
public class NativeClipboardPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeClipboardPlugin"
    public let jsName = "NativeClipboard"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise)
    ]

    @objc func write(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        var images: [[String: Any]] = []
        for img in call.getArray("images", JSObject.self) ?? [] {
            guard let b64 = img["data"] as? String, let data = Data(base64Encoded: b64) else { continue }
            let mime = (img["mime"] as? String) ?? "image/png"
            let type = UTType(mimeType: mime) ?? .png
            images.append([type.identifier: data])
        }
        var first: [String: Any] = text.isEmpty ? [:] : [UTType.utf8PlainText.identifier: text]
        if let html = call.getString("html"), !html.isEmpty { first[UTType.html.identifier] = html }
        // only pictures (no text): the first picture is the first item – what other apps paste –
        // not an item holding just the picture's name
        if text.isEmpty, !images.isEmpty { first.merge(images.removeFirst()) { a, _ in a } }
        let items: [[String: Any]] = [first] + images
        DispatchQueue.main.async {
            UIPasteboard.general.setItems(items, options: [:])
            call.resolve()
        }
    }
}


// MARK: - iCloud Drive backups

/// Backups in the app's own iCloud Drive folder (Files › iCloud Drive › Nodaro › Backups):
/// the "Export everything" zip, made by the web app once a day (lib/icloudBackup.ts), the
/// newest few kept. On a new device signed in to the same Apple account, "Restore from
/// iCloud" reads one back. Needs the iCloud capability (iCloud Documents, container
/// iCloud.<bundle id>) on the app ID; without it, `status` says it isn't available.
///
///     ICloudBackup.status() → { available, reason? }
///     ICloudBackup.begin({ name }); append({ data: base64 }) …; finish({ keep }) → { name, size }
///     ICloudBackup.list() → { backups: [{ name, size, modified (ms), downloaded }] }
///     ICloudBackup.fetch({ name }) → { path }   (a local copy, for Capacitor.convertFileSrc)
@objc(ICloudBackupPlugin)
public class ICloudBackupPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ICloudBackupPlugin"
    public let jsName = "ICloudBackup"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "begin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "append", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fetch", returnType: CAPPluginReturnPromise)
    ]

    /// all file work off the main thread, one thing at a time
    private let queue = DispatchQueue(label: "com.nodaro.icloud-backup")
    /// the backup being written: a temporary file, moved into iCloud Drive when it's complete
    private var pending: (name: String, url: URL, handle: FileHandle)?
    /// keeps the app running a little after it leaves the screen, so a backup under way can finish
    private var bgTask: UIBackgroundTaskIdentifier = .invalid

    /// Documents/Backups in the app's iCloud container (nil: iCloud is off, or the app has no container).
    /// The first call can take a while (it sets up the container), so only off the main thread.
    private func folder() -> URL? {
        guard FileManager.default.ubiquityIdentityToken != nil,
              let root = FileManager.default.url(forUbiquityContainerIdentifier: nil) else { return nil }
        let dir = root.appendingPathComponent("Documents/Backups", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    /// a backup's name: no folders, a .zip
    private func safeName(_ name: String?) -> String? {
        guard let n = name, !n.isEmpty, !n.contains("/"), !n.hasPrefix("."), n.lowercased().hasSuffix(".zip") else { return nil }
        return n
    }

    @objc func status(_ call: CAPPluginCall) {
        queue.async {
            if FileManager.default.ubiquityIdentityToken == nil {
                return call.resolve(["available": false, "reason": "signed-out"])
            }
            call.resolve(self.folder() == nil ? ["available": false, "reason": "no-container"] : ["available": true])
        }
    }

    @objc func begin(_ call: CAPPluginCall) {
        guard let name = safeName(call.getString("name")) else { return call.reject("A backup's name is needed (a .zip).") }
        queue.async {
            self.closePending()
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("icloud-backup-\(UUID().uuidString).zip")
            guard FileManager.default.createFile(atPath: url.path, contents: nil),
                  let handle = try? FileHandle(forWritingTo: url) else { return call.reject("Couldn’t make the backup file.") }
            self.pending = (name, url, handle)
            // strong self is fine: the plugin lives as long as the app, and nothing it owns keeps these closures
            DispatchQueue.main.async {
                if self.bgTask == .invalid {
                    self.bgTask = UIApplication.shared.beginBackgroundTask(withName: "iCloud backup") { self.endBackground() }
                }
            }
            call.resolve()
        }
    }

    @objc func append(_ call: CAPPluginCall) {
        guard let b64 = call.getString("data"), let data = Data(base64Encoded: b64) else { return call.reject("data (base64) is needed") }
        queue.async {
            guard let p = self.pending else { return call.reject("No backup started.") }
            p.handle.write(data)
            call.resolve()
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        let keep = max(1, call.getInt("keep") ?? 14)
        queue.async {
            defer { DispatchQueue.main.async { self.endBackground() } }
            guard let p = self.pending else { return call.reject("No backup started.") }
            self.pending = nil
            try? p.handle.close()
            guard let dir = self.folder() else {
                try? FileManager.default.removeItem(at: p.url)
                return call.reject("iCloud Drive isn’t available: check you’re signed in to iCloud with iCloud Drive on.", "unavailable")
            }
            let dest = dir.appendingPathComponent(p.name)
            var err: NSError?
            var moveErr: Error?
            // the same day's backup is replaced; iCloud uploads it in the background
            NSFileCoordinator().coordinate(writingItemAt: dest, options: .forReplacing, error: &err) { url in
                do {
                    if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
                    try FileManager.default.moveItem(at: p.url, to: url)
                } catch { moveErr = error }
            }
            if let e: NSError = err ?? moveErr.map({ $0 as NSError }) {
                try? FileManager.default.removeItem(at: p.url)
                return call.reject("Couldn’t save to iCloud Drive: \(e.localizedDescription)")
            }
            self.prune(dir, keep: keep)
            let size = (try? dest.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            call.resolve(["name": p.name, "size": size])
        }
    }

    @objc func list(_ call: CAPPluginCall) {
        queue.async {
            guard let dir = self.folder() else { return call.resolve(["backups": []]) }
            call.resolve(["backups": self.entries(dir).map { e -> [String: Any] in
                ["name": e.name, "size": e.size, "modified": e.modified.timeIntervalSince1970 * 1000, "downloaded": e.downloaded]
            }])
        }
    }

    @objc func fetch(_ call: CAPPluginCall) {
        guard let name = safeName(call.getString("name")) else { return call.reject("A backup's name is needed.") }
        queue.async {
            guard let dir = self.folder() else { return call.reject("iCloud Drive isn’t available.", "unavailable") }
            let url = dir.appendingPathComponent(name)
            // on a new device it's only a placeholder until downloaded: ask for it, then wait (up to 5 minutes)
            try? FileManager.default.startDownloadingUbiquitousItem(at: url)
            let until = Date().addingTimeInterval(300)
            while !self.isDownloaded(url) {
                if Date() > until { return call.reject("The backup didn’t download from iCloud in time. Check the connection and try again.") }
                Thread.sleep(forTimeInterval: 0.5)
            }
            let copy = FileManager.default.temporaryDirectory.appendingPathComponent("icloud-restore-\(UUID().uuidString).zip")
            var err: NSError?
            var copyErr: Error?
            NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &err) { src in
                do { try FileManager.default.copyItem(at: src, to: copy) } catch { copyErr = error }
            }
            if let e: NSError = err ?? copyErr.map({ $0 as NSError }) { return call.reject("Couldn’t read the backup: \(e.localizedDescription)") }
            call.resolve(["path": copy.path])
        }
    }

    private struct Entry { let name: String; let url: URL; let size: Int; let modified: Date; let downloaded: Bool }

    /// the backups there, newest first – also those still only in iCloud (".name.zip.icloud" placeholders on older iOS)
    private func entries(_ dir: URL) -> [Entry] {
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey, .ubiquitousItemDownloadingStatusKey]
        let urls = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys, options: [])) ?? []
        var out: [Entry] = []
        for u in urls {
            var name = u.lastPathComponent
            if name.hasPrefix("."), name.hasSuffix(".icloud") { name = String(name.dropFirst().dropLast(7)) }
            guard name.lowercased().hasSuffix(".zip") else { continue }
            let real = dir.appendingPathComponent(name)
            let v = try? u.resourceValues(forKeys: Set(keys))
            out.append(Entry(name: name, url: real, size: v?.fileSize ?? 0, modified: v?.contentModificationDate ?? .distantPast, downloaded: isDownloaded(real)))
        }
        return out.sorted { $0.modified > $1.modified }
    }

    private func isDownloaded(_ url: URL) -> Bool {
        guard let v = try? url.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]), let s = v.ubiquitousItemDownloadingStatus else {
            // not an iCloud item (or not known yet): there if the file is
            return FileManager.default.fileExists(atPath: url.path)
        }
        return s == .current || s == .downloaded
    }

    /// only the newest `keep` backups stay
    private func prune(_ dir: URL, keep: Int) {
        for e in entries(dir).dropFirst(keep) {
            NSFileCoordinator().coordinate(writingItemAt: e.url, options: .forDeleting, error: nil) { url in
                try? FileManager.default.removeItem(at: url)
            }
        }
    }

    private func closePending() {
        if let p = pending {
            try? p.handle.close()
            try? FileManager.default.removeItem(at: p.url)
        }
        pending = nil
    }

    private func endBackground() {
        if bgTask != .invalid {
            UIApplication.shared.endBackgroundTask(bgTask)
            bgTask = .invalid
        }
    }
}


/// HTTPS to your own server without installing a profile
/// =====================================================
///
/// The server's HTTPS certificate comes from its own private authority (CA),
/// which iOS doesn't know. Instead of you installing that CA in Settings and
/// switching on full trust for it, the app trusts it itself – for that one
/// server address only, and only for this app. The web app hands it over
/// (`trust({ host, pem })`, from lib/secureConnect.ts); every HTTPS load,
/// fetch and WebSocket to that host is then checked against that CA alone.
/// Any other host is left to iOS's normal checks.
public class ServerTrustPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ServerTrustPlugin"
    public let jsName = "ServerTrust"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "trust", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise)
    ]
    private static let key = "nodaro.serverTrust"

    /// host (lowercased) → the CA certificate, DER
    private static var pins: [String: Data] {
        get { (UserDefaults.standard.dictionary(forKey: key) as? [String: Data]) ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }

    private static func der(fromPem pem: String) -> Data? {
        let body = pem
            .components(separatedBy: "\n")
            .filter { !$0.hasPrefix("-----") }
            .joined()
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard let data = Data(base64Encoded: body, options: .ignoreUnknownCharacters), !data.isEmpty else { return nil }
        return data
    }

    @objc func trust(_ call: CAPPluginCall) {
        guard let host = call.getString("host")?.lowercased(), !host.isEmpty,
              let pem = call.getString("pem"), let der = Self.der(fromPem: pem),
              SecCertificateCreateWithData(nil, der as CFData) != nil else {
            return call.reject("host and a PEM certificate are needed")
        }
        var all = Self.pins
        all[host] = der
        Self.pins = all
        call.resolve()
    }

    @objc func forget(_ call: CAPPluginCall) {
        guard let host = call.getString("host")?.lowercased() else { return call.reject("host is needed") }
        var all = Self.pins
        all.removeValue(forKey: host)
        Self.pins = all
        call.resolve()
    }

    public override func handleWKWebViewURLAuthenticationChallenge(_ challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) -> Bool {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = space.serverTrust,
              let der = Self.pins[space.host.lowercased()],
              let ca = SecCertificateCreateWithData(nil, der as CFData) else { return false }
        // only this CA, and the certificate must name this host (the SSL policy checks it)
        SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, space.host as CFString))
        SecTrustSetAnchorCertificates(trust, [ca] as CFArray)
        SecTrustSetAnchorCertificatesOnly(trust, true)
        var error: CFError?
        if SecTrustEvaluateWithError(trust, &error) {
            completionHandler(.useCredential, URLCredential(trust: trust))
        } else {
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
        return true
    }
}
