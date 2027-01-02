import XCTest
@testable import App

final class KeychainTests: XCTestCase {
    func testKeepsOneTokenPerServer() throws {
        let mine = KeychainTokenStore(site: Site(base: URL(string: "https://one.test")!))
        let other = KeychainTokenStore(site: Site(base: URL(string: "https://two.test")!))
        defer { mine.delete(); other.delete() }
        mine.delete()
        XCTAssertNil(try mine.read())
        try mine.save("first")
        try mine.save("second")
        XCTAssertEqual(try mine.read(), "second")
        XCTAssertNil(try other.read())
        mine.delete()
        XCTAssertNil(try mine.read())
    }
}
