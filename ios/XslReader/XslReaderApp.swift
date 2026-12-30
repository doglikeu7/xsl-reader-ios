import SwiftUI
import UIKit
import WebKit
import Security

@main
struct XslReaderApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

struct ContentView: View {
    @State private var webScheme: ColorScheme = .light

    var body: some View {
        ReaderWebView(onSchemeChange: { scheme in webScheme = scheme })
            .ignoresSafeArea(.all)
            .preferredColorScheme(webScheme)
            .background(
                Color(red: 0.953, green: 0.929, blue: 0.878).ignoresSafeArea()
            )
    }
}

/// Hosts the bundled web app (web/index.html) full screen inside WKWebView.
struct ReaderWebView: UIViewRepresentable {
    let onSchemeChange: (ColorScheme) -> Void

    func makeCoordinator() -> Coordinator {
        let coordinator = Coordinator()
        coordinator.onSchemeChange = onSchemeChange
        return coordinator
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false

        let controller = configuration.userContentController
        controller.add(context.coordinator, name: "theme")
        controller.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "nativeHttp")
        controller.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "keychain")
        controller.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "nativeExport")

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.alwaysBounceHorizontal = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.backgroundColor = UIColor(red: 0.953, green: 0.929, blue: 0.878, alpha: 1)
        webView.isOpaque = false
        webView.backgroundColor = .clear
        #if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        #endif

        if let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        } else {
            webView.loadHTMLString(
                "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><p style=\"font-family:-apple-system;padding:24px\">web/index.html 未打包进应用，请重新同步 mobile 目录后再构建。</p>",
                baseURL: nil
            )
        }
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
        var onSchemeChange: ((ColorScheme) -> Void)?
        private let keychainService = "local.xslreader.mobile.secrets"

        // MARK: - theme (plain message, no reply)

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "theme", let value = message.body as? String else { return }
            let scheme: ColorScheme = value == "dark" ? .dark : .light
            DispatchQueue.main.async { [weak self] in
                self?.onSchemeChange?(scheme)
            }
        }

        // MARK: - request / reply handlers

        func userContentController(
            _ userContentController: WKUserContentController,
            didReceive message: WKScriptMessage,
            replyHandler: @escaping (Any?, String?) -> Void
        ) {
            switch message.name {
            case "nativeHttp": handleHttp(message.body, replyHandler)
            case "keychain": handleKeychain(message.body, replyHandler)
            case "nativeExport": handleExport(message.body, replyHandler)
            default: replyHandler(nil, "未知的原生接口：" + message.name)
            }
        }

        /// HTTPS proxy for Gitee (the web app is loaded from file:// and would otherwise hit CORS).
        private func handleHttp(_ body: Any, _ reply: @escaping (Any?, String?) -> Void) {
            guard let payload = body as? [String: Any],
                  let method = payload["method"] as? String,
                  let urlString = payload["url"] as? String,
                  let url = URL(string: urlString),
                  let scheme = url.scheme?.lowercased() else {
                reply(nil, "请求参数无效")
                return
            }
            let host = url.host?.lowercased() ?? ""
            let allowed = scheme == "https" || (scheme == "http" && (host == "127.0.0.1" || host == "localhost"))
            guard allowed else {
                reply(nil, "只允许 HTTPS 请求")
                return
            }

            var request = URLRequest(url: url)
            request.httpMethod = method.uppercased()
            request.timeoutInterval = 240
            request.cachePolicy = .reloadIgnoringLocalCacheData
            if let headers = payload["headers"] as? [String: Any] {
                for (key, value) in headers {
                    if let text = value as? String {
                        request.setValue(text, forHTTPHeaderField: key)
                    }
                }
            }
            if let bodyString = payload["body"] as? String, !bodyString.isEmpty {
                request.httpBody = bodyString.data(using: .utf8)
            }

            let task = URLSession.shared.dataTask(with: request) { data, response, error in
                if let error = error {
                    DispatchQueue.main.async { reply(nil, error.localizedDescription) }
                    return
                }
                let http = response as? HTTPURLResponse
                let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                DispatchQueue.main.async {
                    reply(["status": http?.statusCode ?? 0, "body": text], nil)
                }
            }
            task.resume()
        }

        // MARK: - Keychain (Gitee private token stays on this device)

        private func keychainQuery(_ key: String) -> [String: Any] {
            return [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: keychainService,
                kSecAttrAccount as String: key,
            ]
        }

        private func handleKeychain(_ body: Any, _ reply: @escaping (Any?, String?) -> Void) {
            guard let payload = body as? [String: Any],
                  let action = payload["action"] as? String,
                  let key = payload["key"] as? String, !key.isEmpty else {
                reply(nil, "参数无效")
                return
            }
            let base = keychainQuery(key)
            switch action {
            case "get":
                var query = base
                query[kSecReturnData as String] = true
                query[kSecMatchLimit as String] = kSecMatchLimitOne
                var item: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &item)
                if status == errSecSuccess, let data = item as? Data {
                    reply(String(data: data, encoding: .utf8) ?? "", nil)
                } else if status == errSecItemNotFound {
                    reply("", nil)
                } else {
                    reply(nil, "读取 Keychain 失败（\(status)）")
                }
            case "set":
                guard let value = payload["value"] as? String, let data = value.data(using: .utf8) else {
                    reply(nil, "参数无效")
                    return
                }
                let attributes: [String: Any] = [
                    kSecValueData as String: data,
                    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
                ]
                let updated = SecItemUpdate(base as CFDictionary, attributes as CFDictionary)
                if updated == errSecItemNotFound {
                    var add = base
                    add.merge(attributes) { _, new in new }
                    let added = SecItemAdd(add as CFDictionary, nil)
                    if added == errSecSuccess {
                        reply(true, nil)
                    } else {
                        reply(nil, "写入 Keychain 失败（\(added)）")
                    }
                } else if updated == errSecSuccess {
                    reply(true, nil)
                } else {
                    reply(nil, "更新 Keychain 失败（\(updated)）")
                }
            case "delete":
                let status = SecItemDelete(base as CFDictionary)
                if status == errSecSuccess || status == errSecItemNotFound {
                    reply(true, nil)
                } else {
                    reply(nil, "删除 Keychain 失败（\(status)）")
                }
            default:
                reply(nil, "未知的 Keychain 操作")
            }
        }

        // MARK: - Export TXT via the system share sheet ("存储到文件")

        private func handleExport(_ body: Any, _ reply: @escaping (Any?, String?) -> Void) {
            guard let payload = body as? [String: Any],
                  let text = payload["text"] as? String,
                  let filename = payload["filename"] as? String else {
                reply(nil, "参数无效")
                return
            }
            let cleaned = filename
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "\\", with: "_")
                .replacingOccurrences(of: ":", with: "_")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let target = FileManager.default.temporaryDirectory.appendingPathComponent(cleaned.isEmpty ? "book.txt" : cleaned)
            do {
                try Data(text.utf8).write(to: target, options: .atomic)
            } catch {
                reply(nil, "写入临时文件失败：" + error.localizedDescription)
                return
            }
            DispatchQueue.main.async {
                guard let controller = Self.topViewController() else {
                    reply(nil, "没有可用的窗口")
                    return
                }
                let activity = UIActivityViewController(activityItems: [target], applicationActivities: nil)
                if let popover = activity.popoverPresentationController {
                    popover.sourceView = controller.view
                    popover.sourceRect = CGRect(x: controller.view.bounds.midX, y: controller.view.bounds.midY, width: 0, height: 0)
                    popover.permittedArrowDirections = []
                }
                controller.present(activity, animated: true) {
                    reply(["ok": true], nil)
                }
            }
        }

        private static func topViewController() -> UIViewController? {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let windows = scenes.flatMap { $0.windows }
            guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first else { return nil }
            var top = window.rootViewController
            while let presented = top?.presentedViewController {
                top = presented
            }
            return top
        }

        // Keep reading in the bundled web app; send any future external links to Safari.
        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if let url = navigationAction.request.url,
               let scheme = url.scheme?.lowercased(),
               scheme == "http" || scheme == "https" {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }
    }
}
