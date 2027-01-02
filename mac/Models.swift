import Foundation

enum Mode: String {
    case off = "OFF", transparency = "TRANSPARENCY"
    case mild = "ANC_MILD", moderate = "ANC_MODERATE", max = "ANC_MAX", smart = "ANC_SMART"
    case adaptive = "ANC_ADAPTIVE"

    static let levels: [Mode] = [.mild, .moderate, .max, .smart, .adaptive]
    var cancels: Bool { rawValue.hasPrefix("ANC_") }
    var label: String { rawValue.replacingOccurrences(of: "ANC_", with: "").capitalized }
}

/// The switches in the panel, by the names models.py uses.
enum Feature: String, CaseIterable {
    case gameMode, spatialAudio, bassBoost, windNoise, voiceEnhancement, inEar

    var code: UInt8 {
        switch self {
        case .inEar: 0x04
        case .gameMode: 0x06
        case .voiceEnhancement: 0x09
        case .windNoise: 0x1A
        case .spatialAudio: 0x1B
        case .bassBoost: 0x1D
        }
    }
    var label: String {
        switch self {
        case .inEar: "Auto pause"
        case .gameMode: "Game mode"
        case .voiceEnhancement: "Voice boost"
        case .windNoise: "Wind noise"
        case .spatialAudio: "Surround"
        case .bassBoost: "Bass boost"
        }
    }
    var symbol: String {
        switch self {
        case .inEar: "playpause.fill"
        case .gameMode: "gamecontroller.fill"
        case .voiceEnhancement: "waveform"
        case .windNoise: "wind"
        case .spatialAudio: "dot.radiowaves.left.and.right"
        case .bassBoost: "speaker.wave.3.fill"
        }
    }
}

/// How a model looks in 3D. The scene is JSON for buds3d.js.
struct Look: Decodable, Equatable {
    struct Color: Decodable, Equatable { let id, name: String }
    let id, match, scene: String
    let products: [String]
    let colors: [Color]
}

/// What models.py, features.py and models/models.json know. build.sh writes it to models.json.
struct Models: Decodable {
    struct Noise: Decodable {
        let write: [String: Int]
        let read: [String: String]
    }
    let noise: [String: Noise]
    let features: [String: [String]]
    let realmeNoise: [String: Int]
    let patterns: [String: String]
    let looks: [Look]

    static func load(_ url: URL) throws -> Models {
        try JSONDecoder().decode(Models.self, from: Data(contentsOf: url))
    }

    private func matches(_ name: String, _ regex: String) -> Bool {
        name.range(of: regex, options: [.regularExpression, .caseInsensitive]) != nil
    }

    private func has(_ name: String, _ pattern: String) -> Bool { matches(name, patterns[pattern]!) }

    /// By name, or by product number for earbuds that someone has renamed, or else plain ones.
    func look(_ name: String, _ product: String?) -> Look? {
        looks.first { matches(name, $0.match) }
            ?? looks.first { $0.products.contains(product ?? "") }
            ?? looks.first { $0.id == "plain" }
    }

    func supports(_ name: String) -> Bool {
        has(name, "air7") || has(name, "brands") && has(name, "kinds")
    }

    func usesSerial(_ name: String) -> Bool { !has(name, "air7") && !has(name, "otherNoise") }

    /// Empty where the numbers aren't known: a wrong one could switch to any mode.
    func levels(_ name: String, _ product: String?) -> [Mode] {
        if let table = noise[product ?? ""] { return Mode.levels.filter { table.write[$0.rawValue] != nil } }
        if has(name, "otherNoise") { return [] }
        if has(name, "oneLevel") { return [.max] }
        return has(name, "noSmart") ? [.mild, .moderate, .max] : [.mild, .moderate, .max, .smart]
    }

    /// OPPO and OnePlus number their modes as bits in a mask; realme has fixed values.
    func mode(_ bits: Int, _ product: String?) -> Mode? {
        guard bits != 0 else { return nil }
        if let table = noise[product ?? ""] {
            return table.read[String(bits.trailingZeroBitCount)].flatMap(Mode.init)
        }
        return realmeNoise.first { $0.value == bits }.flatMap { Mode(rawValue: $0.key) }
    }

    func payload(_ mode: Mode, _ product: String?) -> [UInt8]? {
        let table = noise[product ?? ""]
        guard let value = table.map({ $0.write[mode.rawValue].map { 1 << $0 } }) ?? realmeNoise[mode.rawValue]
        else { return nil }
        return [1, 1, UInt8(value & 0xFF)] + (value > 0xFF ? [UInt8(value >> 8)] : [])
    }
}
