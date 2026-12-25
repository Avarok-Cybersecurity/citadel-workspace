import Foundation

/// What the panel's network rows show: the rates, and the Volunteer Mode switch's state.
struct NetworkRow: Equatable {
    let rates: NetworkRates
    /// Accounts signed in: the switch changes theirs, so with none it is disabled.
    let signedIn: Int
    /// On when any signed-in account volunteers: this Mac is then relaying.
    let volunteering: Bool

    static let unknown = NetworkRates(personalUp: nil, personalDown: nil, relayUp: nil, relayDown: nil)
}

/// Asks the agent for its counters once a second while the panel is open, and never while it is
/// closed; turns each answer into the rates since the one before. The asking and the clock are
/// passed in, so the arithmetic is tested without an agent or a timer.
final class NetworkMeter {
    static let interval: TimeInterval = 1
    private let ask: () -> Void
    private let now: () -> TimeInterval
    private var last: NetworkSample?
    private var timer: Timer?
    var onRow: ((NetworkRow) -> Void)?

    init(ask: @escaping () -> Void, now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.ask = ask
        self.now = now
    }

    var isPolling: Bool { timer != nil }

    func open() {
        guard timer == nil else { return }
        ask()
        timer = Timer.scheduledTimer(withTimeInterval: NetworkMeter.interval, repeats: true) { [weak self] _ in self?.ask() }
    }

    /// Closed: no more asking, and the next opening starts from a fresh reading rather than
    /// averaging over the time the panel was shut.
    func close() {
        timer?.invalidate()
        timer = nil
        last = nil
    }

    /// The agent's answer, to an ask of ours or to a change of the switch.
    func heard(_ usage: NetworkUsage) {
        let sample = NetworkSample(at: now(), usage: usage)
        let rates = last.map { NetworkRate.rates(from: $0, to: sample) } ?? NetworkRow.unknown
        last = sample
        onRow?(NetworkRow(rates: rates, signedIn: usage.signedIn, volunteering: usage.volunteering > 0))
    }
}
