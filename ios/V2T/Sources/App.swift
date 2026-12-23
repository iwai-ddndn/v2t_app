import SwiftUI
import WebKit

/// 会議メモ(Web 版)をそのまま表示し、録音と文字起こしだけをアプリ側で受け持つ。
/// アプリ側で録音するので、画面を消しても・他のアプリに切り替えても録音が続く(UIBackgroundModes=audio)
let appURL: URL = {
    #if DEBUG
    // 開発中は、起動時の環境変数 V2T_APP_URL で手元の開発サーバーを開ける
    if let s = ProcessInfo.processInfo.environment["V2T_APP_URL"], let u = URL(string: s) { return u }
    #endif
    return URL(string: Bundle.main.object(forInfoDictionaryKey: "V2TAppURL") as? String ?? "https://iwai-ddndn.github.io/v2t_app/")!
}()

@main
@MainActor
struct V2TApp: App {
    @State private var bridge = NativeBridge()
    var body: some Scene {
        WindowGroup {
            WebContainer(bridge: bridge).ignoresSafeArea()
        }
    }
}

struct WebContainer: UIViewRepresentable {
    let bridge: NativeBridge

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.applicationNameForUserAgent = "V2TNative/1"
        cfg.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "v2t")
        #if DEBUG
        // 開発中の動作確認用: 起動時の環境変数 V2T_DEBUG_JS をページの読み込み前に実行する(設定の仕込みなど)
        if let js = ProcessInfo.processInfo.environment["V2T_DEBUG_JS"] {
            cfg.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        #endif
        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.navigationDelegate = context.coordinator
        wv.uiDelegate = context.coordinator
        wv.isOpaque = false
        wv.backgroundColor = .systemBackground
        wv.scrollView.contentInsetAdjustmentBehavior = .never   // 余白は Web 側が safe-area-inset で取る
        #if DEBUG
        wv.isInspectable = true
        #endif
        bridge.webView = wv
        wv.load(URLRequest(url: appURL))
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        /// 会議メモ以外のページ(Notion・API キーの発行ページなど)は Safari で開く
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = action.request.url else { return .allow }
            if action.shouldPerformDownload { return .download }
            let external = url.host != appURL.host && ["http", "https"].contains(url.scheme ?? "")
            if external && (action.navigationType == .linkActivated || action.targetFrame?.isMainFrame != false) {
                await UIApplication.shared.open(url)
                return .cancel
            }
            return .allow
        }

        /// target=_blank・window.open は Safari で開く
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url { UIApplication.shared.open(url) }
            return nil
        }

        /// 端末の音声認識(Web 側でマイクを使う方式)を選んだときのマイク許可
        func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                     initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
            origin.host == appURL.host ? .grant : .deny
        }

        /// 裏で表示用のプロセスが落ちたら読み込み直す(録音はアプリ側で続いていて、未配達の文字起こしは読み込み後に届ける)
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    }
}
