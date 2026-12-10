import XCTest
@testable import Luma

final class TabGroupColorTests: XCTestCase {
    func testNextPicksAnUnusedColour() {
        XCTAssertEqual(TabGroupColor.next(after: []), .grey)
        XCTAssertEqual(TabGroupColor.next(after: [.grey, .blue]), .red)
        XCTAssertEqual(TabGroupColor.next(after: TabGroupColor.allCases), .grey)
    }

    func testGroupsDecodeAndEncode() throws {
        let group = TabGroup(title: "Work", color: .green, collapsed: true)
        let data = try JSONEncoder().encode(group)
        XCTAssertEqual(try JSONDecoder().decode(TabGroup.self, from: data), group)
    }

    func testTitlesAreTrimmedAndCapped() {
        XCTAssertEqual(TabManager.cleanGroupTitle("  Trip \n"), "Trip")
        XCTAssertEqual(TabManager.cleanGroupTitle(String(repeating: "a", count: 100)).count, 60)
    }
}

@MainActor
final class TabManagerGroupTests: XCTestCase {
    func testNewGroupKeepsItsTabsTogether() {
        let manager = TabManager()
        let first = manager.tabs[0]
        let second = manager.newTab(select: false)
        let third = manager.newTab(select: false)

        let group = manager.newGroup(with: first, title: " Reading ")
        XCTAssertEqual(group.title, "Reading")
        XCTAssertEqual(first.groupID, group.id)

        manager.add(third, to: group.id)
        XCTAssertEqual(manager.tabs.map(\.id), [first.id, third.id, second.id])
        XCTAssertEqual(manager.groups.count, 1)
    }

    func testEmptyGroupsGoAway() {
        let manager = TabManager()
        let first = manager.tabs[0]
        let second = manager.newTab(select: false)
        let one = manager.newGroup(with: first)
        let two = manager.newGroup(with: second)
        XCTAssertNotEqual(one.color, two.color)

        manager.removeFromGroup(second)
        XCTAssertNil(manager.group(two.id))
        XCTAssertNotNil(manager.group(one.id))

        manager.add(second, to: one.id)
        manager.ungroup(one.id)
        XCTAssertTrue(manager.groups.isEmpty)
        XCTAssertNil(first.groupID)
        XCTAssertEqual(manager.tabs.count, 2)
    }

    func testUpdateGroup() {
        let manager = TabManager()
        let group = manager.newGroup(with: manager.tabs[0])
        manager.updateGroup(group.id, title: "News", color: .orange, collapsed: true)
        let updated = manager.group(group.id)
        XCTAssertEqual(updated?.title, "News")
        XCTAssertEqual(updated?.color, .orange)
        XCTAssertEqual(updated?.collapsed, true)
    }
}

final class SubmittedLoginTests: XCTestCase {
    func testReadsAPlausibleLogin() {
        let login = SubmittedLogin(message: ["username": "  moon@example.com ", "password": "hunter2"])
        XCTAssertEqual(login, SubmittedLogin(account: "moon@example.com", password: "hunter2"))
        XCTAssertEqual(SubmittedLogin(message: ["password": "x"])?.account, "")
    }

    func testRejectsAnythingElse() {
        XCTAssertNil(SubmittedLogin(message: "password"))
        XCTAssertNil(SubmittedLogin(message: ["username": "a"]))
        XCTAssertNil(SubmittedLogin(message: ["username": "a", "password": ""]))
        XCTAssertNil(SubmittedLogin(message: ["password": String(repeating: "x", count: 513)]))
        XCTAssertNil(SubmittedLogin(message: ["username": String(repeating: "u", count: 257), "password": "x"]))
    }
}
