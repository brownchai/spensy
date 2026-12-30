// The Mac app: starts Spensy's server, opens it in the browser, and stops it again on Quit.
import AppKit

final class Host: NSObject, NSApplicationDelegate {
    let port = ProcessInfo.processInfo.environment["SPENSY_PORT"] ?? "4830"
    lazy var url = URL(string: "http://127.0.0.1:\(port)")!
    var server: Process?
    var quitting = false

    func applicationDidFinishLaunching(_: Notification) {
        let bar = NSMenu(), item = NSMenuItem(), menu = NSMenu()
        menu.addItem(withTitle: "Open Spensy in Browser", action: #selector(show), keyEquivalent: "o").target = self
        menu.addItem(withTitle: "Show Data Folder", action: #selector(showData), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Spensy", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.submenu = menu; bar.addItem(item); NSApp.mainMenu = bar
        // It may already run, started from Terminal. Then this only opens it.
        check { running in running ? self.show() : self.start() }
    }
    func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows _: Bool) -> Bool { show(); return false }
    func applicationWillTerminate(_: Notification) {
        quitting = true
        guard let server, server.isRunning else { return }
        server.terminate()
        let limit = Date().addingTimeInterval(3)
        while server.isRunning && Date() < limit { usleep(50_000) }
        // Open browser tabs can hold a connection. Every change is already on the disk.
        if server.isRunning { kill(server.processIdentifier, SIGKILL) }
    }

    var dataFolder: URL {
        if let dir = ProcessInfo.processInfo.environment["SPENSY_DATA_DIR"] { return URL(fileURLWithPath: dir) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Spensy")
    }
    @objc func show() { if ProcessInfo.processInfo.environment["SPENSY_NO_BROWSER"] == nil { NSWorkspace.shared.open(url) } }
    @objc func showData() { NSWorkspace.shared.open(dataFolder) }

    func start() {
        let resources = Bundle.main.resourceURL!, app = resources.appendingPathComponent("app")
        let log = dataFolder.appendingPathComponent("server.log")
        try? FileManager.default.createDirectory(at: dataFolder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        FileManager.default.createFile(atPath: log.path, contents: nil, attributes: [.posixPermissions: 0o600])
        let p = Process()
        p.executableURL = resources.appendingPathComponent("node")
        p.arguments = [app.appendingPathComponent("server/index.ts").path]
        p.currentDirectoryURL = app
        if let out = try? FileHandle(forWritingTo: log) { p.standardOutput = out; p.standardError = out }
        p.terminationHandler = { _ in DispatchQueue.main.async { if !self.quitting { self.fail(log) } } }
        do { try p.run() } catch { return fail(log) }
        server = p
        wait(300)
    }
    func wait(_ tries: Int) {
        check { running in
            if running { return self.show() }
            guard tries > 0 else { return self.fail(self.dataFolder.appendingPathComponent("server.log")) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.wait(tries - 1) }
        }
    }
    func check(_ done: @escaping (Bool) -> Void) {
        var ask = URLRequest(url: url.appendingPathComponent("api/health")); ask.timeoutInterval = 2
        URLSession.shared.dataTask(with: ask) { data, _, _ in
            let said = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            DispatchQueue.main.async { done(said.contains("\"spensy\"")) }
        }.resume()
    }
    func fail(_ log: URL) {
        if quitting { return }
        quitting = true
        let said = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        let alert = NSAlert()
        alert.messageText = "Spensy could not start"
        alert.informativeText = said.isEmpty ? "Nothing in your records was changed." : String(said.suffix(600))
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
        NSApp.terminate(nil)
    }
}
let host = Host()
NSApplication.shared.delegate = host
NSApplication.shared.setActivationPolicy(.regular)
NSApplication.shared.run()
