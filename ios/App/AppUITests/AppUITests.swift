import XCTest

/// The whole app against a real Orchestra server, through ios/scripts/test-proxy.mjs. See ios/README.md to run it on a Mac.
@MainActor final class AppUITests: XCTestCase {
    private let server = URL(string: "http://localhost:3200")!
    private let password = "e2e-password"
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
        try await call("POST", "/__test/up")
        app.launchEnvironment["TEST_UNLOCK"] = "1"
    }

    override func tearDown() async throws {
        try await call("POST", "/__test/up")
    }

    // MARK: Tests

    func testSignInThenUnlockNextTime() {
        openSignedOut()
        keep("1 Sign in")
        signIn(with: "not the password")
        XCTAssertTrue(app.staticTexts["sign-in-error"].waitForExistence(timeout: 20))
        signIn(with: password)
        waitForToday()
        keep("2 Today")

        app.terminate()
        app.launchEnvironment["TEST_SIGNED_OUT"] = nil
        app.launch()
        let unlock = app.buttons["Unlock"]
        XCTAssertTrue(unlock.waitForExistence(timeout: 20))
        XCTAssertFalse(today.isHittable)
        keep("3 Locked")
        unlock.tap()
        waitForToday()
    }

    func testNoConnection() async throws {
        openSignedIn()
        try await call("POST", "/__test/down")
        app.terminate()
        app.launchEnvironment["TEST_SIGNED_OUT"] = nil
        app.launch()
        unlock()
        let again = app.buttons["Try again"]
        XCTAssertTrue(again.waitForExistence(timeout: 30))
        keep("4 No connection")
        try await call("POST", "/__test/up")
        again.tap()
        waitForToday()
    }

    func testSigningOutInSettingsEndsInTheAppsOwnForm() async throws {
        openSignedIn()
        app.webViews.links["Settings"].firstMatch.tap()
        let signOut = app.webViews.buttons["Sign out"]
        XCTAssertTrue(signOut.waitForExistence(timeout: 20))
        for _ in 0 ..< 12 where !signOut.isHittable { app.swipeUp() }
        signOut.tap()
        XCTAssertTrue(app.staticTexts["This iPhone is signed out."].waitForExistence(timeout: 20))
        XCTAssertTrue(app.secureTextFields["Password"].exists)
    }

    func testAFileOpensInTheAppAndALinkInSafari() async throws {
        let token = try await deviceToken()
        let title = "iPhone file \(UUID().uuidString.prefix(8))"
        let made = try await call("POST", "/api/v1/tasks", token: token, json: ["title": title, "due_date": day(), "notes_md": "[Elsewhere](https://example.com/)"])
        let id = try XCTUnwrap((made["task"] as? [String: Any])?["id"] as? String)
        try await attach("hello.md", "# Hello from a file", to: id, token: token)

        openSignedIn()
        let task = app.webViews.links.containing(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
        XCTAssertTrue(task.waitForExistence(timeout: 20))
        task.tap()
        let file = app.webViews.links.containing(NSPredicate(format: "label CONTAINS 'hello.md'")).firstMatch
        XCTAssertTrue(file.waitForExistence(timeout: 20))
        for _ in 0 ..< 12 where !file.isHittable { app.swipeUp() }
        file.tap()
        let done = app.buttons["Done"].firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 20))
        keep("5 A file")
        done.tap()

        let link = app.webViews.links["Elsewhere"].firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 20))
        for _ in 0 ..< 12 where !link.isHittable { app.swipeDown() }
        link.tap()
        XCTAssertTrue(XCUIApplication(bundleIdentifier: "com.apple.mobilesafari").wait(for: .runningForeground, timeout: 20))
    }

    // MARK: Steps

    private var today: XCUIElement { app.webViews.staticTexts["Today"].firstMatch }

    private func openSignedOut() {
        app.launchEnvironment["TEST_SIGNED_OUT"] = "1"
        app.launch()
        XCTAssertTrue(app.secureTextFields["Password"].waitForExistence(timeout: 20))
    }

    private func openSignedIn() {
        openSignedOut()
        signIn(with: password)
        waitForToday()
    }

    private func signIn(with password: String) {
        let field = app.secureTextFields["Password"]
        field.tap()
        // Typing in a password field that was left before replaces what was in it.
        field.typeText(password)
        app.buttons["Sign in"].tap()
    }

    private func unlock() {
        let button = app.buttons["Unlock"]
        XCTAssertTrue(button.waitForExistence(timeout: 20))
        button.tap()
    }

    private func waitForToday() {
        XCTAssertTrue(today.waitForExistence(timeout: 60))
        expectation(for: NSPredicate(format: "isHittable == true"), evaluatedWith: today)
        waitForExpectations(timeout: 20)
    }

    /// Saves a picture of the screen in the test results.
    private func keep(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    // MARK: Talking to the server

    private func day() -> String {
        let format = DateFormatter()
        format.calendar = Calendar(identifier: .gregorian)
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        // Due the day before, so it is on Today whatever time zone the server thinks in.
        return format.string(from: Date().addingTimeInterval(-86400))
    }

    private func deviceToken() async throws -> String {
        let answer = try await call("POST", "/api/device", json: ["password": password, "name": "Test helper"])
        return try XCTUnwrap(answer["token"] as? String)
    }

    private func attach(_ name: String, _ text: String, to task: String, token: String) async throws {
        let line = "----orchestra-test"
        let body = "--\(line)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: text/markdown\r\n\r\n\(text)\r\n--\(line)--\r\n"
        try await call("POST", "/api/v1/tasks/\(task)/files", token: token, body: Data(body.utf8), type: "multipart/form-data; boundary=\(line)")
    }

    @discardableResult
    private func call(_ method: String, _ path: String, token: String? = nil, json: [String: String]? = nil,
                      body: Data? = nil, type: String = "application/json") async throws -> [String: Any] {
        var request = URLRequest(url: URL(string: path, relativeTo: server)!)
        request.httpMethod = method
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let data = try body ?? json.map({ try JSONSerialization.data(withJSONObject: $0) }) {
            request.httpBody = data
            request.setValue(type, forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200 ..< 300).contains(status), "\(method) \(path) said \(status): \(String(decoding: data, as: UTF8.self))")
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}
