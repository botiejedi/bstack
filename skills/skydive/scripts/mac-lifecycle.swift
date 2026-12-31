import AppKit
import Security
import Darwin

let bundleID = "com.openai.sky.dive"
let app = URL(fileURLWithPath: "/Applications/ChatGPT.app/Contents/Resources/Skydive.app")
let executable = app.appendingPathComponent("Contents/MacOS/Skydive").path
let receipt = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
    .appendingPathComponent(".mac-launch.json")

struct Token: Codable, Equatable {
    let pid: pid_t
    let seconds: UInt64
    let microseconds: UInt64
    let nonce: UUID
}

func reply(_ object: [String:Any]) -> Never {
    let data = try! JSONSerialization.data(withJSONObject: object)
    FileHandle.standardOutput.write(data)
    exit(0)
}
func fail(_ error: String) -> Never { reply(["error":error]) }

func start(_ pid: pid_t, nonce: UUID) -> Token? {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard pid > 1, proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
          info.pbi_uid == getuid(), info.pbi_start_tvsec != 0 else { return nil }
    return Token(pid: pid, seconds: info.pbi_start_tvsec,
                 microseconds: info.pbi_start_tvusec, nonce: nonce)
}
func running() -> [NSRunningApplication] {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
}
func exactApp(_ token: Token) -> NSRunningApplication? {
    guard let instance = NSRunningApplication(processIdentifier: token.pid),
          instance.bundleIdentifier == bundleID, !instance.isTerminated,
          instance.executableURL?.path == executable,
          start(token.pid, nonce: token.nonce) == token else { return nil }
    return instance
}
func gone(_ token: Token) -> Bool {
    if kill(token.pid, 0) == -1 && errno == ESRCH { return true }
    if let current = start(token.pid, nonce: token.nonce) { return current != token }
    return false
}
func tick() { RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1)) }

func verifyApp() {
    var code: SecStaticCode?
    var requirement: SecRequirement?
    let rule = "anchor apple generic and identifier \"com.openai.sky.dive\" and certificate leaf[subject.OU] = \"2DC432GLL2\""
    guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess,
          let code, SecRequirementCreateWithString(rule as CFString, [], &requirement) == errSecSuccess,
          let requirement, SecStaticCodeCheckValidity(code, [], requirement) == errSecSuccess,
          Bundle(url: app)?.object(forInfoDictionaryKey: "SkydiveSupportsBackgroundLaunch") as? Bool == true
    else { fail("signed_skydive_background_launch_unavailable") }
}

func quit(_ token: Token) -> Never {
    if !gone(token) {
        guard let instance = exactApp(token) else { fail("ownership_unconfirmed") }
        guard instance.terminate() || gone(token) else { fail("quit_refused") }
        for _ in 0..<45 {
            if gone(token) { break }
            tick()
        }
        guard gone(token) else { fail("quit_unconfirmed") }
    }
    try? FileManager.default.removeItem(at: receipt)
    reply(["closed": true])
}

func requireClosed() {
    guard running().isEmpty else { fail("existing_skydive_session") }
    // Also catch a copy starting up before Launch Services registers it.
    let probe = Process()
    probe.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
    probe.arguments = ["-x", "Skydive"]
    probe.standardOutput = FileHandle.nullDevice
    probe.standardError = FileHandle.nullDevice
    do { try probe.run() } catch { fail("process_check_failed") }
    probe.waitUntilExit()
    guard probe.terminationReason == .exit && probe.terminationStatus == 1 else {
        fail(probe.terminationStatus == 0 ? "existing_skydive_session" : "process_check_failed")
    }
}

func launch() -> Never {
    requireClosed()
    guard AXIsProcessTrusted() else { fail("accessibility_required") }
    verifyApp()
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/bin/sandbox-exec")
    // Restrict only this process tree. Never start a voice session or change TCC.
    task.arguments = ["-p", "(version 1)(allow default)(deny device-microphone)", executable]
    var env = ProcessInfo.processInfo.environment.filter {
        ["HOME","TMPDIR","USER","LOGNAME","LANG","__CF_USER_TEXT_ENCODING"].contains($0.key)
    }
    env["SKYDIVE_BACKGROUND_LAUNCH"] = "1"
    env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
    task.environment = env
    task.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
    task.standardInput = FileHandle.nullDevice
    task.standardOutput = FileHandle.nullDevice
    task.standardError = FileHandle.nullDevice
    requireClosed()
    do { try task.run() } catch { fail("launch_failed") }
    guard let token = start(task.processIdentifier, nonce: UUID()) else { fail("launch_unconfirmed") }
    // The child retains its process ID across exec.
    // Never adopt an app that was already open or launched independently.
    for _ in 0..<60 {
        if !task.isRunning { fail("launch_exited") }
        if exactApp(token) != nil { break }
        tick()
    }
    guard let instance = exactApp(token) else { fail("owned_launch_not_registered") }
    guard running().count == 1 else {
        _ = instance.terminate()
        fail("ambiguous_skydive_session")
    }
    do {
        let data = try JSONEncoder().encode(token)
        try data.write(to: receipt, options: .atomic)
        reply(["token": try JSONSerialization.jsonObject(with: data)])
    } catch {
        _ = instance.terminate()
        fail("ownership_receipt_unavailable")
    }
}

umask(0o077)
let fd = open(receipt.path + ".lock", O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0o600)
guard fd >= 0 && flock(fd, LOCK_EX | LOCK_NB) == 0 else { fail("lifecycle_busy") }
let action = CommandLine.arguments.dropFirst().first
if action == "open" { launch() }
guard let token = try? JSONDecoder().decode(Token.self, from: FileHandle.standardInput.readDataToEndOfFile()),
      let saved = try? JSONDecoder().decode(Token.self, from: Data(contentsOf: receipt)),
      saved == token else { fail("invalid_ownership_token") }
if action == "close" { quit(token) }
guard action == "check", exactApp(token) != nil, running().count == 1 else { fail("ownership_unconfirmed") }
reply(["valid":true])
