import XCTest
@testable import App

/// Answers requests without a network, and remembers what was asked.
final class FakeServer: URLProtocol {
    typealias Answer = (status: Int, headers: [String: String], body: String)
    static var answer: (URLRequest) throws -> Answer = { _ in (500, [:], "") }
    static var asked: [URLRequest] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        Self.asked.append(request)
        do {
            let answer = try Self.answer(request)
            let response = HTTPURLResponse(url: request.url!, statusCode: answer.status, httpVersion: "HTTP/1.1", headerFields: answer.headers)!
            if answer.status == 302, let to = answer.headers["Location"].flatMap(URL.init(string:)) {
                var next = request
                next.url = to
                client?.urlProtocol(self, wasRedirectedTo: next, redirectResponse: response)
                return
            }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(answer.body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
}

final class DeviceAPITests: XCTestCase {
    private var api: LiveDeviceAPI!

    override func setUp() {
        FakeServer.asked = []
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [FakeServer.self]
        api = LiveDeviceAPI(site: Site(base: URL(string: "https://orchestra.example")!), session: URLSession(configuration: config))
    }

    private func failure(_ work: () async throws -> Void) async -> APIFailure? {
        do { try await work(); return nil } catch { return error as? APIFailure }
    }

    func testSignInGivesTheToken() async throws {
        FakeServer.answer = { _ in (201, [:], #"{"token":"ord_1","device":{"id":"d"}}"#) }
        let token = try await api.signIn(password: "p", name: "Phone")
        XCTAssertEqual(token, "ord_1")
        XCTAssertEqual(FakeServer.asked.first?.url?.path, "/api/device")
        XCTAssertEqual(FakeServer.asked.first?.httpMethod, "POST")
    }

    func testAWrongPasswordSaysSo() async {
        FakeServer.answer = { _ in (401, [:], #"{"error":{"code":"wrong_password","message":"That's not it."}}"#) }
        let said = await failure { _ = try await self.api.signIn(password: "p", name: "Phone") }
        XCTAssertEqual(said, .refused("That's not it."))
    }

    func testTheSessionCookie() async throws {
        FakeServer.answer = { _ in
            (204, ["Set-Cookie": "__Host-orchestra_session=abc.def; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=lax"], "")
        }
        let cookie = try await api.openSession(token: "ord_1")
        XCTAssertEqual(cookie.name, "__Host-orchestra_session")
        XCTAssertEqual(cookie.value, "abc.def")
        XCTAssertTrue(cookie.isHTTPOnly)
        XCTAssertTrue(cookie.isSecure)
        XCTAssertEqual(FakeServer.asked.first?.value(forHTTPHeaderField: "Authorization"), "Bearer ord_1")
    }

    func testARevokedToken() async {
        FakeServer.answer = { _ in (401, [:], #"{"error":{"code":"unauthorized","message":"No."}}"#) }
        let said = await failure { _ = try await self.api.openSession(token: "ord_1") }
        XCTAssertEqual(said, .signedOut)
    }

    func testAServerErrorIsNotASignOut() async {
        FakeServer.answer = { _ in (503, [:], "<html>") }
        let said = await failure { _ = try await self.api.openSession(token: "ord_1") }
        guard case .refused = said else { return XCTFail("\(String(describing: said))") }
        // Something in front of Orchestra asks for a sign-in of its own.
        FakeServer.answer = { _ in (401, [:], "<html>") }
        let other = await failure { _ = try await self.api.openSession(token: "ord_1") }
        guard case .refused = other else { return XCTFail("\(String(describing: other))") }
    }

    func testNoNetwork() async {
        FakeServer.answer = { _ in throw URLError(.notConnectedToInternet) }
        let offline = await failure { _ = try await self.api.openSession(token: "ord_1") }
        XCTAssertEqual(offline, .unreachable(offline: true))
        FakeServer.answer = { _ in throw URLError(.cannotConnectToHost) }
        let down = await failure { _ = try await self.api.openSession(token: "ord_1") }
        XCTAssertEqual(down, .unreachable(offline: false))
    }

    func testTheTokenDoesNotFollowAFileToItsStorage() async throws {
        FakeServer.answer = { request in
            request.url?.host == "storage.example"
                ? (200, ["Content-Disposition": #"attachment; filename="plan.md""#], "# Plan")
                : (302, ["Location": "https://storage.example/signed"], "")
        }
        let file = try await api.file(id: "f1", token: "ord_1")
        XCTAssertEqual(file.lastPathComponent, "plan.md")
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "# Plan")
        XCTAssertEqual(FakeServer.asked.map { $0.url?.host }, ["orchestra.example", "storage.example"])
        XCTAssertEqual(FakeServer.asked.first?.value(forHTTPHeaderField: "Authorization"), "Bearer ord_1")
        XCTAssertNil(FakeServer.asked.last?.value(forHTTPHeaderField: "Authorization"))
        api.forgetFiles()
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }
}
