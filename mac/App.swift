import SwiftUI

@main
struct EarshotApp: App {
    @State private var buds: Buds
    @AppStorage("menuBar") private var percentage = true

    init() {
        let buds = Buds(models: try! .load(Bundle.main.url(forResource: "models", withExtension: "json")!))
        _buds = State(initialValue: buds)
        DispatchQueue.main.async { buds.start() }
    }

    var body: some Scene {
        MenuBarExtra {
            Panel(buds: buds)
        } label: {
            Image(systemName: "earbuds")
            if percentage, buds.connected, let level = buds.lowest { Text("\(level)%") }
        }
        .menuBarExtraStyle(.window)
    }
}
