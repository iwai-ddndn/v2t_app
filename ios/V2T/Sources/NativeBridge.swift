import AVFoundation
import UIKit
import WebKit

/// Web 版の画面とアプリ側の録音をつなぐ。
/// - Web → アプリ: window.webkit.messageHandlers.v2t.postMessage({ cmd, ... }) が返事を返す(Promise)
/// - アプリ → Web: window.__v2tNative([イベント...]) を呼ぶ。true が返ったら届いたとみなす
///   画面が裏にある間は Web 側が止まっているので、文字起こしはためておき、表に戻ったときにまとめて届ける
@MainActor
final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var webView: WKWebView?
    private let capture = AudioCapture()
    private var engine: TranscriptionEngine?
    private var ring: RingBuffer?
    private var running = false
    private var pending: [[String: Any]] = []
    private var latestInterim: String?
    private var flushing = false

    override init() {
        super.init()
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.flush() }
        }
    }

    // MARK: Web → アプリ
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return (nil, "不正な呼び出しです") }
        switch cmd {
        case "hello":
            defer { flush() }
            return (["running": running, "ringSec": ringSec, "engines": ["openai", "soniox"]], nil)
        case "start":
            do { try await start(body); return (true, nil) } catch { return (nil, error.localizedDescription) }
        case "stop":
            return (["usageSec": await stop()], nil)
        case "ring":
            return (["sec": ringSec], nil)
        case "pcm":
            let sec = body["sec"] as? Double ?? 30
            let pcm = ring?.last(seconds: sec) ?? []
            return (pcm.withUnsafeBufferPointer { Data(buffer: $0) }.base64EncodedString(), nil)
        default:
            return (nil, "未対応の命令です: \(cmd)")
        }
    }

    private var ringSec: Double { Double(ring?.filled ?? 0) / sampleRate }

    // MARK: 録音
    private func start(_ a: [String: Any]) async throws {
        guard !running else { return }
        guard await AVAudioApplication.requestRecordPermission() else {
            throw AppError("マイクが許可されていません(設定アプリ → 会議メモ → マイク)")
        }
        let str = { (k: String, d: String) in (a[k] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? d }
        let num = { (k: String, d: Double) in a[k] as? Double ?? d }
        let offset = num("offset", 0)
        let lang = String(str("lang", "ja-JP").prefix(2))
        let cb = Self.makeCallbacks(self)
        let eng: TranscriptionEngine
        switch str("engine", "openai") {
        case "soniox":
            let startDate = Date()
            eng = SonioxEngine(apiKey: str("sonioxKey", ""), model: str("sonioxModel", "stt-rt-v5"), lang: lang,
                               diarize: a["diarize"] as? Bool ?? false, glossary: str("glossary", ""),
                               normalize: a["normalize"] as? Bool ?? true,
                               now: { offset + Date().timeIntervalSince(startDate) }, callbacks: cb)
        default:
            eng = OpenAIEngine(apiKey: str("openaiKey", ""), model: str("openaiModel", "gpt-transcribe"), lang: lang,
                               glossary: str("glossary", ""), normalize: a["normalize"] as? Bool ?? true,
                               minSec: num("chunkMin", 8), maxSec: num("chunkMax", 20), offset: offset,
                               baseURL: str("openaiBaseUrl", ""), callbacks: cb)
        }
        // 新しい記録(経過 0 秒から)なら聞き直し用の音声も新しくする
        if ring == nil || offset == 0 { ring = RingBuffer(seconds: max(1, Int(num("ringMinutes", 10))) * 60) }
        try await eng.start()
        capture.onFrame = Self.makeFrameHandler(ring: ring!, engine: eng, bridge: self)
        capture.onStatus = cb.onStatus
        do { try capture.start() } catch { _ = await eng.stop(); throw error }
        engine = eng; running = true
    }

    private func stop() async -> Double {
        guard running, let eng = engine else { return 0 }
        capture.stop()
        running = false
        let sec = await eng.stop()
        engine = nil
        flush()
        return sec
    }

    // MARK: アプリ → Web
    private func emit(_ e: [String: Any]) {
        let active = UIApplication.shared.applicationState == .active
        switch e["type"] as? String {
        case "level": if active && !flushing && pending.isEmpty { deliver([e]) { _ in } }; return
        case "interim": latestInterim = e["text"] as? String ?? ""
        default: pending.append(e)
        }
        if active { flush() }
    }

    func flush() {
        guard !flushing, UIApplication.shared.applicationState == .active else { return }
        var batch = pending
        if let t = latestInterim { batch.append(["type": "interim", "text": t]) }
        guard !batch.isEmpty else { return }
        let n = pending.count, interim = latestInterim
        flushing = true
        deliver(batch) { [weak self] ok in
            guard let self else { return }
            self.flushing = false
            guard ok else { return }   // Web 側がまだ準備できていなければ、次の機会(hello・表に戻ったとき)に送り直す
            self.pending.removeFirst(min(n, self.pending.count))
            if self.latestInterim == interim { self.latestInterim = nil }
            if !self.pending.isEmpty || self.latestInterim != nil { self.flush() }
        }
    }

    private func deliver(_ events: [[String: Any]], done: @escaping @MainActor (Bool) -> Void) {
        guard let webView, let data = try? JSONSerialization.data(withJSONObject: events), let json = String(data: data, encoding: .utf8) else {
            done(false); return
        }
        webView.evaluateJavaScript("window.__v2tNative ? window.__v2tNative(\(json)) === true : false") { result, _ in
            MainActor.assumeIsolated { done(result as? Bool == true) }
        }
    }

    // MARK: 別スレッドから呼ばれるクロージャ(MainActor に紐づけないよう nonisolated で作る)
    nonisolated private static func makeCallbacks(_ b: NativeBridge) -> EngineCallbacks {
        let send = { (e: [String: Any]) in DispatchQueue.main.async { MainActor.assumeIsolated { b.emit(e) } } }
        return EngineCallbacks(
            onSegment: { s in
                var e: [String: Any] = ["type": "segment", "t": s.t, "text": s.text]
                if let sp = s.speaker { e["speaker"] = sp }
                send(e)
            },
            onInterim: { t in send(["type": "interim", "text": t]) },
            onStatus: { t in send(["type": "status", "text": t]) }
        )
    }

    nonisolated private static func makeFrameHandler(ring: RingBuffer, engine: TranscriptionEngine, bridge b: NativeBridge) -> ([Int16]) -> Void {
        let meter = Vad()
        #if DEBUG
        // 開発中の動作確認用(シミュレーターはマイクが無音のことがある): 環境変数 V2T_DEBUG_AUDIO の WAV(16kHz mono)をマイクの代わりに繰り返し流す
        let file = ProcessInfo.processInfo.environment["V2T_DEBUG_AUDIO"].flatMap { try? Data(contentsOf: URL(fileURLWithPath: $0)) }
        let samples: [Int16] = file.map { d in d.dropFirst(44).withUnsafeBytes { Array($0.bindMemory(to: Int16.self)) } } ?? []
        var pos = 0
        #endif
        return { input in
            var pcm = input
            #if DEBUG
            if !samples.isEmpty {
                pcm = (0..<input.count).map { i in samples[(pos + i) % samples.count] }
                pos = (pos + input.count) % samples.count
            }
            #endif
            ring.push(pcm)
            engine.feed(pcm)
            let v = meter.push(pcm)
            DispatchQueue.main.async { MainActor.assumeIsolated { b.emit(["type": "level", "db": v.levelDb, "speech": v.speech]) } }
        }
    }
}
