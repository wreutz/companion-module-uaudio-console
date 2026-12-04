// uad-touch-helper — "hover & turn" for UAD Console.
//
// Turns the control under the mouse pointer by simulating a vertical mouse drag on it, the same
// way you would drag a knob with the mouse. Started and fed by the Companion module.
//
// Build (once, on the Mac):
//   swiftc -O -swift-version 5 -o helper/uad-touch-helper helper/uad-touch-helper.swift
//
// Needs the Accessibility permission (System Settings → Privacy & Security → Accessibility) for
// the app that starts it (Companion) — macOS asks on first use.
//
// Protocol: one command per line on stdin, one JSON object per line on stdout.
//   turn <steps> [fine]   drag the control under the pointer by <steps> (+ = up/clockwise)
//   release               end the current drag now
//   where                 report the app under the pointer
//   ping                  report status
// Safety: a drag only starts when the window under the pointer belongs to an app matching
// --allow (default: UAD Console). Anywhere else, turns are ignored.

import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

// ---------------------------------------------------------------- options

var allowPattern = "UAD Console|com\\.uaudio"
var pixelsPerStep = 3.0
var finePixelsPerStep = 1.0
var idleMs = 300
var maxTravel = 250.0
var fineModifier: CGEventFlags = []

do {
	var it = CommandLine.arguments.dropFirst().makeIterator()
	while let a = it.next() {
		switch a {
		case "--allow": if let v = it.next() { allowPattern = v }
		case "--px": if let v = it.next(), let d = Double(v), d > 0 { pixelsPerStep = d }
		case "--fine-px": if let v = it.next(), let d = Double(v), d > 0 { finePixelsPerStep = d }
		case "--idle": if let v = it.next(), let i = Int(v), i >= 50 { idleMs = i }
		case "--travel": if let v = it.next(), let d = Double(v), d >= 40 { maxTravel = d }
		case "--fine-mod":
			switch it.next() ?? "" {
			case "shift": fineModifier = .maskShift
			case "command": fineModifier = .maskCommand
			case "control": fineModifier = .maskControl
			default: fineModifier = []
			}
		default: break
		}
	}
}

let allowRegex = try? NSRegularExpression(pattern: allowPattern, options: [.caseInsensitive])

// ---------------------------------------------------------------- output

func emit(_ obj: [String: Any]) {
	if let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
		let s = String(data: data, encoding: .utf8)
	{
		print(s)
	}
}

func isTrusted(prompt: Bool) -> Bool {
	let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
	return AXIsProcessTrustedWithOptions([key: prompt] as CFDictionary)
}

// ---------------------------------------------------------------- pointer + windows

let eventSource = CGEventSource(stateID: .hidSystemState)
eventSource?.localEventsSuppressionInterval = 0

func pointer() -> CGPoint {
	return CGEvent(source: nil)?.location ?? .zero
}

struct Owner {
	let name: String
	let bundle: String
	let pid: Int
}

/// Topmost normal window under the point (screen coordinates, origin top-left).
func ownerOfWindow(at p: CGPoint) -> Owner? {
	let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
	guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return nil }
	for w in list {
		let layer = (w[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
		// skip menu bar, dock, status items and overlays (layers 20+); plugin panels may float above 0
		if layer >= 20 || layer < 0 { continue }
		let alpha = (w[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1
		if alpha < 0.05 { continue }
		guard let boundsDict = w[kCGWindowBounds as String] as? NSDictionary,
			let rect = CGRect(dictionaryRepresentation: boundsDict as CFDictionary),
			rect.contains(p)
		else { continue }
		let name = w[kCGWindowOwnerName as String] as? String ?? ""
		let pid = (w[kCGWindowOwnerPID as String] as? NSNumber)?.intValue ?? 0
		let bundle = NSRunningApplication(processIdentifier: pid_t(pid))?.bundleIdentifier ?? ""
		return Owner(name: name, bundle: bundle, pid: pid)
	}
	return nil
}

func isAllowed(_ o: Owner) -> Bool {
	guard let re = allowRegex else { return false }
	let s = "\(o.name) \(o.bundle)"
	return re.firstMatch(in: s, options: [], range: NSRange(s.startIndex..., in: s)) != nil
}

func postMouse(_ type: CGEventType, at p: CGPoint, flags: CGEventFlags, deltaY: Int64 = 0) {
	guard let e = CGEvent(mouseEventSource: eventSource, mouseType: type, mouseCursorPosition: p, mouseButton: .left)
	else { return }
	e.flags = flags
	e.setIntegerValueField(.mouseEventClickState, value: 1)
	if type == .leftMouseDragged {
		e.setIntegerValueField(.mouseEventDeltaY, value: deltaY)
	}
	e.post(tap: .cghidEventTap)
}

// ---------------------------------------------------------------- drag gesture

struct Gesture {
	var start: CGPoint  // where the pointer was (and goes back to)
	var anchor: CGPoint  // where the current mouse-down happened
	var y: Double  // current y of the simulated drag
	var flags: CGEventFlags
	var app: String
}

var gesture: Gesture? = nil
var releaseWork: DispatchWorkItem? = nil

func scheduleRelease() {
	releaseWork?.cancel()
	let work = DispatchWorkItem { release() }
	releaseWork = work
	DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(idleMs), execute: work)
}

func release() {
	releaseWork?.cancel()
	releaseWork = nil
	guard let g = gesture else { return }
	gesture = nil
	postMouse(.leftMouseUp, at: CGPoint(x: g.anchor.x, y: g.y.rounded()), flags: g.flags)
	// put the pointer back where the user left it
	CGWarpMouseCursorPosition(g.start)
	CGAssociateMouseAndMouseCursorPosition(1)
	emit(["event": "release"])
}

func turn(steps: Double, fine: Bool) {
	if steps == 0 { return }
	if !isTrusted(prompt: false) {
		emit(["event": "error", "code": "permission", "message": "Accessibility permission missing"])
		_ = isTrusted(prompt: true)
		return
	}
	let flags: CGEventFlags = fine ? fineModifier : []
	if let g = gesture, g.flags != flags {
		// fine mode changed mid-gesture: let go, the next lines grab again with the new modifier
		release()
	}
	if gesture == nil {
		let p = pointer()
		guard let owner = ownerOfWindow(at: p) else {
			emit(["event": "blocked", "reason": "no window under the pointer"])
			return
		}
		guard isAllowed(owner) else {
			emit(["event": "blocked", "reason": "pointer is not over UAD Console", "app": owner.name, "bundle": owner.bundle])
			return
		}
		// a click into an inactive app only activates it, so bring Console to the front first
		if NSWorkspace.shared.frontmostApplication?.processIdentifier != pid_t(owner.pid),
			let app = NSRunningApplication(processIdentifier: pid_t(owner.pid))
		{
			if #available(macOS 14.0, *) {
				app.activate()
			} else {
				app.activate(options: [])
			}
			usleep(150_000)
		}
		postMouse(.leftMouseDown, at: p, flags: flags)
		gesture = Gesture(start: p, anchor: p, y: p.y, flags: flags, app: owner.name)
		emit(["event": "grab", "app": owner.name, "bundle": owner.bundle, "x": Double(p.x), "y": Double(p.y)])
	}
	guard var g = gesture else { return }

	let px = steps * (fine ? finePixelsPerStep : pixelsPerStep)
	// long turns: let go and grab again at the start point before the pointer runs off the screen
	if abs((g.y - px) - g.anchor.y) > maxTravel {
		postMouse(.leftMouseUp, at: CGPoint(x: g.anchor.x, y: g.y.rounded()), flags: g.flags)
		CGWarpMouseCursorPosition(g.start)
		CGAssociateMouseAndMouseCursorPosition(1)
		postMouse(.leftMouseDown, at: g.start, flags: g.flags)
		g.anchor = g.start
		g.y = g.start.y
	}
	let oldY = g.y.rounded()
	g.y -= px  // dragging up = increasing
	let newY = g.y.rounded()
	gesture = g
	if newY != oldY {
		postMouse(.leftMouseDragged, at: CGPoint(x: g.anchor.x, y: newY), flags: g.flags, deltaY: Int64(newY - oldY))
	}
	scheduleRelease()
}

// ---------------------------------------------------------------- commands

func handle(_ line: String) {
	let parts = line.split(separator: " ").map(String.init)
	guard let cmd = parts.first else { return }
	switch cmd {
	case "turn":
		let steps = parts.count > 1 ? (Double(parts[1]) ?? 0) : 0
		let fine = parts.count > 2 && parts[2] == "fine"
		turn(steps: steps, fine: fine)
	case "release":
		release()
	case "where":
		let p = pointer()
		if let o = ownerOfWindow(at: p) {
			emit(["event": "where", "app": o.name, "bundle": o.bundle, "allowed": isAllowed(o), "x": Double(p.x), "y": Double(p.y)])
		} else {
			emit(["event": "where", "app": "", "bundle": "", "allowed": false, "x": Double(p.x), "y": Double(p.y)])
		}
	case "ping":
		emit(["event": "pong", "trusted": isTrusted(prompt: false)])
	case "quit":
		release()
		exit(0)
	default:
		emit(["event": "error", "code": "command", "message": "unknown command \(cmd)"])
	}
}

var inputBuffer = Data()
FileHandle.standardInput.readabilityHandler = { fh in
	let data = fh.availableData
	DispatchQueue.main.async {
		if data.isEmpty {
			// Companion went away: never leave a mouse button held down
			release()
			exit(0)
		}
		inputBuffer.append(data)
		while let nl = inputBuffer.firstIndex(of: 0x0A) {
			let lineData = inputBuffer.subdata(in: inputBuffer.startIndex..<nl)
			inputBuffer.removeSubrange(inputBuffer.startIndex...nl)
			if let line = String(data: lineData, encoding: .utf8)?.trimmingCharacters(in: .whitespaces), !line.isEmpty {
				handle(line)
			}
		}
	}
}

// on SIGTERM/SIGINT: let go of the mouse button before exiting
signal(SIGTERM, SIG_IGN)
signal(SIGINT, SIG_IGN)
let termSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termSource.setEventHandler {
	release()
	exit(0)
}
termSource.resume()
let intSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
intSource.setEventHandler {
	release()
	exit(0)
}
intSource.resume()

emit(["event": "ready", "trusted": isTrusted(prompt: true), "allow": allowPattern])
dispatchMain()
