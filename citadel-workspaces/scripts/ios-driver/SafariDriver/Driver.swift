import XCTest

/// Drives Safari on a simulator through a plan written by scripts/ios-safari-drive.mjs.
/// The plan is a JSON file on the Mac (a simulator shares its disk); so is everything written back.
final class SafariDriver: XCTestCase {
    func testRunPlan() throws {
        guard let planPath = ProcessInfo.processInfo.environment["IOS_DRIVE_PLAN"] else {
            throw XCTSkip("IOS_DRIVE_PLAN is not set: run this through scripts/ios-safari-drive.mjs")
        }
        let plan = try JSONDecoder().decode(Plan.self, from: Data(contentsOf: URL(fileURLWithPath: planPath)))
        continueAfterFailure = true
        let runner = StepRunner(out: URL(fileURLWithPath: plan.out))
        var results: [StepResult] = []
        for (index, step) in plan.steps.enumerated() {
            let result = runner.run(step, index: index)
            results.append(result)
            // each step is flushed, so a crash or a hang still leaves what happened up to it
            try JSONEncoder().encode(results).write(to: URL(fileURLWithPath: plan.out).appendingPathComponent("result.json"))
            if result.error != nil && step.optional != true { break }
        }
        XCUIDevice.shared.orientation = .portrait
    }
}

struct Plan: Decodable {
    let out: String
    let steps: [Step]
}

/// One step. Exactly one of the verbs is set; `optional` lets a failure pass.
struct Step: Decodable {
    var open: String?
    var wait: Double?
    var waitFor: String?
    var tap: String?
    var type: String?
    var scroll: String?
    var rotate: String?
    var shot: String?
    var frames: [String]?
    var gone: [String]?
    var keyboard: String?
    var list: Bool?
    var name: String?
    var optional: Bool?
    var timeout: Double?
}

struct Box: Encodable {
    let x: Double, y: Double, width: Double, height: Double
    init(_ r: CGRect) { x = r.minX; y = r.minY; width = r.width; height = r.height }
}

struct StepResult: Encodable {
    let index: Int
    let step: String
    var error: String?
    var screen: Box?
    var keyboard: Box?
    var keyboardBar: Box?
    var frames: [String: Box]?
    var missing: [String]?
    var present: [String]?
    var pageTexts: Int?
    var labels: [String]?
}
