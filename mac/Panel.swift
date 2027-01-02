import ServiceManagement
import SwiftUI

extension Color {
    static let signal = Color(red: 1, green: 0.416, blue: 0.239)  // --signal in tokens.css
    static let signalText = Color(nsColor: NSColor(name: nil) { look in  // readable on either background
        look.bestMatch(from: [.aqua, .darkAqua]) == .aqua
            ? NSColor(red: 0.698, green: 0.227, blue: 0.051, alpha: 1)
            : NSColor(red: 1, green: 0.478, blue: 0.322, alpha: 1)
    })
}

struct Panel: View {
    @Bindable var buds: Buds
    @State private var open = false
    @AppStorage("animate") private var animate = false
    @AppStorage("single") private var single = false
    @AppStorage("stage") private var stage = true
    @AppStorage("menuBar") private var menuBar = true
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            header.zIndex(1)
            if buds.connected {
                // Only while the panel is open, so it opens with the animation and costs nothing later.
                if stage, let look = buds.look {
                    Group { if open { Stage(buds: buds, look: look) } else { Color.clear } }
                        .frame(height: 180)
                        // Edge to edge and up behind the name, so rising buds have room.
                        .padding(EdgeInsets(top: -40, leading: -16, bottom: -6, trailing: -16))
                }
                if !single {
                    VStack(spacing: 10) {
                        Lane(name: "Left", buds: buds, part: .left)
                        Lane(name: "Right", buds: buds, part: .right)
                        if buds.battery[.box] != nil { Lane(name: "Case", buds: buds, part: .box) }
                    }
                }
                if !buds.levels.isEmpty { NoiseControl(buds: buds) }
                if !buds.features.isEmpty { switches }
                if let note = buds.note {
                    Text(note).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .padding(16)
        .frame(width: 304)
        .onAppear {
            open = true
            buds.refresh()
        }
        .onDisappear { open = false }
    }

    private var header: some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 2) {
                Text(buds.name ?? "No earbuds").font(.headline).lineLimit(1)
                if !buds.connected {
                    Text(buds.name == nil ? "Pair them in Bluetooth settings" : "Not connected")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if single, buds.connected, let level = buds.lowest { percentage(level) }
            Menu {
                Toggle("Show percentage", isOn: $menuBar)
                Toggle("Single percentage", isOn: $single)
                Toggle("3D earbuds", isOn: $stage)
                if stage, let colors = buds.look?.colors, colors.count > 1 {
                    Picker("Colour", selection: $buds.color) {
                        ForEach(colors, id: \.id) { Text($0.name) }
                    }
                    .pickerStyle(.menu)
                }
                if stage, still { Toggle("Play 3D animation", isOn: $animate) }
                Divider()
                LoginToggle()
                Divider()
                Button("Quit Earshot") {
                    buds.stop()
                    NSApp.terminate(nil)
                }
            } label: {
                Image(systemName: "ellipsis").frame(width: 24, height: 24).contentShape(.rect)
            }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
            .foregroundStyle(.secondary)
            .accessibilityLabel("More")
        }
    }

    /// The lower earbud, in place of a scale for each. The rest shows on hover.
    private func percentage(_ level: Int) -> some View {
        let charging = buds.isCharging(.left) || buds.isCharging(.right)
        let all = [("Left", Buds.Part.left), ("Right", .right), ("Case", .box)]
            .compactMap { name, part in buds.battery[part].map { "\(name) \($0.level)%" } }
            .joined(separator: ", ")
        return HStack(spacing: 3) {
            if charging { Image(systemName: "bolt.fill").font(.system(size: 9)).foregroundStyle(.green) }
            Text("\(level)%").font(.headline).monospacedDigit()
                .foregroundStyle(level <= 20 && !charging ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
        }
        .help(all)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Battery")
        .accessibilityValue(all + (charging ? ", charging" : ""))
    }

    private var switches: some View {
        LazyVGrid(columns: [GridItem(spacing: 8), GridItem()], spacing: 8) {
            ForEach(buds.features, id: \.self) { feature in
                let on = buds.switches[feature] == true
                Button { buds.toggle(feature) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: feature.symbol)
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(on ? AnyShapeStyle(.black) : AnyShapeStyle(.secondary))
                            .frame(width: 26, height: 26)
                            .background(on ? AnyShapeStyle(Color.signal) : AnyShapeStyle(.quaternary), in: .circle)
                        Text(feature.label).font(.system(size: 12, weight: .medium)).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .padding(8)
                    .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isToggle, .isSelected] : .isToggle)
            }
        }
    }
}

/// The battery scale of the other Earshot apps: a tick for every 4%, the last one taller.
struct Lane: View {
    let name: String
    let buds: Buds
    let part: Buds.Part
    private let ticks = 26

    var body: some View {
        let level = buds.battery[part]?.level
        let charging = buds.isCharging(part)
        let low = (level ?? 100) <= 20 && !charging
        let last = level.map { $0 > 0 ? Int((Double($0) / 100 * Double(ticks - 1)).rounded()) : -1 } ?? -1
        let tint: Color = charging ? .green : low ? .red : part == .box ? .secondary : .signal
        HStack(spacing: 0) {
            Text(name).foregroundStyle(.secondary).frame(width: 42, alignment: .leading)
            HStack(spacing: 0) {
                ForEach(0..<ticks, id: \.self) { tick in
                    Capsule()
                        .fill(tick <= last ? AnyShapeStyle(tint) : AnyShapeStyle(.quaternary))
                        .frame(width: 2, height: tick == last ? 20 : 13)
                    if tick < ticks - 1 { Spacer(minLength: 0) }
                }
            }
            .frame(height: 20)
            Image(systemName: "bolt.fill").font(.system(size: 9)).foregroundStyle(.green)
                .opacity(charging ? 1 : 0).frame(width: 18)
            Text(level.map { "\($0)%" } ?? "–").fontWeight(.semibold).monospacedDigit()
                .frame(width: 38, alignment: .trailing)
        }
        .font(.system(size: 12))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityValue(level.map { "\($0)%\(charging ? ", charging" : "")" } ?? "Unknown")
    }
}

struct NoiseControl: View {
    let buds: Buds
    @Namespace private var thumb
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let cancels = buds.mode?.cancels == true
        VStack(spacing: 8) {
            HStack(spacing: 0) {
                segment("Cancelling", "ear.badge.waveform", cancels) { buds.set(buds.lastLevel) }
                segment("Transparent", "ear", buds.mode == .transparency) { buds.set(.transparency) }
                segment("Off", "nosign", buds.mode == .off, fill: AnyShapeStyle(.quaternary), ink: AnyShapeStyle(.primary)) { buds.set(.off) }
            }
            .padding(3)
            .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 14))
            // Always there, so the panel doesn't jump. Picking a level turns cancelling on.
            if buds.levels.count > 1 {
                HStack(spacing: 4) {
                    ForEach(buds.levels, id: \.self) { level in
                        let on = buds.mode == level
                        Button { buds.set(level) } label: {
                            Text(level.label)
                                .font(.system(size: 11, weight: on ? .semibold : .regular))
                                .foregroundStyle(on ? AnyShapeStyle(Color.signalText) : AnyShapeStyle(.secondary))
                                .frame(maxWidth: .infinity, minHeight: 24)
                                .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
            }
        }
        .animation(still ? nil : .snappy(duration: 0.25), value: buds.mode)
    }

    private func segment(_ label: String, _ symbol: String, _ on: Bool, fill: AnyShapeStyle = AnyShapeStyle(Color.signal),
                         ink: AnyShapeStyle = AnyShapeStyle(.black), action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: symbol).font(.system(size: 15)).frame(height: 18)
                Text(label).font(.system(size: 11, weight: .medium))
            }
            .foregroundStyle(on ? ink : AnyShapeStyle(.secondary))
            .frame(maxWidth: .infinity, minHeight: 50)
            .background {
                if on { RoundedRectangle(cornerRadius: 11).fill(fill).matchedGeometryEffect(id: "thumb", in: thumb) }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

struct LoginToggle: View {
    @State private var on = SMAppService.mainApp.status == .enabled

    var body: some View {
        Toggle("Open at login", isOn: Binding(get: { on }, set: { wanted in
            if wanted { try? SMAppService.mainApp.register() } else { try? SMAppService.mainApp.unregister() }
            on = SMAppService.mainApp.status == .enabled
        }))
    }
}
