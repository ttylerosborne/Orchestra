import Capacitor
import SwiftUI
import WebKit

struct WebScreen: UIViewControllerRepresentable {
    let model: AppModel

    func makeUIViewController(context: Context) -> WebScreenController { WebScreenController(model: model) }
    func updateUIViewController(_ controller: WebScreenController, context: Context) {}
}

final class WebScreenController: CAPBridgeViewController, WebScreenPage {
    private let model: AppModel
    private var navigation: NavigationDelegate?
    private var watching: [NSKeyValueObservation] = []
    private let preview = FilePreview()

    init(model: AppModel) {
        self.model = model
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("Made in code only") }

    override func capacitorDidLoad() {
        guard let webView, let capacitor = webView.navigationDelegate as? WebViewDelegationHandler else { return }
        model.web = self
        let navigation = NavigationDelegate(capacitor: capacitor, model: model) { [weak self] id in self?.openFile(id) }
        self.navigation = navigation // the web view doesn't keep it
        webView.navigationDelegate = navigation
        webView.allowsBackForwardNavigationGestures = true
        // The page turns on pull to refresh when it runs as an app from the home screen. Here it does too.
        webView.configuration.userContentController.addUserScript(WKUserScript(
            source: "Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });",
            injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        watching = [
            webView.observe(\.url) { [weak self] webView, _ in
                MainActor.assumeIsolated {
                    if let url = webView.url { self?.model.webMoved(to: url) }
                }
            },
            webView.observe(\.themeColor) { [weak self] webView, _ in
                MainActor.assumeIsolated { self?.model.webIsDark = webView.themeColor?.isDark ?? false }
            },
        ]
    }

    func load(_ url: URL) {
        webView?.load(URLRequest(url: url))
    }

    private func openFile(_ id: String) {
        Task {
            do {
                preview.show(try await model.file(id: id), from: self)
            } catch {
                let alert = UIAlertController(title: "Couldn't open the file", message: AppModel.words(for: error).detail, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                present(alert, animated: true)
            }
        }
    }
}

/// Hears about page loads, and passes everything on to Capacitor's own delegate.
final class NavigationDelegate: NSObject, WKNavigationDelegate {
    nonisolated(unsafe) private let capacitor: WebViewDelegationHandler
    private let model: AppModel
    private let openFile: (String) -> Void

    init(capacitor: WebViewDelegationHandler, model: AppModel, openFile: @escaping (String) -> Void) {
        self.capacitor = capacitor
        self.model = model
        self.openFile = openFile
    }

    // Whatever isn't handled below goes to Capacitor.
    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || capacitor.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        capacitor.responds(to: selector) ? capacitor : super.forwardingTarget(for: selector)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let newWindow = action.targetFrame == nil
        if let url = action.request.url, newWindow || action.targetFrame?.isMainFrame == true {
            switch model.site.route(url) {
            case .file(let id):
                // Loaded as a page, a file would have no way back.
                decisionHandler(.cancel)
                openFile(id)
                return
            case .page where newWindow, .signIn where newWindow:
                // Capacitor would send this to Safari, which isn't signed in.
                decisionHandler(.cancel)
                webView.load(action.request)
                return
            default: break
            }
        }
        capacitor.webView(webView, decidePolicyFor: action, decisionHandler: decisionHandler)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        model.webShowed(webView.url)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        capacitor.webView(webView, didFail: navigation, withError: error)
        model.webFailed(error, url: failedURL(error) ?? webView.url)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        capacitor.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
        model.webFailed(error, url: failedURL(error) ?? webView.url)
    }

    private func failedURL(_ error: Error) -> URL? {
        (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL
    }
}

extension UIColor {
    var isDark: Bool {
        var (red, green, blue): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
        guard getRed(&red, green: &green, blue: &blue, alpha: nil) else { return false }
        return 0.299 * red + 0.587 * green + 0.114 * blue < 0.5
    }
}
