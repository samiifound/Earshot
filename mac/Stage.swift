import SwiftUI
import WebKit

/// The earbuds in 3D, drawn by the same buds3d.js as in the other apps.
struct Stage: NSViewRepresentable {
    let buds: Buds
    let look: Look

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> WKWebView {
        let settings = WKWebViewConfiguration()
        settings.setURLSchemeHandler(WebFiles(), forURLScheme: "earshot")
        let view = WKWebView(frame: .zero, configuration: settings)
        view.setValue(false, forKey: "drawsBackground")  // see-through; there is no public way
        view.navigationDelegate = context.coordinator
        view.setAccessibilityElement(false)
        let animate = UserDefaults.standard.bool(forKey: "animate") ? "#animate" : ""
        view.load(URLRequest(url: URL(string: "earshot://app/buds.html" + animate)!))
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        func sides(_ test: (Buds.Part) -> Bool) -> String { "{left:\(test(.left)),right:\(test(.right))}" }
        let charging = Buds.Part.allCases.contains(where: buds.isCharging)
        let tone = charging ? "live" : buds.lowest.map { $0 <= 20 ? "low" : "signal" } ?? "none"
        let caseLow = (buds.battery[.box]?.level ?? 100) <= 20 && !buds.isCharging(.box)
        // One that doesn't say anything is away, unless neither does.
        let present = sides { buds.battery[$0] != nil || buds.lowest == nil }
        let docked = sides { buds.docked.contains($0) || buds.isCharging($0) }
        context.coordinator.script = """
            update({look:\(look.scene),color:"\(buds.color)",present:\(present),docked:\(docked),\
            tone:"\(tone)",caseLow:\(caseLow)})
            """
        context.coordinator.run(view)
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var script = ""
        private var loaded = false

        func run(_ view: WKWebView) {
            if loaded { view.evaluateJavaScript(script) }
        }

        func webView(_ view: WKWebView, didFinish _: WKNavigation!) {
            loaded = true
            run(view)
        }
    }
}

/// Pages can't fetch files next to them from a file address, so they get an address of their own.
final class WebFiles: NSObject, WKURLSchemeHandler {
    private static let types = ["html": "text/html", "js": "text/javascript"]

    func webView(_: WKWebView, start task: WKURLSchemeTask) {
        let url = task.request.url!
        let file = Bundle.main.resourceURL!.appending(path: "web" + url.path)
        guard let data = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let type = Self.types[url.pathExtension] ?? "application/octet-stream"
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil,
                                        headerFields: ["Content-Type": type])!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_: WKWebView, stop _: WKURLSchemeTask) {}
}
