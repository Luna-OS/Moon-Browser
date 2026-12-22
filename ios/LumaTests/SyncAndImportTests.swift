import XCTest
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif
@testable import Luma

/// The same results as the computer's Node code (vectors made with node:crypto).
final class SyncCryptoTests: XCTestCase {
    func testOpensWhatTheComputerSealed() {
        let sealed = "CQkJCQkJCQkJCQkJPCcIIQYqbMNnNm3Ci0b7zVyn7PHSnK5DmkCmV4mEgaI"
        let key = SymmetricKey(data: Data(repeating: 7, count: 32))
        XCTAssertEqual(SyncCrypto.open(sealed, key: key, device: "phone-12345678", direction: .toPhone), Data("{\"hello\":\"moon\"}".utf8))
        // Another direction, device or key: refused.
        XCTAssertNil(SyncCrypto.open(sealed, key: key, device: "phone-12345678", direction: .toComputer))
        XCTAssertNil(SyncCrypto.open(sealed, key: key, device: "phone-99999999", direction: .toPhone))
        XCTAssertNil(SyncCrypto.open(sealed, key: SymmetricKey(data: Data(repeating: 8, count: 32)), device: "phone-12345678", direction: .toPhone))
        XCTAssertNil(SyncCrypto.open("short", key: key, device: "phone-12345678", direction: .toPhone))
    }

    func testSealsSoThatOnlyThePairOpens() throws {
        let key = SymmetricKey(size: .bits256)
        let sealed = try SyncCrypto.seal(Data("secret bookmarks".utf8), key: key, device: "phone-12345678", direction: .toComputer)
        XCTAssertEqual(SyncCrypto.open(sealed, key: key, device: "phone-12345678", direction: .toComputer), Data("secret bookmarks".utf8))
        var bytes = try XCTUnwrap(SyncCrypto.data(base64url: sealed))
        bytes[bytes.count - 1] ^= 1
        XCTAssertNil(SyncCrypto.open(SyncCrypto.base64url(bytes), key: key, device: "phone-12345678", direction: .toComputer))
        XCTAssertNotEqual(sealed, try SyncCrypto.seal(Data("secret bookmarks".utf8), key: key, device: "phone-12345678", direction: .toComputer))
    }

    func testMakesTheComputersKey() throws {
        // Private keys 1…32 and 33…64; the key and the proof as Node works them out.
        let own = try P256.KeyAgreement.PrivateKey(rawRepresentation: Data(1...32))
        let other = try P256.KeyAgreement.PrivateKey(rawRepresentation: Data(33...64))
        let secret = Data(repeating: 5, count: 32)
        let key = try SyncCrypto.pairKey(own: own, other: other.publicKey.x963Representation, secret: secret)
        XCTAssertEqual(key.withUnsafeBytes { SyncCrypto.base64url(Data($0)) }, "6Jvi4OFlNd1lvcX3zEVBOOKonVmFVcsTa3CorActfdg")
        XCTAssertEqual(key, try SyncCrypto.pairKey(own: other, other: own.publicKey.x963Representation, secret: secret))
        XCTAssertEqual(SyncCrypto.base64url(SyncCrypto.proof("luma-pair|phone-1234|PUB", secret: secret)), "XOejp5hB3al02cO21MPgjnyUqIcnGn5xB1v-ifW5i3I")
        XCTAssertTrue(SyncCrypto.isValid(SyncCrypto.proof("a", secret: secret), for: "a", secret: secret))
        XCTAssertFalse(SyncCrypto.isValid(SyncCrypto.proof("a", secret: secret), for: "b", secret: secret))
        XCTAssertThrowsError(try SyncCrypto.pairKey(own: own, other: Data(repeating: 4, count: 65), secret: secret))
    }
}

final class SyncMessageTests: XCTestCase {
    func testReadsThePairingCode() {
        let text = "luma-sync:{\"v\":1,\"hosts\":[\"192.168.1.5\"],\"port\":47913,\"secret\":\"c2VjcmV0\",\"key\":\"a2V5\",\"name\":\"Desk\"}"
        XCTAssertEqual(SyncPairingCode.parse(text)?.hosts, ["192.168.1.5"])
        XCTAssertEqual(SyncPairingCode.parse(text)?.name, "Desk")
        XCTAssertNil(SyncPairingCode.parse(text.replacingOccurrences(of: "\"v\":1", with: "\"v\":2")))
        XCTAssertNil(SyncPairingCode.parse(String(text.dropFirst(10))))
        XCTAssertNil(SyncPairingCode.parse("https://moon.example"))
    }

    func testTakesOnlyAFreshAnswerFromTheComputer() throws {
        let now = Date(milliseconds: 1_800_000_000_000)
        let message = SyncMessage(from: .init(id: "computer-1", name: "Desk"), time: now.milliseconds,
                                  bookmarks: [.init(url: "https://moon.example/", title: "Moon", addedAt: 1), .init(url: "javascript:alert(1)", title: "", addedAt: 1)],
                                  reading: [], removed: .init(bookmarks: [], reading: []),
                                  tabs: [SyncTab(url: "file:///etc/passwd", title: "")])
        let data = try JSONEncoder().encode(message)
        let reply = SyncMessage.reply(data, from: "computer-1", now: now)
        XCTAssertEqual(reply?.bookmarks.map(\.url), ["https://moon.example/"])
        XCTAssertEqual(reply?.tabs, [])
        XCTAssertNil(SyncMessage.reply(data, from: "computer-2", now: now))
        XCTAssertNil(SyncMessage.reply(data, from: "computer-1", now: now.addingTimeInterval(121)))
        XCTAssertNil(SyncMessage.reply(Data("{}".utf8), from: "computer-1", now: now))
    }

    func testOnlyPrivateAddresses() {
        for host in ["10.0.0.1", "172.16.0.1", "172.31.9.9", "192.168.178.20", "169.254.1.1"] {
            XCTAssertTrue(SyncMessage.isPrivateAddress(host), host)
        }
        for host in ["8.8.8.8", "172.32.0.1", "192.169.1.1", "moon.example", "10.0.0", "10.0.0.256", "10.0.0.1.evil.com", ""] {
            XCTAssertFalse(SyncMessage.isPrivateAddress(host), host)
        }
    }
}

final class ChromeImportTests: XCTestCase {
    func testReadsChromesPasswordCsv() {
        let csv = "\u{FEFF}name,url,username,password,note\r\n"
            + "moon.example,https://moon.example/login,luna,\"pa,ss\"\"word\",\r\n"
            + "app,android://abc@com.app/,x,y,\r\n"
            + "evil,javascript:alert(1),x,y,\r\n"
            + "empty,https://e.example/,x,,\r\n"
            + "multi,https://m.example/,\"two\nlines\",z,\n"
        XCTAssertEqual(ChromeImport.passwords(csv), [
            ChromeImport.Login(url: "https://moon.example/login", username: "luna", password: "pa,ss\"word"),
            ChromeImport.Login(url: "https://m.example/", username: "two\nlines", password: "z")
        ])
    }

    func testNoHeaderNoPasswords() {
        XCTAssertEqual(ChromeImport.passwords("a,b,c\n1,2,3"), [])
        XCTAssertEqual(ChromeImport.passwords(""), [])
    }

    func testReadsABookmarkFile() {
        let html = """
        <!DOCTYPE NETSCAPE-Bookmark-file-1>
        <DL><p>
        <DT><H3>Folder</H3>
        <DL><p>
        <DT><A HREF="https://moon.example/" ADD_DATE="1">Moon &amp; stars</A>
        <DT><A HREF="javascript:alert(1)">Evil</A>
        <DT><A HREF="https://moon.example/">Twice</A>
        <DT><A HREF="http://old.example/a?b=1&amp;c=2"></A>
        </DL><p>
        </DL><p>
        """
        XCTAssertEqual(ChromeImport.bookmarks(html), [
            ChromeImport.Link(title: "Moon & stars", url: "https://moon.example/"),
            ChromeImport.Link(title: "http://old.example/a?b=1&c=2", url: "http://old.example/a?b=1&c=2")
        ])
    }
}
