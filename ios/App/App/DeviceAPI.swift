import Foundation

enum APIFailure: Error, Equatable {
    /// The token no longer works: revoked, signed out everywhere, or unused for too long.
    case signedOut
    /// The server answered with a no, and this is what it said.
    case refused(String)
    /// No answer at all.
    case unreachable(offline: Bool)
}

protocol DeviceAPI {
    func signIn(password: String, name: String) async throws -> String
    func signOut(token: String) async throws
    func openSession(token: String) async throws -> HTTPCookie
    /// Downloads a file to a folder of its own and returns where it is.
    func file(id: String, token: String) async throws -> URL
    /// Deletes every downloaded copy.
    func forgetFiles()
}

/// The calls described in docs/owner-devices.md.
struct LiveDeviceAPI: DeviceAPI {
    let site: Site
    var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral // nothing about the account is written to disk
        config.httpCookieAcceptPolicy = .never
        config.timeoutIntervalForRequest = 20
        return URLSession(configuration: config)
    }()

    func signIn(password: String, name: String) async throws -> String {
        struct Body: Encodable { let password: String; let name: String }
        struct Answer: Decodable { let token: String }
        var request = URLRequest(url: site.url("api/device"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(Body(password: password, name: name))
        let (data, response) = try await send(request)
        // A wrong password is a 401 too, so it must not read as "signed out" here.
        guard response.statusCode == 201, let answer = try? JSONDecoder().decode(Answer.self, from: data) else {
            throw refusal(data, response)
        }
        return answer.token
    }

    func signOut(token: String) async throws {
        _ = try await call("DELETE", "api/device", token: token)
    }

    func openSession(token: String) async throws -> HTTPCookie {
        let (data, response) = try await call("POST", "api/device/session", token: token)
        let headers = response.allHeaderFields as? [String: String] ?? [:]
        guard let cookie = HTTPCookie.cookies(withResponseHeaderFields: headers, for: site.base).first(where: { $0.name.hasSuffix("orchestra_session") })
        else { throw refusal(data, response) }
        return cookie
    }

    func file(id: String, token: String) async throws -> URL {
        let (data, response) = try await call("GET", "api/v1/files/\(id)/content", token: token)
        let name = ((response.suggestedFilename ?? "File") as NSString).lastPathComponent
        let folder = files.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(name)
        try data.write(to: file, options: .completeFileProtection)
        return file
    }

    private var files: URL { FileManager.default.temporaryDirectory.appendingPathComponent("files", isDirectory: true) }

    func forgetFiles() {
        try? FileManager.default.removeItem(at: files)
    }

    private func call(_ method: String, _ path: String, token: String) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: site.url(path))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await send(request)
        // Only Orchestra itself can say so, not something in front of it that wants a sign-in of its own.
        if response.statusCode == 401, problem(in: data)?.code == "unauthorized" { throw APIFailure.signedOut }
        guard (200 ..< 300).contains(response.statusCode) else { throw refusal(data, response) }
        return (data, response)
    }

    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await session.data(for: request, delegate: KeepTokenHome(site: site))
            guard let http = response as? HTTPURLResponse else { throw APIFailure.unreachable(offline: false) }
            return (data, http)
        } catch let error as URLError {
            throw APIFailure.unreachable(offline: error.isOffline)
        }
    }

    private func refusal(_ data: Data, _ response: HTTPURLResponse) -> APIFailure {
        .refused(problem(in: data)?.message ?? "Orchestra had a problem (\(response.statusCode)). Try again in a moment.")
    }

    private struct Problem: Decodable { let code: String; let message: String }

    private func problem(in data: Data) -> Problem? {
        struct Answer: Decodable { let error: Problem }
        return (try? JSONDecoder().decode(Answer.self, from: data))?.error
    }
}

extension URLError {
    var isOffline: Bool {
        [.notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff].contains(code)
    }
}

/// Files redirect to the file storage, which is another site. The token must not travel along.
private final class KeepTokenHome: NSObject, URLSessionTaskDelegate {
    private let site: Site
    init(site: Site) { self.site = site }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        var request = request
        if let url = request.url, !site.contains(url) { request.setValue(nil, forHTTPHeaderField: "Authorization") }
        completionHandler(request)
    }
}
