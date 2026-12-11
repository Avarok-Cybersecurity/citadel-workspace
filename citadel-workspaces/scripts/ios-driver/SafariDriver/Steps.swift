import XCTest

final class StepRunner {
    private let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    private let out: URL

    init(out: URL) { self.out = out }

    /// A page element, by what a person would call it: its accessibility label, its identifier,
    /// a field's placeholder, or its value. A trailing * matches the start of any of them.
    func find(_ name: String) -> XCUIElement {
        let prefix = name.hasSuffix("*")
        let text = prefix ? String(name.dropLast()) : name
        let op = prefix ? "BEGINSWITH" : "=="
        let predicate = NSPredicate(
            format: "label \(op) %@ OR identifier \(op) %@ OR placeholderValue \(op) %@ OR value \(op) %@", text, text, text, text)
        return safari.webViews.descendants(matching: .any).matching(predicate).firstMatch
    }

    /// The keys, when they are on the screen. (A keyboard can exist and be parked off it.)
    private func keyboardBox() -> Box? {
        let keyboard = safari.keyboards.firstMatch
        guard keyboard.exists, keyboard.frame.intersects(safari.windows.firstMatch.frame) else { return nil }
        return Box(keyboard.frame)
    }

    /// The keys slide in: wait until they are on the screen and have stopped moving.
    private func keysSettle(tries: Int) -> Bool {
        var last = CGRect.null
        for _ in 0..<tries {
            let frame = safari.keyboards.firstMatch.frame
            if keyboardBox() != nil && frame == last { return true }
            last = frame
            Thread.sleep(forTimeInterval: 0.3)
        }
        return false
    }

    /// On iOS 18 the simulator parks the keys below the screen until the first key is pressed.
    /// One character typed and deleted brings them up and leaves the field as it was.
    private func keysOnScreen() -> Bool {
        if keysSettle(tries: 8) { return true }
        safari.typeText("a")
        safari.typeText(XCUIKeyboardKey.delete.rawValue)
        return keysSettle(tries: 16)
    }

    /// Safari's bar above the keyboard (the one with Done) covers the page as much as the keys do.
    private func keyboardBarBox() -> Box? {
        let done = safari.toolbars.containing(.button, identifier: "Done").firstMatch
        return done.exists && safari.keyboards.firstMatch.exists ? Box(done.frame) : nil
    }

    func run(_ step: Step, index: Int) -> StepResult {
        var result = StepResult(index: index, step: describe(step))
        let timeout = step.timeout ?? 20
        func need(_ name: String) -> XCUIElement? {
            let element = find(name)
            if element.waitForExistence(timeout: timeout) { return element }
            result.error = "nothing on the page is called \"\(name)\" (waited \(Int(timeout)) s)"
            return nil
        }
        if let url = step.open {
            guard let target = URL(string: url) else { result.error = "not a URL: \(url)"; return result }
            safari.launch()
            XCUIDevice.shared.system.open(target)
            let web = safari.webViews.firstMatch
            if !web.waitForExistence(timeout: timeout) { result.error = "Safari showed no page for \(url)" }
        } else if let seconds = step.wait {
            Thread.sleep(forTimeInterval: seconds)
        } else if let name = step.waitFor {
            _ = need(name)
            result.pageTexts = safari.webViews.staticTexts.count
            if result.error != nil && result.pageTexts == 0 {
                result.error = "the page drew no text at all in \(Int(timeout)) s: it is blank (\(result.error ?? ""))"
            }
        } else if let name = step.tap {
            need(name)?.tap()
        } else if let text = step.type {
            if safari.keyboards.firstMatch.waitForExistence(timeout: 5) {
                safari.typeText(text)
            } else {
                result.error = "no software keyboard is on screen to type with: a hardware keyboard is connected, or nothing has focus"
            }
        } else if let direction = step.scroll {
            let web = safari.webViews.firstMatch
            switch direction {
            case "down": web.swipeUp()
            case "up": web.swipeDown()
            default: result.error = "scroll is up or down, not \(direction)"
            }
        } else if let orientation = step.rotate {
            switch orientation {
            case "portrait": XCUIDevice.shared.orientation = .portrait
            case "landscape": XCUIDevice.shared.orientation = .landscapeLeft
            default: result.error = "rotate is portrait or landscape, not \(orientation)"
            }
            Thread.sleep(forTimeInterval: 1.5)
        } else if let name = step.shot {
            do { try upright(XCUIScreen.main.screenshot().image).write(to: out.appendingPathComponent("\(name).png")) }
            catch { result.error = "could not write \(name).png: \(error.localizedDescription)" }
        } else if let names = step.frames {
            var boxes: [String: Box] = [:]
            var missing: [String] = []
            for name in names {
                let element = find(name)
                if element.waitForExistence(timeout: 3) { boxes[name] = Box(element.frame) } else { missing.append(name) }
            }
            result.frames = boxes
            result.missing = missing
            result.present = (step.gone ?? []).filter { find($0).exists }
            result.screen = Box(safari.windows.firstMatch.frame)
            result.keyboard = keyboardBox()
            result.keyboardBar = keyboardBarBox()
        } else if let want = step.keyboard {
            let keyboard = safari.keyboards.firstMatch
            switch want {
            case "shown":
                if !keyboard.waitForExistence(timeout: 5) { result.error = "the software keyboard did not appear" }
                else if !keysOnScreen() { result.error = "the keyboard exists but its keys stayed off the screen (\(Box(keyboard.frame)))" }
            case "hide":
                let done = safari.toolbars.buttons["Done"].firstMatch
                if done.exists { done.tap() } else { safari.webViews.firstMatch.swipeDown() }
                if !keyboard.waitForNonExistence(timeout: 5) { result.error = "the keyboard would not go away" }
                Thread.sleep(forTimeInterval: 1)
            default: result.error = "keyboard is shown or hide, not \(want)"
            }
        } else if step.list == true {
            result.labels = labels()
        } else {
            result.error = "a step with nothing to do"
        }
        return result
    }

    /// A photograph carries which way up it is as a note beside the pixels; a PNG written from it
    /// as it comes is a landscape page on its side. Drawing it applies the note.
    private func upright(_ image: UIImage) -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = image.scale
        return UIGraphicsImageRenderer(size: image.size, format: format).pngData { _ in image.draw(at: .zero) }
    }

    /// What the page calls its things, for writing a plan: every label a step could name.
    private func labels() -> [String] {
        guard let page = try? safari.webViews.firstMatch.snapshot() else { return [] }
        var seen: [String] = []
        func walk(_ node: XCUIElementSnapshot) {
            let label = node.label.isEmpty ? (node.placeholderValue ?? "") : node.label
            if !label.isEmpty && !seen.contains(label) { seen.append(label) }
            node.children.forEach(walk)
        }
        walk(page)
        return seen
    }

    private func describe(_ step: Step) -> String {
        if let v = step.open { return "open \(v)" }
        if let v = step.wait { return "wait \(v)" }
        if let v = step.waitFor { return "waitFor \(v)" }
        if let v = step.tap { return "tap \(v)" }
        if let v = step.type { return "type \(v)" }
        if let v = step.scroll { return "scroll \(v)" }
        if let v = step.rotate { return "rotate \(v)" }
        if let v = step.shot { return "shot \(v)" }
        if let v = step.frames { return "frames \(step.name ?? "") \(v.joined(separator: ", "))" }
        if let v = step.keyboard { return "keyboard \(v)" }
        if step.list == true { return "list" }
        return "nothing"
    }
}
