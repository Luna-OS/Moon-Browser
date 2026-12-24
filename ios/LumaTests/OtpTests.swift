import XCTest
@testable import Luma

final class OtpTests: XCTestCase {
    private let hello = "JBSWY3DPEHPK3PXP"

    func testMatchesTheRfcValues() {
        let key = Data("12345678901234567890".utf8)
        XCTAssertEqual([0, 1, 9].map { Otp.hotp(secret: key, counter: $0, algorithm: .sha1, digits: 6) },
                       ["755224", "287082", "520489"])
        func account(_ secret: String, _ algorithm: OtpAccount.Algorithm) -> OtpAccount {
            OtpAccount(secret: Otp.base32Encode(Data(secret.utf8)), algorithm: algorithm, digits: 8)
        }
        let sha1 = account("12345678901234567890", .sha1)
        let sha256 = account("12345678901234567890123456789012", .sha256)
        let sha512 = account("1234567890123456789012345678901234567890123456789012345678901234", .sha512)
        XCTAssertEqual(Otp.totp(sha1, at: Date(timeIntervalSince1970: 59)), "94287082")
        XCTAssertEqual(Otp.totp(sha256, at: Date(timeIntervalSince1970: 59)), "46119246")
        XCTAssertEqual(Otp.totp(sha512, at: Date(timeIntervalSince1970: 59)), "90693936")
        XCTAssertEqual(Otp.totp(sha1, at: Date(timeIntervalSince1970: 1_111_111_109)), "07081804")
        XCTAssertEqual(Otp.totp(sha512, at: Date(timeIntervalSince1970: 20_000_000_000)), "47863826")
    }

    func testTimeLeftAndTheCodeToFill() {
        let account = OtpAccount(secret: hello)
        XCTAssertEqual(Otp.secondsLeft(account, at: Date(timeIntervalSince1970: 60)), 30)
        XCTAssertEqual(Otp.secondsLeft(account, at: Date(timeIntervalSince1970: 88.9)), 2)
        // Two seconds left: the next code, which still works when it arrives.
        XCTAssertEqual(Otp.codeToFill(account, at: Date(timeIntervalSince1970: 88)),
                       Otp.totp(account, at: Date(timeIntervalSince1970: 91)))
        XCTAssertEqual(Otp.codeToFill(account, at: Date(timeIntervalSince1970: 70)),
                       Otp.totp(account, at: Date(timeIntervalSince1970: 70)))
        XCTAssertEqual(Otp.spaced("123456"), "123 456")
        XCTAssertEqual(Otp.spaced("12345678"), "1234 5678")
    }

    func testBase32() {
        XCTAssertEqual(Otp.base32Decode("jbsw y3dp-ehpk 3pxp==").map { Otp.base32Encode($0) }, hello)
        XCTAssertNil(Otp.base32Decode("0189"))
        XCTAssertNil(Otp.base32Decode("ÄBC"))
        XCTAssertNil(Otp.base32Decode(""))
    }

    func testReadsOtpauthLinks() throws {
        let a = try XCTUnwrap(Otp.parseOtpauth("otpauth://totp/Example:alice@google.com?secret=\(hello)&issuer=Example"))
        XCTAssertEqual([a.kind.rawValue, a.issuer, a.account, a.secret, a.algorithm.rawValue], ["totp", "Example", "alice@google.com", hello, "SHA1"])
        XCTAssertEqual([a.digits, a.period], [6, 30])
        let h = try XCTUnwrap(Otp.parseOtpauth("otpauth://hotp/ACME%20Co:john?secret=\(hello)&algorithm=SHA256&digits=8&counter=7"))
        XCTAssertEqual([h.kind.rawValue, h.issuer, h.algorithm.rawValue], ["hotp", "ACME Co", "SHA256"])
        XCTAssertEqual(h.digits, 8)
        XCTAssertEqual(h.counter, 7)
        XCTAssertNil(Otp.parseOtpauth("otpauth://totp/x?secret=AAAA"))
        XCTAssertNil(Otp.parseOtpauth("otpauth://totp/x?secret=\(hello)&digits=5"))
        XCTAssertNil(Otp.parseOtpauth("otpauth://totp/x?secret=\(hello)&period=0"))
        XCTAssertNil(Otp.parseOtpauth("https://example.com/?secret=\(hello)"))
        XCTAssertNil(Otp.parseOtpauth("otpauth://steam/x?secret=\(hello)"))
        XCTAssertEqual(Otp.importText("otpauth://totp/My Site:luna?secret=\(hello)").accounts.first?.issuer, "My Site")
    }

    func testReadsGoogleAuthenticatorsExport() throws {
        // The same export as the computer's test (src/shared/otp.test.ts).
        let list = try XCTUnwrap(Otp.parseMigration("otpauth-migration://offline?data=CjYKCkhlbGxvId6tvu8SGUV4YW1wbGU6YWxpY2VAZXhhbXBsZS5jb20aB0V4YW1wbGUgASgBMAIKJQoUAAECAwQFBgcICQoLDA0ODxAREhMSA2JvYhoAIAIoAjABOAUQARgBIAA%3D"))
        XCTAssertEqual(list.count, 2)
        XCTAssertEqual([list[0].kind.rawValue, list[0].issuer, list[0].account, list[0].secret], ["totp", "Example", "alice@example.com", hello])
        XCTAssertEqual([list[1].kind.rawValue, list[1].account, list[1].algorithm.rawValue], ["hotp", "bob", "SHA256"])
        XCTAssertEqual(list[1].digits, 8)
        XCTAssertEqual(list[1].counter, 5)
        XCTAssertNil(Otp.parseMigration("otpauth-migration://offline?data=CgQKAg"))
        XCTAssertNil(Otp.parseMigration("otpauth-migration://offline?data=Cv///////////wE="))
    }

    func testImportsProtonAndAegisExports() {
        let proton = "{\"version\":1,\"entries\":[{\"id\":\"1\",\"content\":{\"uri\":\"otpauth://totp/Proton:me@proton.me?secret=\(hello)&issuer=Proton\",\"entry_type\":\"Totp\",\"name\":\"me@proton.me\"},\"note\":\"\"}]}"
        XCTAssertEqual(Otp.importText(proton).accounts.map(\.issuer), ["Proton"])
        let aegis = "{\"version\":1,\"db\":{\"entries\":[{\"type\":\"totp\",\"name\":\"me\",\"issuer\":\"Aegis\",\"info\":{\"secret\":\"\(hello)\",\"algo\":\"SHA512\",\"digits\":8,\"period\":60}}]}}"
        let a = Otp.importText(aegis).accounts.first
        XCTAssertEqual(a?.algorithm, .sha512)
        XCTAssertEqual([a?.digits, a?.period], [8, 60])
        XCTAssertEqual(Otp.importText("{\"version\":1,\"db\":\"c2VjcmV0\"}").error, Otp.encryptedExport)
        XCTAssertEqual(Otp.importText("{\"salt\":\"a\",\"content\":\"b\"}").error, Otp.encryptedExport)
        XCTAssertNotNil(Otp.importText("hello").error)
        XCTAssertNotNil(Otp.importText("  ").error)
        XCTAssertEqual(Otp.importText("{not json").error, "This file isn't readable JSON.")
    }

    func testMatchesOnlyTheSiteOrTheExactName() {
        XCTAssertEqual(Otp.pageKeys("login.github.com")?.site, "github.com")
        XCTAssertEqual(Otp.pageKeys("login.github.com")?.name, "github")
        XCTAssertEqual(Otp.pageKeys("www.bbc.co.uk")?.site, "bbc.co.uk")
        let github = OtpAccount(issuer: "GitHub", secret: hello)
        XCTAssertTrue(Otp.matches(github, host: "github.com"))
        XCTAssertTrue(Otp.matches(OtpAccount(issuer: "GitHub, Inc.", secret: hello), host: "github.com"))
        XCTAssertFalse(Otp.matches(github, host: "githubb.com"))
        XCTAssertFalse(Otp.matches(OtpAccount(issuer: "Microsoft", secret: hello), host: "micro.com"))
        XCTAssertFalse(Otp.matches(OtpAccount(secret: hello), host: "github.com"))
        let set = OtpAccount(issuer: "github", secret: hello, site: "github.com")
        XCTAssertTrue(Otp.matches(set, host: "github.com"))
        XCTAssertFalse(Otp.matches(set, host: "github.evil.com"))
        XCTAssertFalse(Otp.matches(set, host: "github.org"))
        // The index says the same as the match, without the accounts.
        for account in [github, set] {
            for host in ["github.com", "login.github.com", "github.org", "evil.com"] {
                let known = Set(Otp.indexKeys(account))
                XCTAssertEqual(Otp.pageIndexKeys(host).contains(where: known.contains), Otp.matches(account, host: host), host)
            }
        }
    }

    func testAccountsAreAddedOnce() {
        let a = OtpAccount(issuer: "A", secret: hello)
        let b = OtpAccount(issuer: "B", secret: "GEZDGNBVGY3TQOJQ")
        XCTAssertEqual(Otp.fresh([a, b, b], in: [a]).map(\.issuer), ["B"])
    }
}

final class OtpBackupTests: XCTestCase {
    private func hex(_ data: Data?) -> String { (data ?? Data()).map { String(format: "%02x", $0) }.joined() }

    func testScryptMatchesTheRfcValues() {
        XCTAssertEqual(hex(Scrypt.derive(password: Data(), salt: Data(), n: 16, r: 1, p: 1, length: 64)),
                       "77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906")
        XCTAssertEqual(hex(Scrypt.derive(password: Data("password".utf8), salt: Data("NaCl".utf8), n: 1024, r: 8, p: 16, length: 64)),
                       "fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640")
    }

    /// Sealed by Node's crypto the way the computer does it.
    private let fromComputer = #"{"format":"luma-two-factor-backup","version":1,"salt":"BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=","kdf":{"N":16384,"r":8,"p":1},"check":"a4eRu7gNYTkNYPh4xxdC3aITY7gsCqVHZGswrNzVwRgAhN6NrhhGz0lOWLVpmtL/yQ==","data":"U+Kq0a6keoaKhHnJ6zMAYwB/yiXRf04rpi+Zqbl5h6dsZK+sH8L9PN5JF2KVv0l/jo+rSH7zaxzs6A21zgh1bXHT20u5I4C5XlVTyO/EvD9m26LUj2NsZgWq2itc9weTkdn7d2ZEWIgCaZJWpv25AngTWfL/ZMtcuYmTlDmBjI5y7Dx27tuAx7gSzD37MBrHnvUd41Xo4sLdX8KPDYRd1jDI+2PP2T0BBw9x20dCXRidxlUDdUrGk5Z6NApFNjUQ2s1wi0Z891ZolS4piJJRy7wqoqXYPRXehVAHZtIORTpiLud5dfOWbhxsiW4+SvBeykVu/A=="}"#

    func testOpensABackupFromTheComputer() throws {
        let opened = try OtpBackup.read(fromComputer, passphrase: "mond über dem see")
        let a = try XCTUnwrap(opened.accounts.first)
        XCTAssertEqual(opened.accounts.count, 1)
        XCTAssertEqual([a.kind.rawValue, a.issuer, a.account, a.secret, a.algorithm.rawValue, a.site],
                       ["totp", "Mondbank", "luna", "JBSWY3DPEHPK3PXP", "SHA256", "bank.example"])
        XCTAssertEqual([a.digits, a.period], [8, 60])
        XCTAssertEqual(opened.passkeys, 1)
        XCTAssertThrowsError(try OtpBackup.read(fromComputer, passphrase: "falsch")) {
            XCTAssertEqual($0 as? OtpBackup.Failure, OtpBackup.Failure(message: "Wrong passphrase for this backup."))
        }
        for text in ["", "{}", "[1]", fromComputer.replacingOccurrences(of: "16384", with: "1073741824")] {
            XCTAssertThrowsError(try OtpBackup.read(text, passphrase: "x")) {
                XCTAssertEqual($0 as? OtpBackup.Failure, OtpBackup.Failure(message: "This isn't a Luma backup."))
            }
        }
    }

    func testWritesWhatItCanOpenAgain() throws {
        let account = OtpAccount(kind: .hotp, issuer: "GitHub", account: "luna", secret: "JBSWY3DPEHPK3PXP", counter: 7, site: "github.com")
        let text = try OtpBackup.write([account], passphrase: "moon over the lake", cost: 1 << 14)
        XCTAssertFalse(text.contains("JBSWY3DP") || text.contains("GitHub"))
        var back = try XCTUnwrap(OtpBackup.read(text, passphrase: "moon over the lake").accounts.first)
        back.id = account.id
        XCTAssertEqual(back, account)
        XCTAssertTrue(OtpBackup.looksLikeOne(text) && OtpBackup.looksLikeOne(fromComputer))
        XCTAssertFalse(OtpBackup.looksLikeOne("otpauth://totp/x?secret=a"))
        XCTAssertThrowsError(try OtpBackup.write([account], passphrase: "short", cost: 1 << 14))
    }
}
