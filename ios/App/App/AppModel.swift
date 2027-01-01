import Combine
import SwiftUI
import WebKit

/// The web view, as far as the model needs to know it.
@MainActor protocol WebScreenPage: AnyObject {
    func load(_ url: URL)
    func closeFile()
}

/// The cookies and other data the web view keeps.
@MainActor protocol WebData {
    func set(_ cookie: HTTPCookie) async
    func clear() async
}

struct LiveWebData: WebData {
    func set(_ cookie: HTTPCookie) async {
        await WKWebsiteDataStore.default().httpCookieStore.setCookie(cookie)
    }

    func clear() async {
        await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
    }
}

/// Decides what is on screen: signing in, the web screens, a problem, and the lock over all of them.
@MainActor final class AppModel: ObservableObject {
    enum Screen: Equatable {
        case starting
        case signIn(note: String?)
        case web
        case problem(Problem)
    }

    struct Problem: Equatable {
        let title: String
        let detail: String
        /// The page he was on is still there, with whatever he was typing.
        var canGoBack = false
    }

    /// Away for this long, and the app locks.
    static let lockAfter: TimeInterval = 5 * 60

    @Published private(set) var screen = Screen.starting
    /// The web view exists, perhaps behind another screen.
    @Published private(set) var showsWeb = false
    @Published private(set) var locked = false
    /// Hides the content in the app switcher.
    @Published private(set) var covered = false
    @Published private(set) var signingIn = false
    @Published private(set) var signInError: String?
    @Published var webIsDark = false

    /// Something of the app is in front of the web page, or the app is not in front.
    var pageCovered: AnyPublisher<Bool, Never> {
        $locked.combineLatest($covered, $screen).map { $0 || $1 || $2 != .web }.removeDuplicates().eraseToAnyPublisher()
    }

    let site: Site
    weak var web: WebScreenPage?

    private let api: DeviceAPI
    private let tokens: TokenStore
    private let unlocker: Unlocker
    private let webData: WebData
    private let now: () -> TimeInterval

    private var started = false
    private var unlocking = false
    private var leftAt: TimeInterval?
    private var connecting = false
    /// Nothing is under way. The tests wait for this.
    var idle: Bool { !connecting && !unlocking && !signingIn }
    /// The page that failed to load, and where to go once there is a session again.
    private var retryURL: URL?
    private var target: URL?
    /// The web view holds a page he can go back to.
    private var pageShown = false
    /// How often in a row a fresh session still ended up on the sign-in page.
    private var turnedAway = 0

    init(site: Site, api: DeviceAPI, tokens: TokenStore, unlocker: Unlocker, webData: WebData, now: @escaping () -> TimeInterval = AppModel.secondsSinceStart) {
        self.site = site
        self.api = api
        self.tokens = tokens
        self.unlocker = unlocker
        self.webData = webData
        self.now = now
    }

    /// Goes on while the phone sleeps, and setting the phone's clock doesn't change it.
    nonisolated static func secondsSinceStart() -> TimeInterval {
        TimeInterval(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000_000
    }

    static func live() -> AppModel {
        let site = Site.current
        let tokens = KeychainTokenStore(site: site)
        var unlocker: Unlocker = DeviceUnlocker()
        #if DEBUG && targetEnvironment(simulator)
        // Only for the simulator tests. None of this is in an app for a phone.
        let environment = ProcessInfo.processInfo.environment
        if environment["TEST_UNLOCK"] != nil { unlocker = TestUnlocker() }
        if environment["TEST_SIGNED_OUT"] != nil { tokens.delete() }
        #endif
        return AppModel(site: site, api: LiveDeviceAPI(site: site), tokens: tokens, unlocker: unlocker, webData: LiveWebData())
    }

    // MARK: Coming and going

    func becameInactive() {
        covered = true
    }

    func wentToBackground() {
        covered = true
        if leftAt == nil { leftAt = now() }
    }

    func becameActive() {
        defer { covered = false } // after the lock is decided, or the page would think it is seen for a moment
        let away = leftAt.map { now() - $0 }
        leftAt = nil
        if !started {
            started = true
            start()
        } else if let away {
            if away >= Self.lockAfter, hasToken { locked = true }
            // Only after a real absence: Face ID's own window also makes the app inactive for a moment.
            if locked { unlock() }
        }
    }

    private var hasToken: Bool {
        // If the Keychain can't say, lock.
        do { return try tokens.read() != nil } catch { return true }
    }

    private func start() {
        api.forgetFiles() // left behind if the app was closed with a file open
        do {
            guard try tokens.read() != nil else {
                screen = .signIn(note: nil)
                return
            }
        } catch {
            started = false // so coming back to the app tries again too
            screen = .problem(Problem(title: "Can't read the sign-in", detail: "The iPhone didn't hand over the saved sign-in. Unlock it and try again."))
            return
        }
        locked = true
        // Today loads behind the lock, so it is there once Face ID is done.
        connect(to: site.base)
        unlock()
    }

    func unlock() {
        guard locked, !unlocking else { return }
        unlocking = true
        Task {
            if await unlocker.unlock() { locked = false }
            unlocking = false
        }
    }

    // MARK: Signing in

    func signIn(password: String, name: String) {
        guard !signingIn else { return }
        signingIn = true
        signInError = nil
        Task {
            defer { signingIn = false }
            do {
                let token = try await api.signIn(password: password, name: name)
                do {
                    try tokens.save(token)
                } catch {
                    try? await api.signOut(token: token) // don't leave a device behind that nobody has the token of
                    signInError = "The iPhone couldn't save the sign-in. Try again."
                    return
                }
                turnedAway = 0
                connect(to: site.base)
            } catch {
                signInError = Self.words(for: error).detail
            }
        }
    }

    /// Turns the token into a session for the web view, then opens the page.
    private func connect(to url: URL) {
        guard !connecting else { return }
        connecting = true
        retryURL = nil
        screen = .starting
        Task {
            defer { connecting = false }
            do {
                guard let token = try tokens.read() else { throw APIFailure.signedOut }
                await webData.set(try await api.openSession(token: token))
                if showsWeb { web?.load(url) } else { showsWeb = true } // a new web view opens the start page by itself
            } catch APIFailure.signedOut {
                await signedOut()
            } catch {
                target = url
                screen = .problem(Self.words(for: error))
            }
        }
    }

    private func signedOut() async {
        tokens.delete()
        web?.closeFile() // it would stay open on top of the form, without the lock
        api.forgetFiles()
        showsWeb = false
        pageShown = false
        webIsDark = false
        // First, or a quick new sign-in would lose its session to this.
        await webData.clear()
        screen = .signIn(note: "This iPhone is signed out.")
        locked = false
    }

    // MARK: What the web view reports

    /// The address changed, also when the page did that by itself.
    func webMoved(to url: URL) {
        // The web form would make a session that revoking this iPhone doesn't end, so it is never shown here.
        guard case .signIn(let next) = site.route(url) else { return }
        pageShown = false // going back would show that form
        guard !connecting else { return }
        turnedAway += 1
        if turnedAway > 2 {
            turnedAway = 0
            target = next
            screen = .problem(Problem(title: "Can't sign in", detail: "Orchestra keeps asking to sign in, even though this iPhone is. Try again in a moment."))
            return
        }
        connect(to: next)
    }

    /// A page started to appear.
    func webShowed(_ url: URL?) {
        guard !connecting, let url, site.route(url) == .page else { return }
        turnedAway = 0
        pageShown = true
        target = nil
        retryURL = nil
        if screen == .starting { screen = .web }
    }

    func webFailed(_ error: Error, url: URL?) {
        let error = error as NSError
        // A page that was left before it finished, or that turned into something else, like a link to Safari.
        if error.domain == NSURLErrorDomain, error.code == NSURLErrorCancelled { return }
        if error.domain == "WebKitErrorDomain", error.code == 102 {
            // Nothing else is on its way, so don't wait for it.
            if screen == .starting, !connecting {
                retryURL = nil
                screen = pageShown ? .web : .problem(Problem(title: "Can't open this here", detail: "The page led somewhere else. Try again to go to Today."))
            }
            return
        }
        guard !connecting else { return }
        retryURL = url
        let offline = (error as? URLError)?.isOffline ?? false
        var problem = Self.words(for: APIFailure.unreachable(offline: offline))
        problem.canGoBack = pageShown
        screen = .problem(problem)
    }

    /// iOS ended the web view's process to free memory. Capacitor loads the page again, but what was there is gone.
    func webDied() {
        pageShown = false
        switch screen {
        case .web: screen = .starting
        case .problem(var problem):
            problem.canGoBack = false
            screen = .problem(problem)
        default: break
        }
    }

    func retry() {
        if !started {
            started = true
            start()
        } else if let url = retryURL, let web {
            screen = .starting
            web.load(url)
        } else {
            connect(to: target ?? site.base)
        }
    }

    func goBack() {
        guard case .problem(let problem) = screen, problem.canGoBack else { return }
        screen = .web
    }

    func file(id: String) async throws -> URL {
        guard let token = try tokens.read() else { throw APIFailure.signedOut }
        let file = try await api.file(id: id, token: token)
        guard try tokens.read() == token else { // signed out during the download
            api.forgetFiles()
            throw APIFailure.signedOut
        }
        return file
    }

    static func words(for error: Error) -> Problem {
        switch error {
        case APIFailure.unreachable(offline: true):
            return Problem(title: "You're offline", detail: "Orchestra needs the internet. Check the connection and try again.")
        case APIFailure.unreachable:
            return Problem(title: "Can't reach Orchestra", detail: "It didn't answer. Check the connection, or try again in a moment.")
        case APIFailure.refused(let message):
            return Problem(title: "Something went wrong", detail: message)
        case APIFailure.signedOut:
            return Problem(title: "Signed out", detail: "This iPhone is signed out. Open Orchestra again to sign in.")
        default:
            return Problem(title: "Something went wrong", detail: "Try again in a moment.")
        }
    }
}
