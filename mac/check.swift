import Foundation

/// Run by build.sh. The messages are real ones, from OnePlus Nord Buds 3 Pro.
@main
enum Check {
    static func main() throws {
        let models = try Models.load(URL(fileURLWithPath: CommandLine.arguments[1]))
        let buds = Buds(models: models)
        func receive(_ hex: String) {
            var bytes = stride(from: 0, to: hex.count, by: 2).map { at in
                UInt8(hex.dropFirst(at).prefix(2), radix: 16)!
            }
            Frame.take(from: &bytes).forEach(buds.handle)
            precondition(bytes.isEmpty)
        }
        receive("aa0b0000038101040000144406")  // product 064414
        receive("aa0f000006810108000003013202280300")
        precondition(buds.battery == [.left: Battery(level: 50), .right: Battery(level: 40)])
        precondition(buds.lowest == 40)
        receive("aa0b00000c8101040000010101")
        precondition(buds.mode == .off)
        precondition(buds.levels == [.mild, .moderate, .max, .smart])
        receive("aa1900000d8101120000080401060008000900110118001a011b00")
        receive("aa0b00000d8101040000011d00")
        precondition(buds.features == [.gameMode, .spatialAudio, .bassBoost, .inEar])
        precondition(buds.switches[.inEar] == true && buds.switches[.gameMode] == false)
        // Smart is announced; the answer to a question is the level it has picked
        func noise(_ command: Int, _ payload: [UInt8]) { buds.handle(Frame(command: command, payload: payload)) }
        noise(0x810C, [0, 1, 1, 0x40])
        precondition(buds.mode == .mild)
        noise(0x0204, [3, 1, 1, 0x80])
        noise(0x0204, [3, 4, 1, 0x40])
        noise(0x810C, [0, 1, 1, 0x40])
        precondition(buds.mode == .smart)
        noise(0x810C, [0, 1, 1, 0x01])
        precondition(buds.mode == .off)
        receive("aa0f00000402c508000103013202a80300")  // the right one starts charging
        precondition(buds.isCharging(.right) && !buds.isCharging(.left))

        // A message in two pieces, after noise
        let whole = Frame.build(0x0404, [1, 1, 4])
        var buffer = [0x12] + whole.prefix(5)
        precondition(Frame.take(from: &buffer).isEmpty)
        buffer += whole.dropFirst(5)
        precondition(Frame.take(from: &buffer) == [Frame(command: 0x0404, payload: [1, 1, 4])] && buffer.isEmpty)

        // Modes as models.py numbers them
        precondition(models.payload(.max, "064414")! == [1, 1, 0x10])
        precondition(models.payload(.adaptive, "065414")! == [1, 1, 0x00, 0x08])
        precondition(models.payload(.smart, nil)! == [1, 1, 0x20])
        precondition(models.payload(.smart, "062414") == nil)
        precondition(models.levels("OnePlus Something Buds", nil).isEmpty)
        precondition(models.supports("realme Buds Air 7") && !models.supports("CMF Headphone Pro"))

        // Every model has a drawing and a colour; unknown ones get the plain one
        precondition(models.look("OnePlus Nord Buds 3 Pro", nil)?.id == "nord3pro")
        precondition(models.look("Renamed", "064414")?.id == "nord3pro")
        precondition(models.look("Something else", nil)?.id == "plain")
        precondition(models.looks.allSatisfy { !$0.colors.isEmpty })
        print("Checks passed")
    }
}
