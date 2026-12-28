import Foundation
import SwiftUI

/// The network rows: units at their boundaries, rates from two readings (a reset is never a huge
/// rate), the agent's answer read, polling only while open, and the switch asking the agent.
func testNetwork() {
    let f = NetworkRate.format
    check(f(999) == "999 bps  ", "999 bps stays in bps: [\(f(999))]")
    check(f(999.4) == "999 bps  ", "999.4 bps rounds down and stays in bps")
    check(f(999.6) == "1.0 kbps ", "999.6 bps rounds to 1000 and so reads 1.0 kbps: [\(f(999.6))]")
    check(f(1_000) == "1.0 kbps ", "1000 bps is 1.0 kbps: [\(f(1_000))]")
    check(f(12_340) == "12.3 kbps", "12340 bps is 12.3 kbps: [\(f(12_340))]")
    check(f(123_400) == "123 kbps ", "from 100 of a unit, whole numbers: [\(f(123_400))]")
    check(f(999_999) == "1.0 Mbps ", "999999 bps rounds up into Mbps: [\(f(999_999))]")
    check(f(1_000_000) == "1.0 Mbps ", "1000000 bps is 1.0 Mbps: [\(f(1_000_000))]")
    check(f(2.5e9) == "2.5 Gbps ", "gigabits: [\(f(2.5e9))]")
    check(f(0) == "0 bps    ", "nothing moving is 0 bps")
    check(f(nil) == "—        ", "unknown is a dash: [\(f(nil))]")
    let widths = Set([0, 7, 999, 1_000, 54_321, 999_999, 3.2e6, 7.7e8, 4e9, -1].map { f($0).count } + [f(nil).count])
    check(widths == [9], "every figure is nine characters wide: \(widths)")

    let r = NetworkRate.bitsPerSecond
    check(r(1_000, 1_125, 1) == 1_000, "125 bytes in a second is 1000 bits per second")
    check(r(0, 500, 0.5) == 8_000, "the time between readings divides")
    check(r(5_000, 10, 1) == nil, "a counter that went down was reset: no rate, not a huge one")
    check(r(UInt64.max - 10, 5, 1) == nil, "past the top of u64 is read as a reset too")
    check(r(10, 20, 0) == nil, "no time between readings gives no rate")

    func usage(_ p: (UInt64, UInt64), _ q: (UInt64, UInt64), signedIn: Int = 1, volunteering: Int = 0) -> NetworkUsage {
        NetworkUsage(personal: ByteTotals(sent: p.0, received: p.1), relay: ByteTotals(sent: q.0, received: q.1),
                     signedIn: signedIn, volunteering: volunteering)
    }
    let reply: [String: Any] = ["cid": 0, "request_id": NSNull(), "personal": ["sent": 10, "received": 20],
                                "relay": ["sent": 3, "received": 4], "signed_in": 2, "volunteering": 1]
    check(NetworkUsage(reply) == usage((10, 20), (3, 4), signedIn: 2, volunteering: 1), "the agent's answer is read")
    check(NetworkUsage(["personal": ["sent": 1]]) == nil, "a malformed answer is not read as zeros")
    var big = reply
    big["personal"] = ["sent": NSNumber(value: UInt64.max), "received": 0]
    check(NetworkUsage(big)?.personal.sent == UInt64.max, "a counter above Int.max is read whole")

    var clock: TimeInterval = 100
    var asks = 0
    var rows: [NetworkRow] = []
    let meter = NetworkMeter(ask: { asks += 1 }, now: { clock })
    meter.onRow = { rows.append($0) }
    check(!meter.isPolling, "a closed panel asks nothing")
    meter.open()
    check(meter.isPolling && asks == 1, "opening asks at once and keeps asking")
    meter.heard(usage((1_000, 2_000), (0, 0)))
    check(rows.last?.rates == NetworkRow.unknown, "one reading gives no rate yet")
    clock += 2
    meter.heard(usage((1_250, 2_000), (100, 300), volunteering: 1))
    check(rows.last?.rates == NetworkRates(personalUp: 1_000, personalDown: 0, relayUp: 400, relayDown: 1_200),
          "two readings give each rate over the time between them: \(String(describing: rows.last?.rates))")
    check(rows.last?.volunteering == 1 && rows.last?.signedIn == 1, "the switch shows what the agent says")
    clock += 1
    meter.heard(usage((10, 10), (0, 0)))
    check(rows.last?.rates == NetworkRates(personalUp: nil, personalDown: nil, relayUp: nil, relayDown: nil),
          "after the agent restarted, the rates are unknown for a reading")
    meter.close()
    check(!meter.isPolling, "closing stops the asking")
    clock += 60
    meter.heard(usage((20, 20), (0, 0)))
    check(rows.last?.rates == NetworkRow.unknown, "the first reading after closing starts afresh")

    var asked: [PanelAction] = []
    let off = NetworkRow(rates: NetworkRow.unknown, signedIn: 1, volunteering: 0)
    let binding = VolunteerCell.binding(off, { asked.append($0) })
    check(binding.wrappedValue == false, "the switch reads the agent's state")
    binding.wrappedValue = true
    if case .setVolunteering(true)? = asked.first { check(true, "flipping it asks to turn Volunteer Mode on") } else { fail("the flip asked \(asked)") }

    func line(_ volunteering: Int, _ signedIn: Int) -> String {
        VolunteerCell(row: NetworkRow(rates: NetworkRow.unknown, signedIn: signedIn, volunteering: volunteering), perform: { _ in }).line
    }
    check([line(0, 2), line(2, 2)] == ["Off", "Ready to carry traffic for others"], "on with nothing passing through is ready, not carrying")
    let carrying = NetworkRates(personalUp: 0, personalDown: 0, relayUp: 0, relayDown: 8)
    check(VolunteerCell(row: NetworkRow(rates: carrying, signedIn: 2, volunteering: 2), perform: { _ in }).line == "Carrying traffic for others", "something passing through is said")
    check(line(1, 2) == "On for 1 of 2 accounts", "a switch that is on for some says so")
    check(line(0, 0) == "Sign in to relay for your workspace", "signed out, it says what it needs")

    let text = NoticeClient.encode("NoticeSetVolunteering", NoticeClient.withToken(["enabled": true], "launch-token")) ?? ""
    let sent = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
    let body = (sent?["Request"] as? [String: Any])?["NoticeSetVolunteering"] as? [String: Any]
    check(body?["enabled"] as? Bool == true && body?["token"] as? String == "launch-token" && body?["request_id"] is String,
          "the agent is asked with the launch token, as serde reads it: \(text)")
}
