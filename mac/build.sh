#!/bin/bash
# Makes dist/Earshot.app. Needs the Xcode command line tools.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(sed -n 's/VERSION = "\(.*\)"/\1/p' version.py)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app="$work/Earshot.app/Contents"
web="$app/Resources/web"
mkdir -p "$app/MacOS" "$web/js" "$web/models" "$work/icon.iconset" dist
cp mac/buds.html ui/web/{buds,case}.bin "$web"
cp ui/web/js/{state,motion,buds3d}.js "$web/js"
cp models/*.bin "$web/models"

python3 -B - > "$app/Resources/models.json" <<'PY'
import json
import models
from buds_protocol import ANCMode

AIR_7 = {"grey": "Slate Grey", "gold": "Ivory Gold", "purple": "Lavender Purple", "green": "Moss Green"}  # color.js

def look(id, model):
    colors = {key: color["name"] for key, color in model["colors"].items()} if "colors" in model else AIR_7
    drawn = {key: value for key, value in model.items() if key not in ("match", "products", "colors", "tints", "title")}
    if "files" in model:
        drawn["files"] = [f"models/{file['name']}" for file in model["files"]]
    return {
        "id": id, "match": model["match"], "products": model.get("products", []),
        "colors": [{"id": key, "name": name} for key, name in colors.items()],
        "scene": json.dumps({"id": id, **drawn}),
    }

with open("models/models.json", encoding="utf-8") as file:
    catalog = json.load(file)
print(json.dumps({
    "noise": {id: {"write": t.write, "read": t.read} for id, t in models.NOISE_TABLES.items()},
    "features": {id: sorted(names) for id, names in models.FEATURES.items()},
    "realmeNoise": {mode.name: mode.value for mode in ANCMode if mode != ANCMode.ANC_ADAPTIVE},
    "patterns": {
        "brands": models.BRANDS.pattern, "kinds": models.KINDS.pattern, "air7": models.AIR_7.pattern,
        "otherNoise": models.OTHER_NOISE.pattern, "oneLevel": models.ONE_LEVEL.pattern,
        "noSmart": models.NO_SMART.pattern,
    },
    "looks": [look(id, model) for id, model in catalog.items()],
}))
PY

for size in 16 32 128 256 512; do
  for scale in 1 2; do
    suffix=$([ $scale = 2 ] && echo @2x || true)
    sips -z $((size * scale)) $((size * scale)) "logo/Earshot icon 1024.png" \
      --out "$work/icon.iconset/icon_${size}x${size}$suffix.png" > /dev/null
  done
done
iconutil -c icns "$work/icon.iconset" -o "$app/Resources/Earshot.icns"

cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>io.github.samiifound.earshot.mac</string>
  <key>CFBundleName</key><string>Earshot</string>
  <key>CFBundleExecutable</key><string>Earshot</string>
  <key>CFBundleIconFile</key><string>Earshot</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSBluetoothAlwaysUsageDescription</key><string>Earshot talks to your earbuds over Bluetooth.</string>
</dict></plist>
PLIST

target="$(uname -m)-apple-macos14.0"
swiftc -swift-version 5 -target "$target" mac/{Models,Buds,check}.swift -parse-as-library -o "$work/check" &
checking=$!
swiftc -O -swift-version 5 -target "$target" mac/{Models,Buds,Stage,Panel,App}.swift -parse-as-library -o "$app/MacOS/Earshot"
wait $checking
"$work/check" "$app/Resources/models.json"

codesign --force --sign - "$work/Earshot.app"
rm -rf dist/Earshot.app
mv "$work/Earshot.app" dist/
echo "Made dist/Earshot.app"
