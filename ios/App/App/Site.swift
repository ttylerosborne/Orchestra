import Foundation

/// The Orchestra server this build talks to, and what an address on it means to the app.
struct Site {
    let base: URL

    enum Route: Equatable {
        case signIn(next: URL)
        case file(id: String)
        case page
        case elsewhere
    }

    /// The same address Capacitor loads, from the file `npm run sync` writes.
    static let current: Site = {
        struct Config: Decodable {
            struct Server: Decodable { let url: URL }
            let server: Server
        }
        guard let file = Bundle.main.url(forResource: "capacitor.config", withExtension: "json"),
              let data = try? Data(contentsOf: file),
              let config = try? JSONDecoder().decode(Config.self, from: data)
        else { fatalError("capacitor.config.json is missing. Run `npm run sync` in ios/.") }
        return Site(base: config.server.url)
    }()

    func url(_ path: String) -> URL {
        base.appendingPathComponent(path)
    }

    func contains(_ url: URL) -> Bool {
        url.scheme?.lowercased() == base.scheme?.lowercased() && url.host?.lowercased() == base.host?.lowercased()
            && url.port == base.port && url.user == nil && url.password == nil
    }

    func route(_ url: URL) -> Route {
        guard contains(url) else { return .elsewhere }
        if url.path == "/login" { return .signIn(next: next(after: url)) }
        let parts = url.pathComponents
        if parts.count == 3, parts[1] == "files" { return .file(id: parts[2]) }
        return .page
    }

    /// Where the sign-in page would go on to. Only ever a page of this site: not a file, and not the sign-in page itself.
    private func next(after login: URL) -> URL {
        let path = URLComponents(url: login, resolvingAgainstBaseURL: true)?.queryItems?.first { $0.name == "next" }?.value
        guard let path, path.hasPrefix("/"), let url = URL(string: path, relativeTo: base)?.absoluteURL,
              url.path != "/login", route(url) == .page
        else { return base }
        return url
    }
}
