import Foundation

/// One notice the agent decided to raise (agent kernel/notices). The text is already what the
/// account's preview setting allows; the target names the account, its server and what to open,
/// never any content.
struct Notice {
    let cid: UInt64
    let kind: String
    let title: String
    let body: String
    let account: String
    let serverHost: String?
    let open: String
    /// An app notice's stable id (a Calendar reminder's): shown again, it replaces the one shown.
    let id: String?

    /// The macOS request identifier: per account and id, so a repeat replaces instead of stacking;
    /// a notice with no id is never repeated and gets its own.
    var osIdentifier: String { id.map { "\(cid):\($0)" } ?? UUID().uuidString }
}

/// What the agent says about one signed-in account, for its row in the panel.
struct NoticeRow: Equatable {
    let unread: Int
    let muted: Bool
}

/// The agent's notice plane: one long-lived socket, subscribed with the token this app put in the
/// agent's environment when it started it. Only that token opens it, because one subscriber hears
/// every account on this Mac. The token is held in memory and never written anywhere.
final class NoticeClient {
    private let url: URL
    private let log: LogFile
    private let queue = DispatchQueue(label: "net.avarok.citadel-agent.notices")
    private lazy var session: URLSession = {
        let ops = OperationQueue()
        ops.underlyingQueue = queue
        ops.maxConcurrentOperationCount = 1
        return URLSession(configuration: .ephemeral, delegate: nil, delegateQueue: ops)
    }()
    private var task: URLSessionWebSocketTask?
    /// `task` once the agent has answered on it: what carries the token is sent on this one only.
    private var opened: URLSessionWebSocketTask?
    private var access: NoticeAccess?
    /// Counts the connections tried, so an old one's retry does not run beside a newer one.
    private var attempt = 0
    var onNotice: ((Notice) -> Void)?
    var onRows: (([UInt64: NoticeRow]) -> Void)?
    /// A newer agent release (agent kernel/updates), from its announcement or a status answer.
    var onUpdate: ((AgentUpdate) -> Void)?
    /// The agent's counters and Volunteer Mode (agent requests/tray_network), for the network rows.
    var onNetwork: ((NetworkUsage) -> Void)?
    var onVpn: ((VpnSaid?) -> Void)?
    /// The agent hands this app the verified disk image to install.
    var onInstall: ((_ image: URL, _ version: String) -> Void)?
    /// An install that failed, for whichever agent runs next: it is the one still installed.
    private var pendingReport: [String: Any]?

    init(port: UInt16, log: LogFile) {
        url = AgentLink.nativeURL(port: port)
        self.log = log
    }

    /// Subscribe with `access`; a new agent brings its own, so this replaces any subscription.
    func start(_ access: NoticeAccess) {
        queue.async {
            self.task?.cancel(with: .normalClosure, reason: nil)
            self.access = access
            self.connect()
        }
    }

    func stop() {
        queue.async {
            self.access = nil
            self.task?.cancel(with: .normalClosure, reason: nil)
            self.task = nil
            self.opened = nil
        }
    }

    func setMuted(_ cid: UInt64, _ muted: Bool) {
        queue.async {
            guard let task = self.opened, let token = self.access?.token else { return }
            NoticeClient.send(task, "NoticeSetMuted", ["token": token, "cid": NSNumber(value: cid), "muted": muted])
        }
    }

    func askNetwork() { sendWithToken("NoticeNetworkUsage", [:]) }

    /// The Volunteer switch; the agent answers with the counters, through `onNetwork`.
    func setVolunteering(_ enabled: Bool) { sendWithToken("NoticeSetVolunteering", ["enabled": enabled]) }

    func sendWithToken(_ variant: String, _ fields: [String: Any]) {
        queue.async {
            guard let task = self.opened, let token = self.access?.token else { return }
            NoticeClient.send(task, variant, NoticeClient.withToken(fields, token))
        }
    }

    static func withToken(_ fields: [String: Any], _ token: String) -> [String: Any] { fields.merging(["token": token]) { $1 } }

    /// "Restart to update": the agent hands the verified image back through `onInstall`.
    func applyUpdate() {
        queue.async { if let task = self.opened { NoticeClient.send(task, "UpdateApply", [:]) } }
    }

    func reportInstall(version: String, error: String) {
        queue.async {
            self.pendingReport = ["version": version, "error": error]
            if let task = self.opened, let token = self.access?.token { self.flushReport(task, token) }
        }
    }

    private func flushReport(_ task: URLSessionWebSocketTask, _ token: String) {
        guard var report = pendingReport else { return }
        pendingReport = nil
        report["token"] = token
        NoticeClient.send(task, "UpdateInstallResult", report)
    }

    private func connect() {
        attempt += 1
        opened = nil
        guard let access else { return }
        guard access.agentAnswers() else { retry(); return }
        let task = session.webSocketTask(with: url)
        task.maximumMessageSize = 4 * 1024 * 1024
        self.task = task
        task.resume()
        receive(task, access)
    }

    /// Subscribe again in a second, unless a newer connection was tried by then.
    private func retry() {
        let ended = attempt
        opened = nil
        queue.asyncAfter(deadline: .now() + 1) { if self.attempt == ended { self.connect() } }
    }

    private func receive(_ task: URLSessionWebSocketTask, _ access: NoticeAccess) {
        task.receive { [weak self] result in
            guard let self, self.task === task else { return }
            guard case .success(let message) = result, let (variant, body) = NoticeClient.decode(message) else {
                // The socket ended while this agent still runs: subscribe again, once a second at most.
                self.log.write("notice stream ended; subscribing again")
                self.retry()
                return
            }
            switch variant {
            case "ServiceConnectionAccepted":
                guard access.agentAnswers() else {
                    task.cancel(with: .normalClosure, reason: nil)
                    self.retry()
                    return
                }
                self.opened = task
                NoticeClient.send(task, "NoticeSubscribe", ["token": access.token])
                NoticeClient.send(task, "UpdateGetStatus", [:])
                self.flushReport(task, access.token)
            case "UpdateAvailable":
                if let update = AgentUpdate(body) { DispatchQueue.main.async { self.onUpdate?(update) } }
            case "UpdateStatus":
                if let update = (body["available"] as? [String: Any]).flatMap(AgentUpdate.init) {
                    DispatchQueue.main.async { self.onUpdate?(update) }
                }
            case "UpdateInstall":
                if let path = body["path"] as? String, let version = body["version"] as? String {
                    DispatchQueue.main.async { self.onInstall?(URL(fileURLWithPath: path), version) }
                }
            case "NativeNotice":
                if let notice = NoticeClient.notice(body) { DispatchQueue.main.async { self.onNotice?(notice) } }
            case "NoticeRows":
                let rows = NoticeClient.rows(body)
                DispatchQueue.main.async { self.onRows?(rows) }
            case "NoticeNetworkUsage":
                if let usage = NetworkUsage(body) { DispatchQueue.main.async { self.onNetwork?(usage) } }
            case "NoticeVpn":
                DispatchQueue.main.async { self.onVpn?(VpnSaid(body)) }
            case "NoticeFailure":
                self.log.write("the agent refused the notice stream: \(body["message"] as? String ?? "no reason")")
            default:
                break
            }
            self.receive(task, access)
        }
    }

    /// `{"Request":{"<Variant>":{"request_id":"<uuid>", ...}}}`: serde's externally tagged form.
    private static func send(_ task: URLSessionWebSocketTask, _ variant: String, _ fields: [String: Any]) {
        guard let text = encode(variant, fields) else { return }
        task.send(.string(text)) { _ in }
    }

    static func encode(_ variant: String, _ fields: [String: Any]) -> String? {
        var body = fields
        body["request_id"] = UUID().uuidString.lowercased()
        guard let data = try? JSONSerialization.data(withJSONObject: ["Request": [variant: body]]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func decode(_ message: URLSessionWebSocketTask.Message) -> (String, [String: Any])? {
        let data: Data
        switch message {
        case .string(let s): data = Data(s.utf8)
        case .data(let d): data = d
        @unknown default: return nil
        }
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let response = root["Response"] as? [String: Any],
              let (variant, value) = response.first else { return nil }
        return (variant, value as? [String: Any] ?? [:])
    }

    static func notice(_ body: [String: Any]) -> Notice? {
        guard let cid = (body["cid"] as? NSNumber)?.uint64Value,
              let kind = body["kind"] as? String,
              let title = body["title"] as? String,
              let text = body["body"] as? String,
              let target = body["target"] as? [String: Any],
              let account = target["account"] as? String,
              let open = target["open"] as? String else { return nil }
        let host = (target["server_host"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        let id = (body["id"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return Notice(cid: cid, kind: kind, title: title, body: text, account: account, serverHost: host, open: open, id: id)
    }

    private static func rows(_ body: [String: Any]) -> [UInt64: NoticeRow] {
        var out: [UInt64: NoticeRow] = [:]
        for row in body["rows"] as? [[String: Any]] ?? [] {
            guard let cid = (row["cid"] as? NSNumber)?.uint64Value else { continue }
            out[cid] = NoticeRow(unread: (row["unread"] as? NSNumber)?.intValue ?? 0, muted: row["muted"] as? Bool ?? false)
        }
        return out
    }
}

extension AgentUpdate {
    /// From the agent's `UpdateAvailable`; nil for anything malformed or not on GitHub.
    init?(_ body: [String: Any]) {
        guard let current = body["current"] as? String, let latest = body["latest"] as? String,
              let notes = (body["notes_url"] as? String).flatMap(URL.init(string:)),
              let download = (body["download_url"] as? String).flatMap(URL.init(string:)),
              let ready = body["ready"] as? Bool,
              [notes, download].allSatisfy({ $0.scheme == "https" && $0.host == "github.com" }) else { return nil }
        self.init(current: current, latest: latest, notesURL: notes, downloadURL: download, ready: ready)
    }
}
