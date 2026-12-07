import Foundation

/// hdiutil's "Resource busy" is run again with doubling pauses, up to a bound; nothing else is.
/// Against a fake hdiutil that is busy a given number of times; the pauses are recorded, not slept.
func testBusyRetry() {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("citadel-busy-\(UUID().uuidString)")
    try! FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let fake = dir.appendingPathComponent("hdiutil"), count = dir.appendingPathComponent("runs")
    try! """
    #!/bin/sh
    n=$(cat "\(count.path)" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "\(count.path)"
    if [ "$n" -le "$1" ]; then echo "hdiutil: create failed - Resource busy" >&2; exit 1; fi
    if [ "$2" = ok ]; then echo created; exit 0; fi
    echo "hdiutil: create failed - No space left on device" >&2; exit 1
    """.write(to: fake, atomically: true, encoding: .utf8)
    try! FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: fake.path)

    func attempt(busy: Int, then last: String) -> (status: Int32, runs: Int, pauses: [TimeInterval]) {
        try? FileManager.default.removeItem(at: count)
        var pauses: [TimeInterval] = []
        let result = try! UpdateSteps.runRetryingBusy(fake.path, [String(busy), last], pause: { pauses.append($0) })
        let runs = Int((try? String(contentsOf: count, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "") ?? 0
        return (result.status, runs, pauses)
    }
    let recovers = attempt(busy: 2, then: "ok")
    check(recovers.status == 0 && recovers.runs == 3 && recovers.pauses == [2, 4], "busy twice, then created: three runs, pauses of 2 and 4 s")
    let other = attempt(busy: 0, then: "other")
    check(other.status == 1 && other.runs == 1 && other.pauses.isEmpty, "another error is returned at once, not run again")
    let stuck = attempt(busy: 99, then: "ok")
    check(stuck.status == 1 && stuck.runs == UpdateSteps.busyAttempts && stuck.pauses.count == UpdateSteps.busyAttempts - 1, "busy every time: stops at its bound and fails")
    let mixed = attempt(busy: 1, then: "other")
    check(mixed.status == 1 && mixed.runs == 2, "busy once, then another error: that error, not a third run")
}
