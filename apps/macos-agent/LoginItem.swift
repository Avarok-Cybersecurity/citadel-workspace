import Foundation
import ServiceManagement

enum LoginItem {
    private static let registeredKey = "registeredLoginItem"

    /// Once, not on every launch: someone who turns it off in System Settings has decided.
    static func registerOnFirstLaunch(log: LogFile) {
        guard !UserDefaults.standard.bool(forKey: registeredKey) else { return }
        do {
            try SMAppService.mainApp.register()
            UserDefaults.standard.set(true, forKey: registeredKey)
            log.write("registered to start at login")
        } catch {
            log.write("could not register to start at login: \(error)")
        }
    }

    static var isEnabled: Bool { SMAppService.mainApp.status == .enabled }

    static func toggle(log: LogFile) {
        do {
            if isEnabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
        } catch {
            log.write("start at login could not be changed: \(error)")
        }
    }
}
