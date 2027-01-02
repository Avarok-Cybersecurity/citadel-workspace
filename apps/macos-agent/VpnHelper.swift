import ServiceManagement

/// The VPN's privileged helper, a launch daemon inside this app (docs/plans/vpn/06-client-os.md
/// §6.2, decision 5): Contents/Library/LaunchDaemons/net.avarok.citadel-agent.vpn-helper.plist,
/// running Contents/MacOS/citadel-vpn-helper. Registering it asks the person once, in System
/// Settings > General > Login Items; until they allow it the status is `.requiresApproval`, and the
/// agent's greeting says the helper is missing (VpnSupport::NeedsHelper).
enum VpnHelper {
    static let plistName = "net.avarok.citadel-agent.vpn-helper.plist"

    private static var service: SMAppService { SMAppService.daemon(plistName: plistName) }

    /// Whether this build of the app carries it: without it there is no VPN to switch.
    static var isBundled: Bool {
        FileManager.default.fileExists(atPath: Bundle.main.bundleURL.appendingPathComponent("Contents/Library/LaunchDaemons/\(plistName)").path)
    }

    static var status: SMAppService.Status { service.status }

    /// Registers the daemon, or, when it is registered but not yet allowed, opens the place in
    /// System Settings where the person allows it.
    static func enable() throws {
        switch service.status {
        case .enabled:
            return
        case .requiresApproval:
            SMAppService.openSystemSettingsLoginItems()
        default:
            try service.register()
        }
    }

    /// "Update VPN support": the daemon is replaced with the app, so registering again after an
    /// update picks up the new binary.
    static func reregister() throws {
        try? service.unregister()
        try service.register()
    }
}
