// UAD Hover & Turn — menu bar app for the Companion module "Universal Audio: UAD Console".
//
// Point the mouse at a knob in UAD Console, turn an encoder in Companion: this app performs a short
// vertical mouse drag on the control under the pointer, then puts the pointer back.
//
// The Companion module connects to this app on 127.0.0.1:47210 (local connections only) and sends
// one command per line; the app answers with one JSON object per line:
//   config {"px":3,"finePx":1,"fineMod":"none","allow":"UAD Console|com\\.uaudio"}
//   turn <steps> [fine]   drag the control under the pointer by <steps> (+ = up/clockwise)
//   release               end the current drag now
//   where                 report the app under the pointer
//   ping                  report status
// A drag only starts when the window under the pointer belongs to an app matching "allow".
//
// Build: helper/build-app.sh (see README). Needs macOS 11 or newer.

import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import Network
import ServiceManagement

let appName = "UAD Hover & Turn"
let showWindowNotification = Notification.Name("local.companion.uad-hover-turn.show-window")
let listenPort: UInt16 = {
	let p = UserDefaults.standard.integer(forKey: "port")
	return p > 0 && p < 65536 ? UInt16(p) : 47210
}()

// ================================================================ settings (sent by Companion)

struct Settings {
	var pixelsPerStep = 3.0
	var finePixelsPerStep = 1.0
	var fineModifier: CGEventFlags = []
	var allowPattern = "UAD Console|com\\.uaudio"
	var idleMs = 300
	var maxTravel = 250.0
}

var settings = Settings()
var allowRegex = try? NSRegularExpression(pattern: settings.allowPattern, options: [.caseInsensitive])

func applyConfig(_ json: String) {
	guard let data = json.data(using: .utf8),
		let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
	else { return }
	if let v = obj["px"] as? NSNumber, v.doubleValue > 0 { settings.pixelsPerStep = v.doubleValue }
	if let v = obj["finePx"] as? NSNumber, v.doubleValue > 0 { settings.finePixelsPerStep = v.doubleValue }
	if let v = obj["idleMs"] as? NSNumber, v.intValue >= 50 { settings.idleMs = v.intValue }
	if let v = obj["fineMod"] as? String {
		switch v {
		case "shift": settings.fineModifier = .maskShift
		case "command": settings.fineModifier = .maskCommand
		case "control": settings.fineModifier = .maskControl
		default: settings.fineModifier = []
		}
	}
	if let v = obj["allow"] as? String, !v.isEmpty, let re = try? NSRegularExpression(pattern: v, options: [.caseInsensitive]) {
		settings.allowPattern = v
		allowRegex = re
	}
}

// ================================================================ permission

func isTrusted(prompt: Bool) -> Bool {
	let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
	let ax = AXIsProcessTrustedWithOptions([key: prompt] as CFDictionary)
	// posting mouse events is what we actually need; this check is sometimes current when the AX one isn't
	return ax || CGPreflightPostEventAccess()
}

/// Start a fresh copy of this app and quit this one (macOS sometimes reports a new permission only after a restart).
func relaunch() {
	let path = Bundle.main.bundlePath
	let task = Process()
	task.executableURL = URL(fileURLWithPath: "/bin/sh")
	task.arguments = ["-c", "sleep 1; /usr/bin/open \"$0\"", path]
	try? task.run()
	releaseDrag()
	NSApp.terminate(nil)
}

func openAccessibilitySettings() {
	if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
		NSWorkspace.shared.open(url)
	}
}

// ================================================================ pointer + windows

let eventSource = CGEventSource(stateID: .hidSystemState)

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

// ================================================================ drag gesture

typealias Reply = ([String: Any]) -> Void

struct Gesture {
	var start: CGPoint  // where the pointer was (and goes back to)
	var anchor: CGPoint  // where the current mouse-down happened
	var y: Double  // current y of the simulated drag
	var flags: CGEventFlags
	var app: String
	var steps: Double = 0  // sum of this gesture's steps, shown in the menu
}

func signed(_ v: Double) -> String {
	let n = v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v)
	return v > 0 ? "+\(n)" : (v < 0 ? "−\(n.dropFirst())" : n)
}

var gesture: Gesture? = nil
var releaseWork: DispatchWorkItem? = nil
var enabled = UserDefaults.standard.object(forKey: "enabled") as? Bool ?? true
var onActivity: (Bool) -> Void = { _ in }
/// shown in the menu: what happened on the last turn
var lastTurnInfo = "No turns yet"


func scheduleRelease() {
	releaseWork?.cancel()
	let work = DispatchWorkItem { releaseDrag() }
	releaseWork = work
	DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(settings.idleMs), execute: work)
}

func releaseDrag() {
	releaseWork?.cancel()
	releaseWork = nil
	guard let g = gesture else { return }
	gesture = nil
	postMouse(.leftMouseUp, at: CGPoint(x: g.anchor.x, y: g.y.rounded()), flags: g.flags)
	// put the pointer back where the user left it
	CGWarpMouseCursorPosition(g.start)
	CGAssociateMouseAndMouseCursorPosition(1)
	onActivity(false)
}

func turn(steps: Double, fine: Bool, reply: Reply) {
	if steps == 0 { return }
	if !enabled {
		reply(["event": "blocked", "reason": "switched off in the menu bar app"])
		return
	}
	if !isTrusted(prompt: false) {
		reply(["event": "error", "code": "permission", "message": "Accessibility permission missing for \(appName)"])
		return
	}
	let flags: CGEventFlags = fine ? settings.fineModifier : []
	if let g = gesture, g.flags != flags {
		// fine mode changed mid-gesture: let go, the next lines grab again with the new modifier
		releaseDrag()
	}
	if gesture == nil {
		let p = pointer()
		guard let owner = ownerOfWindow(at: p) else {
			lastTurnInfo = "Last turn ignored: no window under the pointer"
			onActivity(false)
			reply(["event": "blocked", "reason": "no window under the pointer"])
			return
		}
		guard isAllowed(owner) else {
			lastTurnInfo = "Last turn ignored: pointer over \(owner.name)"
			onActivity(false)
			reply(["event": "blocked", "reason": "pointer is not over UAD Console", "app": owner.name, "bundle": owner.bundle])
			return
		}
		lastTurnInfo = "Last turn: \(owner.name) ✓"
		// a click into an inactive app only activates it, so bring Console to the front first
		if NSWorkspace.shared.frontmostApplication?.processIdentifier != pid_t(owner.pid),
			let target = NSRunningApplication(processIdentifier: pid_t(owner.pid))
		{
			if #available(macOS 14.0, *) {
				target.activate()
			} else {
				target.activate(options: [])
			}
			usleep(150_000)
		}
		postMouse(.leftMouseDown, at: p, flags: flags)
		gesture = Gesture(start: p, anchor: p, y: Double(p.y), flags: flags, app: owner.name)
		onActivity(true)
		reply(["event": "grab", "app": owner.name, "bundle": owner.bundle, "x": Double(p.x), "y": Double(p.y)])
	}
	guard var g = gesture else { return }

	let px = steps * (fine ? settings.finePixelsPerStep : settings.pixelsPerStep)
	// long turns: let go and grab again at the start point before the pointer runs off the screen
	if abs((g.y - px) - Double(g.anchor.y)) > settings.maxTravel {
		postMouse(.leftMouseUp, at: CGPoint(x: g.anchor.x, y: g.y.rounded()), flags: g.flags)
		CGWarpMouseCursorPosition(g.start)
		CGAssociateMouseAndMouseCursorPosition(1)
		postMouse(.leftMouseDown, at: g.start, flags: g.flags)
		g.anchor = g.start
		g.y = Double(g.start.y)
	}
	let oldY = g.y.rounded()
	g.y -= px  // dragging up = increasing
	let newY = g.y.rounded()
	g.steps += steps
	gesture = g
	lastTurnInfo = "Last turn: \(g.app) ✓ (\(signed(g.steps)), \(newY > Double(g.anchor.y) ? "down" : "up") \(Int(abs(newY - Double(g.anchor.y)))) px)"
	onActivity(true)
	if newY != oldY {
		postMouse(.leftMouseDragged, at: CGPoint(x: g.anchor.x, y: newY), flags: g.flags, deltaY: Int64(newY - oldY))
	}
	scheduleRelease()
}

// ================================================================ local server (Companion connects here)

final class Client {
	let conn: NWConnection
	var buffer = Data()
	init(_ conn: NWConnection) { self.conn = conn }

	func send(_ obj: [String: Any]) {
		guard var data = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return }
		data.append(0x0A)
		conn.send(content: data, completion: .contentProcessed { _ in })
	}
}

final class Server {
	private var listener: NWListener?
	private(set) var clients: [ObjectIdentifier: Client] = [:]
	var onChange: () -> Void = {}
	var lastError: String? = nil

	func start() {
		let params = NWParameters.tcp
		params.acceptLocalOnly = true
		params.allowLocalEndpointReuse = true
		guard let port = NWEndpoint.Port(rawValue: listenPort) else { return }
		// bind to 127.0.0.1 only: nothing outside this Mac can reach it
		params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: port)
		guard let l = try? NWListener(using: params) else {
			lastError = "cannot listen on port \(listenPort)"
			onChange()
			return
		}
		listener = l
		l.stateUpdateHandler = { [weak self] state in
			guard let self = self else { return }
			switch state {
			case .failed(let err):
				self.lastError = "port \(listenPort): \(err.localizedDescription)"
				self.onChange()
				// try again later (e.g. the port was still in use by an old instance)
				DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.listener?.cancel(); self.start() }
			case .ready:
				self.lastError = nil
				self.onChange()
			default:
				break
			}
		}
		l.newConnectionHandler = { [weak self] conn in self?.accept(conn) }
		l.start(queue: .main)
	}

	private func accept(_ conn: NWConnection) {
		let client = Client(conn)
		let id = ObjectIdentifier(client)
		clients[id] = client
		conn.stateUpdateHandler = { [weak self] state in
			switch state {
			case .ready:
				client.send(statusMessage("ready"))
				self?.onChange()
			case .failed, .cancelled:
				self?.drop(id)
			default:
				break
			}
		}
		conn.start(queue: .main)
		receive(client, id)
	}

	private func drop(_ id: ObjectIdentifier) {
		guard let c = clients.removeValue(forKey: id) else { return }
		c.conn.stateUpdateHandler = nil  // breaks the handler → client → connection cycle
		c.conn.cancel()
		if clients.isEmpty { releaseDrag() }  // never leave the mouse button held down
		onChange()
	}

	private func receive(_ client: Client, _ id: ObjectIdentifier) {
		client.conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
			guard let self = self else { return }
			if let data = data, !data.isEmpty {
				client.buffer.append(data)
				if client.buffer.count > 1_000_000 { client.buffer.removeAll() }
				while let nl = client.buffer.firstIndex(of: 0x0A) {
					let lineData = client.buffer.subdata(in: client.buffer.startIndex..<nl)
					client.buffer.removeSubrange(client.buffer.startIndex...nl)
					if let line = String(data: lineData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
						!line.isEmpty
					{
						handle(line, reply: client.send)
					}
				}
			}
			if isComplete || error != nil {
				self.drop(id)
				return
			}
			self.receive(client, id)
		}
	}

	func broadcast(_ obj: [String: Any]) {
		for c in clients.values { c.send(obj) }
	}
}

func statusMessage(_ event: String) -> [String: Any] {
	return ["event": event, "trusted": isTrusted(prompt: false), "enabled": enabled, "app": appName]
}

func handle(_ line: String, reply: Reply) {
	if line.hasPrefix("config ") {
		applyConfig(String(line.dropFirst("config ".count)))
		return
	}
	let parts = line.split(separator: " ").map(String.init)
	guard let cmd = parts.first else { return }
	switch cmd {
	case "turn":
		let steps = parts.count > 1 ? (Double(parts[1]) ?? 0) : 0
		let fine = parts.count > 2 && parts[2] == "fine"
		turn(steps: steps, fine: fine, reply: reply)
	case "release":
		releaseDrag()
	case "where":
		let p = pointer()
		let o = ownerOfWindow(at: p)
		reply([
			"event": "where", "app": o?.name ?? "", "bundle": o?.bundle ?? "",
			"allowed": o.map(isAllowed) ?? false, "x": Double(p.x), "y": Double(p.y),
		])
	case "ping":
		reply(statusMessage("pong"))
	default:
		reply(["event": "error", "code": "command", "message": "unknown command \(cmd)"])
	}
}

// ================================================================ launch at login

enum LoginItem {
	static var agentURL: URL {
		let id = Bundle.main.bundleIdentifier ?? "local.uad-hover-turn"
		return FileManager.default.homeDirectoryForCurrentUser
			.appendingPathComponent("Library/LaunchAgents/\(id).plist")
	}

	static var isEnabled: Bool {
		if #available(macOS 13.0, *) {
			let st = SMAppService.mainApp.status
			return st == .enabled || st == .requiresApproval
		}
		return FileManager.default.fileExists(atPath: agentURL.path)
	}

	static var needsApproval: Bool {
		if #available(macOS 13.0, *) { return SMAppService.mainApp.status == .requiresApproval }
		return false
	}

	/// - Returns: an error message, or nil on success
	static func set(_ on: Bool) -> String? {
		if #available(macOS 13.0, *) {
			do {
				if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
				return nil
			} catch {
				return error.localizedDescription
			}
		}
		// macOS 11/12: a LaunchAgent in the user's library
		do {
			if on {
				guard let exe = Bundle.main.executablePath else { return "executable not found" }
				let plist: [String: Any] = [
					"Label": Bundle.main.bundleIdentifier ?? "local.uad-hover-turn",
					"ProgramArguments": [exe],
					"RunAtLoad": true,
					"ProcessType": "Interactive",
				]
				let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
				try FileManager.default.createDirectory(
					at: agentURL.deletingLastPathComponent(), withIntermediateDirectories: true)
				try data.write(to: agentURL)
			} else if FileManager.default.fileExists(atPath: agentURL.path) {
				try FileManager.default.removeItem(at: agentURL)
			}
			return nil
		} catch {
			return error.localizedDescription
		}
	}
}

// ================================================================ menu bar UI

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
	let server = Server()
	var statusItem: NSStatusItem!
	let menu = NSMenu()
	var lastTrusted = false
	var busy = false
	var trustTimer: Timer?

	let headerItem = NSMenuItem(title: appName, action: nil, keyEquivalent: "")
	let connectionItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")
	let pointerItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")
	let permissionItem = NSMenuItem(title: "", action: #selector(AppDelegate.permissionClicked), keyEquivalent: "")
	let enabledItem = NSMenuItem(title: "Enabled", action: #selector(AppDelegate.toggleEnabled), keyEquivalent: "")
	let loginItem = NSMenuItem(title: "Launch at Login", action: #selector(AppDelegate.toggleLogin), keyEquivalent: "")
	let quitItem = NSMenuItem(title: "Quit \(appName)", action: #selector(AppDelegate.quit), keyEquivalent: "q")
	let windowItem = NSMenuItem(title: "Open Window…", action: #selector(AppDelegate.showWindow), keyEquivalent: ",")
	let relaunchItem = NSMenuItem(title: "Relaunch", action: #selector(AppDelegate.relaunchClicked), keyEquivalent: "r")
	let winRelaunchButton = NSButton(title: "Relaunch", target: nil, action: nil)

	// settings window: same controls as the menu, for when the menu bar icon is hidden
	var window: NSWindow?
	let winConnection = NSTextField(labelWithString: "")
	let winPermission = NSTextField(labelWithString: "")
	let winLastTurn = NSTextField(labelWithString: "")
	let winPermissionButton = NSButton(title: "Allow Accessibility…", target: nil, action: nil)
	let winEnabled = NSButton(checkboxWithTitle: "Enabled", target: nil, action: nil)
	let winLogin = NSButton(checkboxWithTitle: "Launch at Login", target: nil, action: nil)

	func applicationDidFinishLaunching(_ notification: Notification) {
		statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
		statusItem.autosaveName = "UADHoverTurnStatusItem"
		statusItem.isVisible = true
		headerItem.isEnabled = false
		connectionItem.isEnabled = false
		pointerItem.isEnabled = false
		for item in [permissionItem, enabledItem, loginItem, quitItem, windowItem, relaunchItem] { item.target = self }
		menu.addItem(headerItem)
		menu.addItem(connectionItem)
		menu.addItem(pointerItem)
		menu.addItem(.separator())
		menu.addItem(permissionItem)
		menu.addItem(enabledItem)
		menu.addItem(loginItem)
		menu.addItem(.separator())
		menu.addItem(windowItem)
		menu.addItem(relaunchItem)
		menu.addItem(quitItem)
		menu.delegate = self
		statusItem.menu = menu

		onActivity = { [weak self] active in
			self?.busy = active
			self?.refresh()
		}
		server.onChange = { [weak self] in self?.refresh() }
		// opening the app a second time (e.g. with "open -n") asks this instance to show its window
		DistributedNotificationCenter.default().addObserver(
			self, selector: #selector(AppDelegate.showWindow), name: showWindowNotification, object: nil)
		server.start()

		// ask for the permission once at first start; afterwards only show it in the menu
		lastTrusted = isTrusted(prompt: !UserDefaults.standard.bool(forKey: "askedForPermission"))
		UserDefaults.standard.set(true, forKey: "askedForPermission")
		// notice when the user grants or revokes the permission in System Settings
		trustTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
			guard let self = self else { return }
			let t = isTrusted(prompt: false)
			if t != self.lastTrusted {
				self.lastTrusted = t
				self.server.broadcast(statusMessage("ready"))
				self.refresh()
			}
		}
		refresh()

		// first start: show the window, so the app is easy to find even if the menu bar icon is hidden
		if !UserDefaults.standard.bool(forKey: "shownWindowOnce") {
			UserDefaults.standard.set(true, forKey: "shownWindowOnce")
			showWindow()
		}
	}

	func applicationDidBecomeActive(_ notification: Notification) {
		lastTrusted = isTrusted(prompt: false)
		refresh()
	}

	// opening the app again (Finder, Spotlight, Launchpad) while it runs: show the window
	func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
		showWindow()
		return true
	}

	@objc func showWindow() {
		if window == nil { window = makeWindow() }
		lastTrusted = isTrusted(prompt: false)
		refresh()
		if #available(macOS 14.0, *) {
			NSApp.activate()
		} else {
			NSApp.activate(ignoringOtherApps: true)
		}
		window?.makeKeyAndOrderFront(nil)
	}

	func makeWindow() -> NSWindow {
		let w = NSWindow(
			contentRect: NSRect(x: 0, y: 0, width: 440, height: 320),
			styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
		w.title = appName
		w.isReleasedWhenClosed = false

		let icon = NSImageView(image: NSApp.applicationIconImage)
		icon.imageScaling = .scaleProportionallyUpOrDown
		icon.translatesAutoresizingMaskIntoConstraints = false
		icon.widthAnchor.constraint(equalToConstant: 64).isActive = true
		icon.heightAnchor.constraint(equalToConstant: 64).isActive = true

		let title = NSTextField(labelWithString: appName)
		title.font = NSFont.boldSystemFont(ofSize: 15)
		let titleStack = NSStackView(views: [title, winConnection])
		titleStack.orientation = .vertical
		titleStack.alignment = .leading
		titleStack.spacing = 4
		let header = NSStackView(views: [icon, titleStack])
		header.orientation = .horizontal
		header.alignment = .centerY
		header.spacing = 14

		winPermissionButton.target = self
		winPermissionButton.action = #selector(AppDelegate.permissionClicked)
		winEnabled.target = self
		winEnabled.action = #selector(AppDelegate.toggleEnabled)
		winLogin.target = self
		winLogin.action = #selector(AppDelegate.toggleLogin)
		winRelaunchButton.target = self
		winRelaunchButton.action = #selector(AppDelegate.relaunchClicked)
		let permissionRow = NSStackView(views: [winPermission, winPermissionButton, winRelaunchButton])
		permissionRow.orientation = .horizontal
		permissionRow.spacing = 10

		winLastTurn.textColor = .secondaryLabelColor
		let hint = NSTextField(
			wrappingLabelWithString:
				"Allowed in System Settings but still shown as missing? Click Relaunch. If that doesn't help, select "
				+ "UAD Hover & Turn in the Accessibility list, remove it with −, then click Allow Accessibility again.\n\n"
				+ "The dial icon in the menu bar has the same controls. If you can't see it: on a MacBook with a notch, "
				+ "icons behind the notch are hidden when the menu bar is full (quit or hide other menu bar apps), and "
				+ "on newer macOS check System Settings → Menu Bar. Open this window any time by opening the app again.")
		hint.textColor = .secondaryLabelColor
		hint.font = NSFont.systemFont(ofSize: NSFont.smallSystemFontSize)
		hint.preferredMaxLayoutWidth = 400

		let quitButton = NSButton(title: "Quit \(appName)", target: self, action: #selector(AppDelegate.quit))
		let closeButton = NSButton(title: "Close", target: w, action: #selector(NSWindow.performClose(_:)))
		closeButton.keyEquivalent = "\r"
		let buttons = NSStackView(views: [quitButton, closeButton])
		buttons.orientation = .horizontal
		buttons.spacing = 10

		let stack = NSStackView(views: [header, permissionRow, winEnabled, winLogin, winLastTurn, hint, buttons])
		stack.orientation = .vertical
		stack.alignment = .leading
		stack.spacing = 12
		stack.edgeInsets = NSEdgeInsets(top: 20, left: 20, bottom: 20, right: 20)
		stack.translatesAutoresizingMaskIntoConstraints = false

		let content = NSView()
		content.addSubview(stack)
		NSLayoutConstraint.activate([
			stack.leadingAnchor.constraint(equalTo: content.leadingAnchor),
			stack.trailingAnchor.constraint(equalTo: content.trailingAnchor),
			stack.topAnchor.constraint(equalTo: content.topAnchor),
			stack.bottomAnchor.constraint(equalTo: content.bottomAnchor),
			content.widthAnchor.constraint(equalToConstant: 440),
		])
		w.contentView = content
		w.center()
		return w
	}

	func applicationWillTerminate(_ notification: Notification) {
		releaseDrag()
	}

	func refresh() {
		let trusted = lastTrusted
		let n = server.clients.count
		let symbol: String
		if !trusted || server.lastError != nil {
			symbol = "exclamationmark.triangle"
		} else if !enabled {
			symbol = "dial.min"
		} else {
			symbol = busy ? "dial.max.fill" : "dial.max"
		}
		if let button = statusItem.button {
			if let img = NSImage(systemSymbolName: symbol, accessibilityDescription: appName) {
				img.isTemplate = true
				button.image = img
				button.title = ""
			} else {
				button.image = nil
				button.title = "⟲"
			}
			button.appearsDisabled = !enabled
			button.toolTip = "\(appName) — \(n == 0 ? "waiting for Companion" : "Companion connected")"
		}
		if let err = server.lastError {
			connectionItem.title = "⚠︎ \(err)"
		} else {
			connectionItem.title =
				n == 0
				? "Waiting for Companion (port \(listenPort))"
				: "Companion connected\(n > 1 ? " (\(n))" : "")"
		}
		permissionItem.title =
			trusted ? "Accessibility: allowed" : "Allow Accessibility… (required)"
		permissionItem.state = trusted ? .on : .off
		pointerItem.title = lastTurnInfo
		enabledItem.state = enabled ? .on : .off
		loginItem.state = LoginItem.isEnabled ? .on : .off
		loginItem.title = LoginItem.needsApproval ? "Launch at Login (approve in System Settings)" : "Launch at Login"

		winConnection.stringValue = connectionItem.title
		winPermission.stringValue = trusted ? "Accessibility: allowed ✓" : "Accessibility: not allowed yet (required)"
		winPermissionButton.isHidden = trusted
		winRelaunchButton.isHidden = trusted
		winEnabled.state = enabled ? .on : .off
		winLogin.state = loginItem.state
		winLogin.title = loginItem.title
		winLastTurn.stringValue = lastTurnInfo
	}

	func menuWillOpen(_ menu: NSMenu) {
		lastTrusted = isTrusted(prompt: false)
		refresh()
	}

	@objc func permissionClicked() {
		if !isTrusted(prompt: true) { openAccessibilitySettings() }
		refresh()
	}

	@objc func toggleEnabled() {
		enabled.toggle()
		UserDefaults.standard.set(enabled, forKey: "enabled")
		if !enabled { releaseDrag() }
		server.broadcast(statusMessage("ready"))
		refresh()
	}

	@objc func toggleLogin() {
		let want = !LoginItem.isEnabled
		if let err = LoginItem.set(want) {
			let alert = NSAlert()
			alert.messageText = "Launch at Login could not be changed"
			alert.informativeText =
				"\(err)\n\nMove the app to the Applications folder and try again, or add it under System Settings → General → Login Items."
			alert.runModal()
		}
		if #available(macOS 13.0, *), LoginItem.needsApproval {
			SMAppService.openSystemSettingsLoginItems()
		}
		refresh()
	}

	@objc func quit() {
		releaseDrag()
		NSApp.terminate(nil)
	}

	@objc func relaunchClicked() {
		relaunch()
	}
}

// ================================================================ start

// only one instance (a second one could not open the port anyway): ask the running one to show its window
if let id = Bundle.main.bundleIdentifier,
	NSRunningApplication.runningApplications(withBundleIdentifier: id).filter({ $0 != NSRunningApplication.current }).count > 0
{
	DistributedNotificationCenter.default().postNotificationName(
		showWindowNotification, object: nil, userInfo: nil, deliverImmediately: true)
	exit(0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
