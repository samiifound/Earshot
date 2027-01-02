import Foundation
import IOBluetooth
import Observation

/// A message: AA | length | 00 00 | command (2) | sequence | payload length (2) | payload.
/// buds_protocol.py explains the whole language.
struct Frame: Equatable {
    let command: Int
    let payload: [UInt8]

    static func build(_ command: Int, _ payload: [UInt8] = [], sequence: UInt8 = 1) -> [UInt8] {
        [0xAA, UInt8(7 + payload.count), 0, 0, UInt8(command & 0xFF), UInt8(command >> 8), sequence,
         UInt8(payload.count), 0] + payload
    }

    /// Takes the complete messages out of the buffer and leaves an unfinished one in it.
    static func take(from buffer: inout [UInt8]) -> [Frame] {
        var frames: [Frame] = []
        var start = 0
        scan: while start < buffer.count {
            guard buffer[start] == 0xAA else { start += 1; continue }
            // From 128 up the length takes more bytes: 7 bits each, low bits first.
            var length = 0, shift = 0, at = start + 1
            while true {
                guard shift < 21 else { start += 1; continue scan }
                guard at < buffer.count else { break scan }
                let byte = buffer[at]
                length |= Int(byte & 0x7F) << shift
                shift += 7
                at += 1
                if byte < 0x80 { break }
            }
            guard at + length <= buffer.count else { break }
            if length >= 7 {
                let body = Array(buffer[at..<at + length])
                let size = Int(body[5]) | Int(body[6]) << 8
                frames.append(Frame(command: Int(body[2]) | Int(body[3]) << 8,
                                    payload: Array(body.dropFirst(7).prefix(size))))
            }
            start = at + length
        }
        buffer.removeFirst(min(start, buffer.count))
        return frames
    }
}

struct Battery: Equatable {
    var level: Int
    var charging = false
}

@Observable
final class Buds: NSObject, IOBluetoothRFCOMMChannelDelegate {
    enum Part: UInt8, CaseIterable { case left = 1, right, box }

    private(set) var name: String?
    private(set) var connected = false
    private(set) var battery: [Part: Battery] = [:]
    private(set) var docked: Set<Part> = []
    private(set) var mode: Mode?
    private(set) var switches: [Feature: Bool] = [:]
    private(set) var note: String?
    private(set) var lastLevel = Mode.max
    private(set) var look: Look?
    /// The buds only report a number for it that isn't known for most models, so the owner picks.
    var color = "" {
        didSet { if let look, color != oldValue { UserDefaults.standard.set(color, forKey: "color.\(look.id)") } }
    }

    @ObservationIgnored private let models: Models
    private var product: String?
    @ObservationIgnored private var before: Mode?  // to go back to if they refuse
    @ObservationIgnored private var device: IOBluetoothDevice?
    @ObservationIgnored private var channel: IOBluetoothRFCOMMChannel?
    @ObservationIgnored private var connecting = false
    @ObservationIgnored private var openedAt = Date.distantPast
    @ObservationIgnored private var buffer: [UInt8] = []
    @ObservationIgnored private var queue: [[UInt8]] = []
    @ObservationIgnored private var sequence: UInt8 = 0
    @ObservationIgnored private var timers: [Timer] = []

    private static let control: [UInt8] = [
        0x00, 0x00, 0x07, 0x9A, 0xD1, 0x02, 0x11, 0xE1, 0x9B, 0x23, 0x00, 0x02, 0x5B, 0x00, 0xA5, 0xA5,
    ]

    init(models: Models) {
        self.models = models
        super.init()
    }

    // What the panel shows

    var levels: [Mode] { mode == nil ? [] : models.levels(name ?? "", product) }

    var features: [Feature] {
        let listed = models.features[product ?? ""]
        return Feature.allCases.filter { switches[$0] != nil && listed?.contains($0.rawValue) ?? true }
    }

    /// The lower of the two: that one decides how long you can listen.
    var lowest: Int? { [Part.left, .right].compactMap { battery[$0]?.level }.min() }

    func isCharging(_ part: Part) -> Bool {
        guard let own = battery[part] else { return false }
        // Not all buds say it: one that isn't full charges while it is in a case with power.
        return own.charging || docked.contains(part) && battery[.box] != nil && own.level < 100
    }

    // Connection

    func start() {
        IOBluetoothDevice.register(forConnectNotifications: self, selector: #selector(arrived))
        connect()
        // .common, so both keep running while a menu is open
        let retry = Timer(timeInterval: 5, repeats: true) { [weak self] _ in self?.connect() }
        // Some buds take only one question at a time.
        let pump = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.sendNext() }
        pump.tolerance = 0.05
        timers = [retry, pump]
        timers.forEach { RunLoop.main.add($0, forMode: .common) }
    }

    func stop() { drop() }

    @objc private func arrived(_: IOBluetoothUserNotification, device _: IOBluetoothDevice) {
        // A channel opened inside this callback never finishes opening.
        DispatchQueue.main.async { self.connect() }
    }

    private func connect() {
        // IOBluetooth can run other callbacks while this waits for it, and two opens block each other.
        guard !connecting else { return }
        connecting = true
        defer { connecting = false }
        if let device, !device.isConnected() { drop() }
        if channel != nil {
            // An open can hang without ever answering.
            guard !connected, Date().timeIntervalSince(openedAt) > 8 else { return }
            drop()
        }
        let paired = (IOBluetoothDevice.pairedDevices() as? [IOBluetoothDevice]) ?? []
        let known = paired.filter { models.supports($0.name ?? "") }
        guard let found = known.first(where: { $0.isConnected() }) else {
            name = known.first?.name
            return
        }
        if found.name != name { product = nil }
        name = found.name
        device = found
        identify()

        var ids = [IOBluetoothSDPUUID(bytes: Self.control, length: 16)]
        if models.usesSerial(found.name ?? "") { ids.append(IOBluetoothSDPUUID(uuid16: 0x1101)) }
        var id: BluetoothRFCOMMChannelID = 0
        guard ids.contains(where: { found.getServiceRecord(for: $0)?.getRFCOMMChannelID(&id) == kIOReturnSuccess })
        else {
            found.performSDPQuery(nil)  // the next try has the answer
            return
        }
        openedAt = Date()
        var opening: IOBluetoothRFCOMMChannel?
        let status = found.openRFCOMMChannelAsync(&opening, withChannelID: id, delegate: self)
        channel = opening
        if status != kIOReturnSuccess { drop() }
    }

    private func identify() {
        let found = models.look(name ?? "", product)
        guard found != look, let found else { return }
        let picked = UserDefaults.standard.string(forKey: "color.\(found.id)")
        look = found
        color = (found.colors.first { $0.id == picked } ?? found.colors[0]).id
    }

    private func drop() {
        let old = channel
        channel = nil
        old?.setDelegate(nil)
        old?.close()
        connected = false
        buffer = []
        queue = []
        battery = [:]
        docked = []
        mode = nil
        switches = [:]
        note = nil
    }

    func rfcommChannelOpenComplete(_ opened: IOBluetoothRFCOMMChannel!, status: IOReturn) {
        guard status == kIOReturnSuccess else { return drop() }
        channel = opened
        ask(0x0100)
        ask(0x8500, [0x00, 0xB5, 0x50, 0xA0, 0x69])  // the same on every device
        ask(0x0103)
        refresh()
    }

    func rfcommChannelClosed(_: IOBluetoothRFCOMMChannel!) { drop() }

    // Messages

    private func ask(_ command: Int, _ payload: [UInt8] = []) {
        sequence = sequence % 255 + 1
        queue.append(Frame.build(command, payload, sequence: sequence))
    }

    private func sendNext() {
        guard let channel, channel.isOpen(), !queue.isEmpty else { return }
        let message = queue.removeFirst()
        // Has to stay in memory until it is sent; freed in the callback below.
        let bytes = UnsafeMutablePointer<UInt8>.allocate(capacity: message.count)
        bytes.initialize(from: message, count: message.count)
        if channel.writeAsync(bytes, length: UInt16(message.count), refcon: bytes) != kIOReturnSuccess {
            bytes.deallocate()
            drop()
        }
    }

    func rfcommChannelWriteComplete(_: IOBluetoothRFCOMMChannel!, refcon: UnsafeMutableRawPointer!, status _: IOReturn) {
        refcon?.deallocate()
    }

    func refresh() {
        guard channel?.isOpen() == true else { return connect() }
        ask(0x0106)
        ask(0x0109)
        ask(0x010C, [1, 1])
        askSwitches()
    }

    private func askSwitches() {
        let usual = Feature.allCases.filter { $0 != .bassBoost }.map(\.code)
        ask(0x010D, [UInt8(usual.count)] + usual)
        // Asked for apart: some buds hang up on a question they don't know.
        if models.features[product ?? ""]?.contains("bassBoost") == true {
            ask(0x010D, [1, Feature.bassBoost.code])
        }
    }

    func rfcommChannelData(_: IOBluetoothRFCOMMChannel!, data: UnsafeMutableRawPointer!, length: Int) {
        buffer += UnsafeRawBufferPointer(start: data, count: length)
        Frame.take(from: &buffer).forEach(handle)
    }

    func handle(_ frame: Frame) {
        connected = true  // an open channel isn't enough: something else may be listening on it
        let data = frame.payload
        let ok = data.first == 0
        switch frame.command {
        case 0x8103 where ok && data.count >= 4:
            let id = data[1...3].reversed().map { String(format: "%02X", $0) }.joined()
            if id != product {
                product = id
                identify()
                askSwitches()
                ask(0x010C, [1, 1])  // the number decides how the noise mode is read
            }
        case 0x8106 where ok: readBattery(data.dropFirst(2))
        case 0x8109 where ok: readPlaces(data.dropFirst(2))
        case 0x810C where ok: readNoise(data.dropFirst(), announced: false)
        case 0x810D where ok:
            for (code, value) in pairs(data.dropFirst(2)) {
                if let feature = Feature.allCases.first(where: { $0.code == code }) { switches[feature] = value != 0 }
            }
        case 0x8404:
            note = ok ? nil : "Put an earbud in to change noise control."
            if !ok { mode = before }
            ask(0x010C, [1, 1])  // they may choose another level themselves
        case 0x8403:
            note = ok ? nil : "Your earbuds didn't accept that."
            askSwitches()
        case 0x0204:  // sent by the buds on their own when something changes
            switch data.first {
            case 1: readBattery(data.dropFirst(2))
            case 2: readPlaces(data.dropFirst(2))
            case 3: readNoise(data.dropFirst(), announced: true)
            default: break
            }
        default: break
        }
    }

    private func pairs(_ data: ArraySlice<UInt8>) -> [(UInt8, UInt8)] {
        Array(zip(data, data.dropFirst())).enumerated().filter { $0.offset % 2 == 0 }.map(\.element)
    }

    private func readBattery(_ data: ArraySlice<UInt8>) {
        var found: [Part: Battery] = [:]
        for (part, value) in pairs(data) {
            let now = Battery(level: Int(value & 0x7F), charging: value & 0x80 != 0)
            guard now.level <= 100 else { continue }
            if part == 4 {  // a neckband
                found[.left] = now
                found[.right] = now
            } else if let part = Part(rawValue: part), part != .box || now.level > 0 {
                found[part] = now
            }
        }
        battery = found
    }

    private func readPlaces(_ data: ArraySlice<UInt8>) {
        for (part, place) in pairs(data) {
            guard let part = Part(rawValue: part), part != .box else { continue }
            if place & 1 == 0 { docked.insert(part) } else { docked.remove(part) }
        }
    }

    private func readNoise(_ data: ArraySlice<UInt8>, announced: Bool) {
        guard data.starts(with: [1, 1]) else { return }
        let bits = data.dropFirst(2).prefix(4).reversed().reduce(0) { $0 << 8 | Int($1) }
        guard let found = models.mode(bits, product) else { return }
        // On Smart they answer with the level it has picked, and then announce Smart itself.
        if !announced, mode == .smart, found.cancels { return }
        mode = found
        if found.cancels { lastLevel = found }
    }

    // Settings. The panel changes right away; the answer corrects it if the buds refuse.

    func set(_ wanted: Mode) {
        let wanted = wanted.cancels && !levels.contains(wanted) ? .max : wanted
        guard connected, let payload = models.payload(wanted, product) else { return }
        before = mode
        mode = wanted
        if wanted.cancels { lastLevel = wanted }
        ask(0x0404, payload)
    }

    func toggle(_ feature: Feature) {
        guard connected, let now = switches[feature] else { return }
        switches[feature] = !now
        ask(0x0403, [feature.code, now ? 0 : 1])
    }
}
