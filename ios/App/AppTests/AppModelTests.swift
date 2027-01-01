import WebKit
import XCTest
@testable import App

private final class FakeAPI: DeviceAPI {
    var session: Result<Void, APIFailure> = .success(())
    var signInAnswer: Result<String, APIFailure> = .success("ord_new")
    var sessions = 0
    var signedOut: [String] = []

    func signIn(password: String, name: String) async throws -> String { try signInAnswer.get() }
    func signOut(token: String) async throws { signedOut.append(token) }
    func openSession(token: String) async throws -> HTTPCookie {
        sessions += 1
        try session.get()
        return HTTPCookie(properties: [.name: "orchestra_session", .value: token, .domain: "orchestra.example", .path: "/"])!
    }
    var duringFile: () -> Void = {}
    var forgotten = 0
    func file(id: String, token: String) async throws -> URL { duringFile(); return URL(fileURLWithPath: "/tmp/\(id)") }
    func forgetFiles() { forgotten += 1 }
}

private final class FakeTokens: TokenStore {
    var token: String?
    var broken = false
    init(_ token: String?) { self.token = token }
    func read() throws -> String? { if broken { throw KeychainError(status: -1) }; return token }
    func save(_ token: String) throws { if broken { throw KeychainError(status: -1) }; self.token = token }
    func delete() { token = nil }
}

private final class FakeUnlocker: Unlocker {
    var answer = true
    var asked = 0
    func unlock() async -> Bool { asked += 1; return answer }
}

@MainActor private final class FakeWebData: WebData {
    var cookie: HTTPCookie?
    func set(_ cookie: HTTPCookie) async { self.cookie = cookie }
    var duringClear: () -> Void = {}
    func clear() async { duringClear(); cookie = nil }
}

@MainActor private final class FakePage: WebScreenPage {
    var loaded: [URL] = []
    func load(_ url: URL) { loaded.append(url) }
    var closed = 0
    func closeFile() { closed += 1 }
}

@MainActor final class AppModelTests: XCTestCase {
    private let home = URL(string: "https://orchestra.example")!
    private let login = URL(string: "https://orchestra.example/login?next=%2Ftasks%2F1")!
    private let task = URL(string: "https://orchestra.example/tasks/1")!
    private var api: FakeAPI!
    private var unlocker: FakeUnlocker!
    private var data: FakeWebData!
    private var page: FakePage!
    private var clock: TimeInterval = 1_000_000

    private func model(_ tokens: FakeTokens) -> AppModel {
        api = FakeAPI()
        unlocker = FakeUnlocker()
        data = FakeWebData()
        page = FakePage()
        return AppModel(site: Site(base: home), api: api, tokens: tokens, unlocker: unlocker, webData: data, now: { [unowned self] in self.clock })
    }

    /// Lets the model's own tasks finish.
    private func settle(_ model: AppModel) async {
        for _ in 0 ..< 500 where !model.idle { try? await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertTrue(model.idle)
    }

    /// Signed in, unlocked, and looking at Today.
    private func opened(_ tokens: FakeTokens = FakeTokens("ord_1")) async -> AppModel {
        let model = model(tokens)
        model.becameActive()
        await settle(model)
        model.web = page
        model.webShowed(home)
        XCTAssertEqual(model.screen, .web)
        return model
    }

    func testFirstOpenAsksToSignIn() async {
        let tokens = FakeTokens(nil)
        let model = model(tokens)
        model.becameActive()
        XCTAssertEqual(model.screen, .signIn(note: nil))
        XCTAssertFalse(model.locked)
        model.signIn(password: "p", name: "Phone")
        await settle(model)
        XCTAssertEqual(tokens.token, "ord_new")
        XCTAssertEqual(data.cookie?.value, "ord_new")
        XCTAssertTrue(model.showsWeb)
    }

    func testAWrongPasswordStaysOnTheForm() async {
        let model = model(FakeTokens(nil))
        model.becameActive()
        api.signInAnswer = .failure(.refused("That's not it."))
        model.signIn(password: "p", name: "Phone")
        await settle(model)
        XCTAssertEqual(model.signInError, "That's not it.")
        XCTAssertFalse(model.showsWeb)
        XCTAssertFalse(model.signingIn)
    }

    func testATokenThatCannotBeSavedIsGivenBack() async {
        let tokens = FakeTokens(nil)
        let model = model(tokens)
        model.becameActive()
        tokens.broken = true
        model.signIn(password: "p", name: "Phone")
        await settle(model)
        XCTAssertEqual(api.signedOut, ["ord_new"])
        XCTAssertNotNil(model.signInError)
        XCTAssertFalse(model.showsWeb)
    }

    func testStaysLockedUntilFaceIDSaysYes() async {
        let model = model(FakeTokens("ord_1"))
        unlocker.answer = false
        model.becameActive()
        XCTAssertTrue(model.locked)
        await settle(model)
        XCTAssertTrue(model.locked)
        // Face ID's own window made the app inactive for a moment. It must not ask again by itself.
        model.becameInactive()
        model.becameActive()
        await settle(model)
        XCTAssertEqual(unlocker.asked, 1)
        unlocker.answer = true
        model.unlock()
        await settle(model)
        XCTAssertFalse(model.locked)
    }

    func testLocksAfterFiveMinutesAway() async {
        let model = await opened()
        unlocker.answer = false
        model.wentToBackground()
        XCTAssertTrue(model.covered)
        clock += 299
        model.becameActive()
        XCTAssertFalse(model.covered)
        XCTAssertFalse(model.locked)
        model.wentToBackground()
        clock += 300
        model.becameActive()
        XCTAssertTrue(model.locked)
    }

    func testThePageIsNotSeenUntilTheLockIsGone() async {
        let model = await opened()
        var seen: [Bool] = []
        let watching = model.pageCovered.sink { seen.append(!$0) }
        defer { watching.cancel() }
        XCTAssertEqual(seen, [true])
        unlocker.answer = false
        model.becameInactive()
        model.wentToBackground()
        clock += 600
        model.becameActive()
        await settle(model)
        XCTAssertEqual(seen, [true, false])
        unlocker.answer = true
        model.unlock()
        await settle(model)
        XCTAssertEqual(seen, [true, false, true])
    }

    /// The script in the page, in a web view that is always on screen as far as the page can tell.
    func testThePageHearsThatItIsCovered() async throws {
        let config = WKWebViewConfiguration()
        let onScreen = "Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'visible' });"
        for source in [onScreen, WebScreenController.coveredScript] {
            config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let web = WKWebView(frame: .zero, configuration: config)
        web.loadHTMLString("<p>Hello</p>", baseURL: home)
        for _ in 0 ..< 500 {
            if try await web.evaluateJavaScript("!!document.querySelector('p')") as? Bool == true { break }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
        let said = try await web.evaluateJavaScript("""
        (() => {
          const said = [document.visibilityState];
          document.addEventListener('visibilitychange', () => said.push(document.visibilityState + document.hidden));
          for (const covered of [false, false, true]) window.orchestraCovered(covered);
          return said.join(' ');
        })()
        """) as? String
        XCTAssertEqual(said, "hidden visiblefalse hiddentrue")
    }

    func testRevokedWhileLockedClosesTheFileBeforeTheLockGoes() async {
        let model = await opened()
        unlocker.answer = false
        model.wentToBackground()
        clock += 600
        model.becameActive()
        await settle(model)
        let forgotten = api.forgotten
        api.session = .failure(.signedOut)
        data.duringClear = { [unowned self] in
            XCTAssertTrue(model.locked)
            XCTAssertEqual(self.page.closed, 1)
            XCTAssertEqual(model.screen, .starting) // no form yet that a quick sign-in could use
        }
        model.webMoved(to: login)
        await settle(model)
        XCTAssertFalse(model.locked)
        XCTAssertEqual(api.forgotten, forgotten + 1)
    }

    func testAFileThatArrivesAfterSigningOutIsNotShown() async throws {
        let tokens = FakeTokens("ord_1")
        let model = await opened(tokens)
        let file = try await model.file(id: "f1")
        XCTAssertEqual(file.lastPathComponent, "f1")
        api.duringFile = { tokens.token = nil }
        do {
            _ = try await model.file(id: "f1")
            XCTFail("Shown")
        } catch { XCTAssertEqual(error as? APIFailure, .signedOut) }
    }

    func testARevokedPhoneIsSignedOut() async {
        let tokens = FakeTokens("ord_1")
        let model = await opened(tokens)
        api.session = .failure(.signedOut)
        model.webMoved(to: login)
        await settle(model)
        XCTAssertNil(tokens.token)
        XCTAssertNil(data.cookie)
        XCTAssertFalse(model.showsWeb)
        XCTAssertEqual(model.screen, .signIn(note: "This iPhone is signed out."))
    }

    func testAnEndedSessionIsRenewedAndGoesOn() async {
        let model = await opened()
        model.webMoved(to: login)
        XCTAssertEqual(model.screen, .starting) // the web form is never seen
        await settle(model)
        XCTAssertEqual(page.loaded, [task])
        model.webShowed(task)
        XCTAssertEqual(model.screen, .web)
    }

    func testDoesNotRenewForever() async {
        let model = await opened()
        for _ in 0 ..< 5 {
            model.webMoved(to: login)
            await settle(model)
            if case .problem = model.screen { break }
        }
        guard case .problem = model.screen else { return XCTFail("Still trying") }
        XCTAssertLessThanOrEqual(api.sessions, 3)
    }

    func testOfflineKeepsTheTokenAndTriesAgain() async {
        let tokens = FakeTokens("ord_1")
        let model = model(tokens)
        api.session = .failure(.unreachable(offline: true))
        model.becameActive()
        await settle(model)
        guard case .problem(let problem) = model.screen else { return XCTFail("\(model.screen)") }
        XCTAssertEqual(problem.title, "You're offline")
        XCTAssertFalse(problem.canGoBack)
        XCTAssertEqual(tokens.token, "ord_1")
        api.session = .success(())
        model.retry()
        await settle(model)
        XCTAssertTrue(model.showsWeb)
    }

    func testAPageThatFailsLeavesTheOldOneThere() async {
        let model = await opened()
        model.webFailed(URLError(.notConnectedToInternet), url: task)
        guard case .problem(let problem) = model.screen else { return XCTFail("\(model.screen)") }
        XCTAssertTrue(problem.canGoBack)
        model.goBack()
        XCTAssertEqual(model.screen, .web)
        model.webFailed(URLError(.timedOut), url: task)
        model.retry()
        XCTAssertEqual(page.loaded, [task])
        // That address is done with once a page shows.
        model.webShowed(home)
        model.webDied()
        model.retry()
        await settle(model)
        XCTAssertEqual(page.loaded.last, home)
    }

    func testGoingBackNeverShowsTheWebForm() async {
        let model = await opened()
        model.webMoved(to: login)
        await settle(model)
        model.webFailed(URLError(.timedOut), url: task)
        guard case .problem(let problem) = model.screen else { return XCTFail("\(model.screen)") }
        XCTAssertFalse(problem.canGoBack)
    }

    func testAPageThatIOSEndedIsNotThereToGoBackTo() async {
        let model = await opened()
        model.webDied()
        XCTAssertEqual(model.screen, .starting)
        model.webFailed(URLError(.notConnectedToInternet), url: task)
        guard case .problem(let problem) = model.screen else { return XCTFail("\(model.screen)") }
        XCTAssertFalse(problem.canGoBack)

        let other = await opened()
        other.webFailed(URLError(.notConnectedToInternet), url: task)
        other.webDied()
        other.goBack()
        XCTAssertNotEqual(other.screen, .web)
    }

    func testAPageThatLeadsElsewhereDoesNotKeepHimWaiting() async {
        let model = await opened()
        model.webMoved(to: login)
        await settle(model)
        XCTAssertEqual(model.screen, .starting)
        model.webFailed(NSError(domain: "WebKitErrorDomain", code: 102), url: task)
        guard case .problem = model.screen else { return XCTFail("\(model.screen)") }
    }

    func testLeavingAPageEarlyIsNotAProblem() async {
        let model = await opened()
        model.webFailed(URLError(.cancelled), url: task)
        model.webFailed(NSError(domain: "WebKitErrorDomain", code: 102), url: task)
        XCTAssertEqual(model.screen, .web)
    }

    func testAKeychainThatCannotAnswerIsNotASignOut() async {
        let tokens = FakeTokens("ord_1")
        let model = model(tokens)
        tokens.broken = true
        model.becameActive()
        guard case .problem = model.screen else { return XCTFail("\(model.screen)") }
        tokens.broken = false
        model.retry()
        await settle(model)
        XCTAssertEqual(tokens.token, "ord_1")
        XCTAssertTrue(model.showsWeb)
    }
}
