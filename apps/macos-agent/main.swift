import AppKit
import ServiceManagement

/// Citadel Agent.app: the agent, with a menu-bar item instead of a terminal window.
///
/// Opened once from Applications, it starts the agent, registers itself to start at login, and
/// from then on is simply there. Opened from the disk image instead, it offers to move itself into
/// Applications first, because a login item that points into a disk image stops working the moment
/// the image is ejected.
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var agent: AgentProcess?
    private var tray: Tray?
    private let model = PanelModel()
    private var client: AgentClient?
    private var notices: NoticeClient?
    private var poster: NoticePoster?
    private var poll: Timer?
    private var updater: AppUpdater?
    private var meter: NetworkMeter?

    func applicationDidFinishLaunching(_ notification: Notification) {
        if Installer.offerToMoveIfNeeded() { return }
        do {
            let settings = try AgentSettings(bundle: .main)
            let log = try LogFile()
            guard let executable = Bundle.main.url(forAuxiliaryExecutable: "citadel-agent") else {
                throw SettingsError.missing("the bundled citadel-agent executable")
            }
            let agent = AgentProcess(executable: executable, settings: settings, log: log)
            let tray = Tray(model: model)
            let notices = NoticeClient(port: settings.bindPort, log: log)
            let poster = NoticePoster(log: log)
            poster.onOpen = { account, server, open in
                // A notice that names nothing to open (the agent's "sign in again") lands on the account's sign-in.
                WorkspaceLink.open(username: account, server: server, target: open.isEmpty ? nil : open, origin: settings.workspaceURL, link: AgentLink.current(settings), log: log)
            }
            notices.onNotice = { [weak poster] notice in poster?.post(notice) }
            let updater = AppUpdater(bundle: Bundle.main.bundleURL,
                                     steps: UpdateSteps.live(agent: agent, host: settings.bindHost, port: settings.bindPort, log: log))
            updater.onFailure = { [weak notices] version, why in notices?.reportInstall(version: version, error: why) }
            notices.onUpdate = { [weak self, weak poster] update in self?.model.update = update; poster?.post(update) }
            notices.onInstall = { image, version in
                guard UpdateSteps.isAgentDownload(image) else { log.write("refusing an update image outside the agent's downloads: \(image.path)"); return }
                updater.install(image: image, version: version)
            }
            poster.onOpenURL = { NSWorkspace.shared.open($0) }
            self.updater = updater
            notices.onRows = { [weak self] rows in self?.model.rows = rows }
            let meter = NetworkMeter(ask: { [weak notices] in
                notices?.askNetwork()
                if VpnHelper.isBundled { notices?.askVpn() }
            })
            meter.onRow = { [weak self] row in self?.model.network = row }
            notices.onNetwork = { [weak meter] usage in meter?.heard(usage) }
            self.meter = meter
            notices.onVpn = { [weak self] said in
                guard let model = self?.model else { return }
                model.vpn = said.map { VpnRow.after(model.vpn, $0) }
            }
            agent.onChange = { [weak self, weak tray, weak agent] state in
                tray?.show(state)
                if state == .running || state == .external { self?.refresh() }
                // Only the agent this app started can be heard: it alone holds our token.
                if let access = agent?.noticeAccess { notices.start(access) } else { notices.stop(); self?.model.network = nil; self?.model.vpn = nil }
            }
            agent.onStartFresh = { [weak agent] offer in
                switch StartFresh.action(for: offer, agentsAlive: AgentProcesses.alive(), startFresh: { AlertPrompt().ask(offer) }) {
                case .relaunch(let arguments): agent?.startFresh(with: arguments)
                case .quit: NSApp.terminate(nil)
                case .refuse(let why): agent?.refuseStart(why)
                }
            }
            model.perform = { [weak self, weak agent, weak notices] action in
                if case .setMuted(let account, let muted) = action { notices?.setMuted(account.cid, muted); return }
                if case .setVolunteering(let on) = action { notices?.setVolunteering(on); return }
                if case .setVpn(let on) = action { notices?.setVpn(on); return }
                if case .installUpdate = action {
                    if Actions.confirmRestart(signedIn: self?.model.accounts.filter(\.connected).count ?? 0) { notices?.applyUpdate() }
                    return
                }
                Actions.perform(action, settings: settings, log: log, agent: agent)
            }
            poster.onAuthorization = { [weak self] allowed in self?.model.notificationsOff = !allowed }
            poster.prepare()
            self.notices = notices
            self.poster = poster
            self.agent = agent
            self.tray = tray
            let client = AgentClient(port: settings.bindPort)
            self.client = client
            model.onOpen = { [weak self, weak poster] in self?.refresh(); poster?.checkAuthorization(); self?.meter?.open() }
            model.onClose = { [weak self] in self?.meter?.close(); self?.model.vpn = self?.model.vpn?.settled }
            // Only while the panel is open: nothing else shows the list.
            poll = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
                guard let self, self.tray?.isPanelShown == true else { return }
                self.refresh()
            }
            LoginItem.registerOnFirstLaunch(log: log)
            agent.start()
            tray.show(agent.state)
        } catch {
            fatal("Citadel Agent cannot start", "\(error)")
        }
    }

    private func refresh() {
        guard model.agent == .running || model.agent == .external else { return }
        client?.fetch { [weak self] accounts in
            guard let self else { return }
            // A failed read keeps what was shown rather than claiming there are no accounts.
            if let accounts {
                self.model.accounts = accounts
                self.model.loaded = true
            }
        }
    }

    /// Quitting waits for the agent to stop, so it is never left running without the menu item.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let agent else { return .terminateNow }
        agent.stop { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }
}

enum Actions {
    static func perform(_ action: PanelAction, settings: AgentSettings, log: LogFile, agent: AgentProcess?) {
        switch action {
        case .openWorkspace: NSWorkspace.shared.open(AgentLink.adding(AgentLink.current(settings), to: settings.workspaceURL))
        case .createWorkspace: NSWorkspace.shared.open(AgentLink.adding(AgentLink.current(settings), to: settings.workspaceURL.appendingPathComponent("create")))
        case .openAccount(let account), .logIn(let account):
            WorkspaceLink.open(account, origin: settings.workspaceURL, link: AgentLink.current(settings), log: log)
        case .openSettings(let account):
            WorkspaceLink.open(username: account.username, server: account.workspaceHost, target: "settings:notifications",
                               origin: settings.workspaceURL, link: AgentLink.current(settings), log: log)
        case .setMuted, .installUpdate, .setVolunteering, .setVpn:
            break // Handled where the notice stream is (AppDelegate).
        case .allowVpnSupport:
            do { try VpnHelper.enable() } catch { log.write("VPN support could not be asked for: \(error)") }
        case .openURL(let url): NSWorkspace.shared.open(url)
        case .restartAgent: agent?.restart()
        case .toggleLogin: LoginItem.toggle(log: log)
        case .showLog: NSWorkspace.shared.open(log.url)
        case .openAbout: openAgentPage("about", origin: settings.workspaceURL)
        case .checkForUpdates: openAgentPage("updates", origin: settings.workspaceURL)
        case .openNotificationSettings: NSWorkspace.shared.open(NoticePoster.settingsURL)
        }
    }
}

extension Actions {
    /// `<origin>/agent#<section>`, opened the way "Open Citadel Workspaces" opens the origin.
    static func openAgentPage(_ section: String, origin: URL) {
        var page = URLComponents(url: origin.appendingPathComponent("agent"), resolvingAgainstBaseURL: false)
        page?.fragment = section
        if let url = page?.url { NSWorkspace.shared.open(url) }
    }

    /// Says plainly what a restart costs before it happens; true to go ahead.
    static func confirmRestart(signedIn: Int) -> Bool {
        guard signedIn > 0 else { return true }
        let alert = NSAlert()
        alert.messageText = "Restart Citadel Agent to update?"
        alert.informativeText = signedIn == 1
            ? "The account signed in on this Mac will need to sign in again."
            : "The \(signedIn) accounts signed in on this Mac will need to sign in again."
        alert.addButton(withTitle: "Restart to update")
        alert.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        return alert.runModal() == .alertFirstButtonReturn
    }
}

enum Installer {
    /// True when the app is about to relaunch from Applications (or quit), so launching stops here.
    static func offerToMoveIfNeeded() -> Bool {
        let here = Bundle.main.bundleURL
        let path = here.path
        let fromImage = path.hasPrefix("/Volumes/")
        // Gatekeeper runs a quarantined app from ~/Downloads at a randomised read-only path.
        let translocated = path.contains("/AppTranslocation/")
        guard fromImage || translocated else { return false }

        let alert = NSAlert()
        alert.messageText = "Move Citadel Agent to Applications?"
        alert.informativeText = "Citadel Agent runs in the menu bar and starts when you log in, which only works from the Applications folder."
        alert.addButton(withTitle: "Move to Applications")
        alert.addButton(withTitle: "Quit")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { NSApp.terminate(nil); return true }

        let target = URL(fileURLWithPath: "/Applications").appendingPathComponent(here.lastPathComponent)
        let ditto = Process()
        ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        ditto.arguments = [path, target.path]
        do {
            if FileManager.default.fileExists(atPath: target.path) {
                try FileManager.default.trashItem(at: target, resultingItemURL: nil)
            }
            try ditto.run()
            ditto.waitUntilExit()
            guard ditto.terminationStatus == 0 else { throw SettingsError.invalid("copy to Applications", "ditto \(ditto.terminationStatus)") }
        } catch {
            fatal("Citadel Agent could not be moved", "Drag it from the disk image into the Applications folder instead.\n\n\(error)")
            return true
        }
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: target, configuration: config) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
        return true
    }
}

func fatal(_ title: String, _ detail: String) {
    let alert = NSAlert()
    alert.alertStyle = .critical
    alert.messageText = title
    alert.informativeText = detail
    NSApp.activate(ignoringOtherApps: true)
    alert.runModal()
    NSApp.terminate(nil)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
// SIGTERM (a `kill`, launchd on shutdown) skips applicationWillTerminate, which would leave the
// agent running without us and holding its port, so the next launch could only report "another
// agent is already running". Routed through the normal quit instead.
signal(SIGTERM, SIG_IGN)
let sigterm = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
// Handed to the run loop, not called here: terminating defers to the agent's exit, which is
// reported on the main queue, and this handler IS a main-queue block -- calling terminate inside
// it waits for a block queued behind itself.
sigterm.setEventHandler { RunLoop.main.perform { NSApp.terminate(nil) } }
sigterm.resume()
app.setActivationPolicy(.accessory)
app.run()
