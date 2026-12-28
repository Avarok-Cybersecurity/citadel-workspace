import Foundation

/// Bytes sent and received, as the agent counted them since it started (agent requests/tray_network).
struct ByteTotals: Equatable {
    let sent: UInt64
    let received: UInt64
}

/// The agent's answer to `NoticeNetworkUsage`: its own traffic, what it relayed for others, and
/// how many of its signed-in accounts volunteer.
struct NetworkUsage: Equatable {
    let personal: ByteTotals
    let relay: ByteTotals
    let signedIn: Int
    let volunteering: Int

    /// From the agent's reply; nil for anything malformed.
    init?(_ body: [String: Any]) {
        func totals(_ key: String) -> ByteTotals? {
            guard let t = body[key] as? [String: Any],
                  let sent = (t["sent"] as? NSNumber)?.uint64Value,
                  let received = (t["received"] as? NSNumber)?.uint64Value else { return nil }
            return ByteTotals(sent: sent, received: received)
        }
        guard let personal = totals("personal"), let relay = totals("relay"),
              let signedIn = (body["signed_in"] as? NSNumber)?.intValue,
              let volunteering = (body["volunteering"] as? NSNumber)?.intValue else { return nil }
        self.init(personal: personal, relay: relay, signedIn: signedIn, volunteering: volunteering)
    }

    init(personal: ByteTotals, relay: ByteTotals, signedIn: Int, volunteering: Int) {
        self.personal = personal
        self.relay = relay
        self.signedIn = signedIn
        self.volunteering = volunteering
    }
}

/// One reading, at a monotonic time in seconds.
struct NetworkSample {
    let at: TimeInterval
    let usage: NetworkUsage
}

/// Bits per second each way; nil where it cannot be known from two readings.
struct NetworkRates: Equatable {
    let personalUp: Double?
    let personalDown: Double?
    let relayUp: Double?
    let relayDown: Double?
}

enum NetworkRate {
    /// The rate of a counter read twice. A counter that went down was reset (the agent restarted):
    /// a u64 of bytes does not wrap in practice, so that is never read as a huge rate.
    static func bitsPerSecond(from before: UInt64, to after: UInt64, seconds: TimeInterval) -> Double? {
        guard seconds > 0, after >= before else { return nil }
        return Double(after - before) * 8 / seconds
    }

    static func rates(from a: NetworkSample, to b: NetworkSample) -> NetworkRates {
        let dt = b.at - a.at
        let (p0, p1, r0, r1) = (a.usage.personal, b.usage.personal, a.usage.relay, b.usage.relay)
        return NetworkRates(
            personalUp: bitsPerSecond(from: p0.sent, to: p1.sent, seconds: dt),
            personalDown: bitsPerSecond(from: p0.received, to: p1.received, seconds: dt),
            relayUp: bitsPerSecond(from: r0.sent, to: r1.sent, seconds: dt),
            relayDown: bitsPerSecond(from: r0.received, to: r1.received, seconds: dt))
    }

    private static let units = ["bps", "kbps", "Mbps", "Gbps"]

    /// Always nine characters, "999 bps  " to "12.3 Mbps", the slack after the number, so that in a
    /// monospaced row the arrow before it stays beside it and nothing shifts.
    /// SI steps of 1000; the unit is chosen after rounding, so 999.6 bps reads 1.0 kbps.
    static func format(_ bitsPerSecond: Double?) -> String {
        guard let bps = bitsPerSecond, bps.isFinite else { return pad("—", "") }
        var value = max(0, bps)
        var unit = 0
        while unit < units.count - 1, shown(value, unit) >= 1000 {
            value /= 1000
            unit += 1
        }
        let digits = unit == 0 || shown(value, unit) >= 100 ? String(format: "%.0f", value) : String(format: "%.1f", value)
        return pad(digits, units[unit])
    }

    /// The number as it will be printed: whole bps, one decimal below 100 of a larger unit.
    private static func shown(_ value: Double, _ unit: Int) -> Double {
        unit == 0 || value >= 99.95 ? value.rounded() : (value * 10).rounded() / 10
    }

    private static func pad(_ digits: String, _ unit: String) -> String {
        (digits + " " + unit).padding(toLength: 9, withPad: " ", startingAt: 0)
    }
}
