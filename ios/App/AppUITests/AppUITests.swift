import XCTest

/// The whole app against a real Orchestra server, through ios/scripts/test-proxy.mjs. See ios/README.md to run it on a Mac.
@MainActor final class AppUITests: XCTestCase {
    private let server = URL(string: "http://localhost:3200")!
    private let password = "e2e-password"
    private let app = XCUIApplication()

    override func setUpWithError() throws {
        continueAfterFailure = false
        try call("POST", "/__test/up")
        app.launchEnvironment["TEST_UNLOCK"] = "1"
    }

    override func tearDownWithError() throws {
        try call("POST", "/__test/up")
    }

    // MARK: Tests

    func testSignInThenUnlockNextTime() throws {
        openSignedOut()
        keep("1 Sign in")
        signIn(with: "not the password")
        need(app.staticTexts["sign-in-error"], within: 20)
        signIn(with: password)
        waitForToday()
        keep("2 Today")

        app.terminate()
        app.launchEnvironment["TEST_SIGNED_OUT"] = nil
        app.launch()
        let unlock = app.buttons["Unlock"]
        need(unlock, within: 20)
        XCTAssertFalse(today.isHittable)
        keep("3 Locked")
        unlock.tap()
        waitForToday()

        // The page knows it is in front again, so the feed refreshes by itself, and typing reaches it.
        app.webViews.links["Feed"].firstMatch.tap()
        let box = app.webViews.textViews.firstMatch
        need(box, within: 20)
        let news = "News \(UUID().uuidString.prefix(8))"
        try call("POST", "/api/v1/messages", token: try deviceToken(), json: ["body_md": news])
        need(app.webViews.staticTexts[news].firstMatch, within: 20)
        box.tap()
        box.typeText("typed")
        XCTAssertEqual(box.value as? String, "typed")
    }

    func testNoConnection() throws {
        openSignedIn()
        try call("POST", "/__test/down")
        app.terminate()
        app.launchEnvironment["TEST_SIGNED_OUT"] = nil
        app.launch()
        unlock()
        let again = app.buttons["Try again"]
        need(again, within: 30)
        keep("4 No connection")
        try call("POST", "/__test/up")
        again.tap()
        waitForToday()
    }

    func testSigningOutInSettingsEndsInTheAppsOwnForm() throws {
        openSignedIn()
        app.webViews.links["Settings"].firstMatch.tap()
        let signOut = app.webViews.buttons["Sign out"]
        need(signOut, within: 20)
        for _ in 0 ..< 12 where !signOut.isHittable { app.swipeUp() }
        signOut.tap()
        need(app.staticTexts["This iPhone is signed out."], within: 20)
        XCTAssertTrue(app.secureTextFields["Password"].exists)
    }

    func testAFileOpensInTheAppAndALinkInSafari() throws {
        let token = try deviceToken()
        let title = "iPhone file \(UUID().uuidString.prefix(8))"
        let made = try call("POST", "/api/v1/tasks", token: token, json: ["title": title, "due_date": day(), "notes_md": "[Elsewhere](https://example.com/)"])
        let id = try XCTUnwrap((made["task"] as? [String: Any])?["id"] as? String)
        try attach("hello.md", "# Hello from a file", to: id, token: token)

        openSignedIn()
        let task = app.webViews.links.containing(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
        need(task, within: 20)
        task.tap()
        let file = app.webViews.links.containing(NSPredicate(format: "label CONTAINS 'hello.md'")).firstMatch
        need(file, within: 20)
        for _ in 0 ..< 12 where !file.isHittable { app.swipeUp() }
        file.tap()
        let done = app.buttons["QLOverlayDoneButtonAccessibilityIdentifier"]
        need(done, within: 20)
        keep("5 A file")
        done.tap()

        let link = app.webViews.links["Elsewhere"].firstMatch
        need(link, within: 20)
        for _ in 0 ..< 12 where !link.isHittable { app.swipeDown() }
        link.tap()
        XCTAssertTrue(XCUIApplication(bundleIdentifier: "com.apple.mobilesafari").wait(for: .runningForeground, timeout: 20))
    }

    // MARK: Steps

    private var today: XCUIElement { app.webViews.staticTexts["Today"].firstMatch }

    private func openSignedOut() {
        app.launchEnvironment["TEST_SIGNED_OUT"] = "1"
        app.launch()
        need(app.secureTextFields["Password"], within: 20)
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
        need(button, within: 20)
        button.tap()
    }

    private func waitForToday() {
        need(today, within: 60)
        expectation(for: NSPredicate(format: "isHittable == true"), evaluatedWith: today)
        waitForExpectations(timeout: 20)
    }

    /// Waits for something to appear. If it doesn't, the log says what was there instead.
    private func need(_ element: XCUIElement, within seconds: TimeInterval, line: UInt = #line) {
        guard !element.waitForExistence(timeout: seconds) else { return }
        keep("Failed on line \(line)")
        app.debugDescription.split(separator: "\n").forEach { print("SCREEN", $0) }
        XCTFail("Never appeared: \(element)", line: line)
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

    private func deviceToken() throws -> String {
        let answer = try call("POST", "/api/device", json: ["password": password, "name": "Test helper"])
        return try XCTUnwrap(answer["token"] as? String)
    }

    private func attach(_ name: String, _ text: String, to task: String, token: String) throws {
        let line = "----orchestra-test"
        let body = "--\(line)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: text/markdown\r\n\r\n\(text)\r\n--\(line)--\r\n"
        try call("POST", "/api/v1/tasks/\(task)/files", token: token, body: Data(body.utf8), type: "multipart/form-data; boundary=\(line)")
    }

    @discardableResult
    private func call(_ method: String, _ path: String, token: String? = nil, json: [String: String]? = nil,
                      body: Data? = nil, type: String = "application/json") throws -> [String: Any] {
        var request = URLRequest(url: URL(string: path, relativeTo: server)!)
        request.httpMethod = method
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let data = try body ?? json.map({ try JSONSerialization.data(withJSONObject: $0) }) {
            request.httpBody = data
            request.setValue(type, forHTTPHeaderField: "Content-Type")
        }
        // Waits for the answer here: a failed check in an async test hangs the whole run.
        var (data, status) = (Data(), 0)
        let answered = expectation(description: "\(method) \(path)")
        URLSession.shared.dataTask(with: request) { body, response, _ in
            (data, status) = (body ?? Data(), (response as? HTTPURLResponse)?.statusCode ?? 0)
            answered.fulfill()
        }.resume()
        wait(for: [answered], timeout: 30)
        XCTAssertTrue((200 ..< 300).contains(status), "\(method) \(path) said \(status): \(String(decoding: data, as: UTF8.self))")
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}
