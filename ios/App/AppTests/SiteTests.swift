import XCTest
@testable import App

final class SiteTests: XCTestCase {
    private let site = Site(base: URL(string: "https://orchestra.example")!)

    private func route(_ address: String) -> Site.Route { site.route(URL(string: address)!) }

    func testPagesFilesAndOtherSites() {
        XCTAssertEqual(route("https://orchestra.example/"), .page)
        XCTAssertEqual(route("https://orchestra.example/tasks/1?a=b#comment-2"), .page)
        XCTAssertEqual(route("https://orchestra.example/files/abc"), .file(id: "abc"))
        XCTAssertEqual(route("https://orchestra.example/files/abc?download"), .file(id: "abc"))
        XCTAssertEqual(route("mailto:someone@example.com"), .elsewhere)
    }

    func testLookalikesAreOtherSites() {
        for address in ["http://orchestra.example/", "https://orchestra.example.evil.test/", "https://orchestra.example@evil.test/",
                        "https://user@orchestra.example/", "https://orchestra.example:8443/"] {
            XCTAssertEqual(route(address), .elsewhere, address)
        }
    }

    func testSignInGoesOnOnlyToThisSite() {
        func next(_ query: String) -> Site.Route { route("https://orchestra.example/login\(query)") }
        XCTAssertEqual(next(""), .signIn(next: site.base))
        XCTAssertEqual(next("?next=%2Ftasks%2F1%3Fa%3Db"), .signIn(next: URL(string: "https://orchestra.example/tasks/1?a=b")!))
        for elsewhere in ["https%3A%2F%2Fevil.test", "%2F%2Fevil.test", "%2Flogin", "%2Ffiles%2Fabc", "javascript%3Aalert(1)"] {
            XCTAssertEqual(next("?next=\(elsewhere)"), .signIn(next: site.base), elsewhere)
        }
    }
}
