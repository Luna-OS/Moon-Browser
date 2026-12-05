import Foundation

/// What a site may do: asked each time, allowed, or blocked.
enum SiteDecision: String, Codable, CaseIterable, Identifiable {
    case ask, allow, block

    var id: String { rawValue }

    var label: String {
        switch self {
        case .ask: return "Ask"
        case .allow: return "Allow"
        case .block: return "Block"
        }
    }
}

/// The permissions Luma remembers per site.
enum SitePermission: String, Codable, CaseIterable, Identifiable {
    case camera, microphone, location

    var id: String { rawValue }

    var label: String {
        switch self {
        case .camera: return "Camera"
        case .microphone: return "Microphone"
        case .location: return "Location"
        }
    }

    var systemImage: String {
        switch self {
        case .camera: return "camera"
        case .microphone: return "mic"
        case .location: return "location"
        }
    }

    /// WebKit always asks for the location itself; Luma can only block it.
    var choices: [SiteDecision] {
        self == .location ? [.ask, .block] : SiteDecision.allCases
    }
}

/// What Luma remembers about one site.
struct SiteSettings: Codable, Equatable {
    /// Page zoom; `nil` is 100 %.
    var zoom: Double?
    /// Keyed by `SitePermission.rawValue`; a missing entry is "ask".
    var permissions: [String: SiteDecision] = [:]

    var isEmpty: Bool { zoom == nil && permissions.isEmpty }
}

/// Per-site text size and permissions. Normal tabs keep them in
/// UserDefaults; what a private tab changes stays in memory only (it starts
/// from the normal settings, and is gone when Luma quits).
@MainActor
final class SitePreferences: ObservableObject {
    static let shared = SitePreferences()

    static let zoomSteps: [Double] = [0.5, 0.67, 0.75, 0.85, 1, 1.15, 1.25, 1.5, 1.75, 2, 2.5, 3]

    @Published private(set) var sites: [String: SiteSettings]
    @Published private(set) var privateSites: [String: SiteSettings] = [:]

    private let defaults: UserDefaults?
    private static let key = "sitePreferences"

    init(defaults: UserDefaults? = .standard) {
        self.defaults = defaults
        if let data = defaults?.data(forKey: SitePreferences.key),
           let decoded = try? JSONDecoder().decode([String: SiteSettings].self, from: data) {
            sites = decoded.filter { SitePreferences.site(for: $0.key) == $0.key && !$0.value.isEmpty }
        } else {
            sites = [:]
        }
    }

    /// The key a host is remembered under: lower case, without "www.".
    static func site(for host: String?) -> String? {
        guard var s = host?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !s.isEmpty else {
            return nil
        }
        if s.hasPrefix("www.") { s.removeFirst(4) }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789.-:[]")
        guard s.unicodeScalars.allSatisfy({ allowed.contains($0) }) else { return nil }
        return s
    }

    // MARK: - Reading

    func settings(for host: String?, isPrivate: Bool) -> SiteSettings {
        guard let site = SitePreferences.site(for: host) else { return SiteSettings() }
        if isPrivate, let own = privateSites[site] { return own }
        return sites[site] ?? SiteSettings()
    }

    func zoom(for host: String?, isPrivate: Bool) -> Double {
        settings(for: host, isPrivate: isPrivate).zoom ?? 1
    }

    func decision(_ permission: SitePermission, host: String?, isPrivate: Bool) -> SiteDecision {
        settings(for: host, isPrivate: isPrivate).permissions[permission.rawValue] ?? .ask
    }

    /// Sites whose location is blocked (for normal or for private tabs).
    func locationBlockedSites(isPrivate: Bool) -> [String] {
        var all = sites
        if isPrivate { all.merge(privateSites) { _, own in own } }
        return all.filter { $0.value.permissions[SitePermission.location.rawValue] == .block }.keys.sorted()
    }

    // MARK: - Changing

    func setZoom(_ zoom: Double, host: String?, isPrivate: Bool) {
        let clamped = min(max(zoom, SitePreferences.zoomSteps.first!), SitePreferences.zoomSteps.last!)
        change(host: host, isPrivate: isPrivate) { $0.zoom = abs(clamped - 1) < 0.001 ? nil : clamped }
    }

    func setDecision(_ decision: SiteDecision, for permission: SitePermission, host: String?, isPrivate: Bool) {
        let value = permission.choices.contains(decision) ? decision : .ask
        change(host: host, isPrivate: isPrivate) {
            $0.permissions[permission.rawValue] = value == .ask ? nil : value
        }
    }

    /// Forgets everything about a site (in normal and private tabs).
    func reset(site: String) {
        guard let key = SitePreferences.site(for: site) else { return }
        privateSites[key] = nil
        if sites.removeValue(forKey: key) != nil { save() }
    }

    func resetAll() {
        privateSites = [:]
        sites = [:]
        save()
    }

    /// What private tabs changed, dropped (when the last private tab closes).
    func clearPrivate() {
        if !privateSites.isEmpty { privateSites = [:] }
    }

    /// The next step of the zoom ladder up or down from `zoom`.
    static func nextZoom(from zoom: Double, larger: Bool) -> Double {
        if larger {
            return zoomSteps.first { $0 > zoom + 0.001 } ?? zoomSteps.last!
        }
        return zoomSteps.last { $0 < zoom - 0.001 } ?? zoomSteps.first!
    }

    private func change(host: String?, isPrivate: Bool, _ edit: (inout SiteSettings) -> Void) {
        guard let site = SitePreferences.site(for: host) else { return }
        if isPrivate {
            var value = privateSites[site] ?? sites[site] ?? SiteSettings()
            edit(&value)
            privateSites[site] = value
            return
        }
        var value = sites[site] ?? SiteSettings()
        edit(&value)
        if value.isEmpty { sites[site] = nil } else { sites[site] = value }
        save()
    }

    private func save() {
        guard let defaults else { return }
        if let data = try? JSONEncoder().encode(sites) {
            defaults.set(data, forKey: SitePreferences.key)
        }
    }
}
