<div align="center">

<img src="app_logo.png" width="112" alt="">

# Earshot

Control your realme Buds Air 7 from Windows and Android, without the realme Link app. Other realme, OPPO and OnePlus earbuds have early support.

[**Download**](https://github.com/samiifound/Earshot/releases/latest) · [What's new](CHANGELOG.md) · [Report a problem](https://github.com/samiifound/Earshot/issues)

<img src="docs/windows-home.png" width="820" alt="The Windows app showing the battery of both earbuds and the case">

</div>

Earshot talks to the earbuds directly over Bluetooth. There is no account, no ads and no tracking. It is an unofficial project and not affiliated with realme.

## What it does

| | Windows | Android |
| --- | :---: | :---: |
| Battery of both earbuds and the case, with the time left | ✓ | ✓ |
| Noise cancelling (Smart, Max, Moderate, Mild) and transparency | ✓ | ✓ |
| Wind noise reduction, voice enhancement, volume enhancer, surround sound, game mode, high-definition audio | ✓ | ✓ |
| Six-band equalizer with your own presets, kept on the buds so it works on every device | ✓ | ✓ |
| Hearing test that tunes the sound to each ear | ✓ ¹ | ✓ ² |
| Touch controls, touch lock, auto play and pause, auto answer | ✓ | ✓ |
| See, connect and disconnect the devices your buds use | ✓ | ✓ |
| Stats: time in your ears, time with sound, battery life | ✓ | ✓ |
| Find my buds with a loud sound | ✓ | ✓ |
| Reminder in the evening when they won't last tomorrow | ✓ | ✓ |
| Your buds in 3D, in their own colour ([105 models](models/README.md)) | ✓ | ✓ |
| Sync between PC and phone | ✓ | ✓ |
| Automatic modes: noise control, equalizer and game mode for each app | ✓ | |
| Walk-away lock: locks the PC when your buds go out of range | ✓ | |
| Keyboard shortcuts, tray menu, and a card when the buds connect | ✓ | |
| Home screen widget, quick settings tile, notification controls | | ✓ |
| Where the phone was when the buds disconnected | | ✓ |

¹ Needs [Equalizer APO](https://sourceforge.net/projects/equalizerapo/), which the installer can add.
² On phones that let apps change the sound.

<table>
  <tr>
    <td><img src="docs/windows-sound.png" alt="Sound control"></td>
    <td><img src="docs/windows-equalizer.png" alt="Equalizer"></td>
    <td><img src="docs/windows-stats.png" alt="Stats"></td>
  </tr>
</table>

<img src="docs/android.png" alt="Home, sound control, equalizer and stats on Android">

## Install

Get the files from the [latest release](https://github.com/samiifound/Earshot/releases/latest). Pair the buds in your device's Bluetooth settings first.

**Windows 10 or 11**

1. Run `Earshot Setup.exe`.
2. If Windows says it protected your PC, choose **More info**, then **Run anyway**. The installer isn't signed, so Windows doesn't know it.
3. Leave Equalizer APO off unless you want the hearing profile, or an equalizer that stays on the PC.

**Android 9 or later**

1. Open `Earshot.apk` on the phone.
2. Allow your browser or file app to install apps when Android asks.

Both apps look for a newer release every six hours and offer to install it. Nothing is installed until you say so.

## Sync your PC and phone

1. Connect both to the same Wi-Fi.
2. On the PC, open **App settings** and find **Sync with your phone**. It shows a QR code.
3. On the phone, open **Settings**, find **Sync with your PC**, and scan the code.

The name, colour, equalizer, hearing profile and stats now follow you. Changes show up on the other device right away while both apps are open.

## Privacy

- Settings and stats stay on your devices. Nothing is sent to the author or to realme, unless you send a report yourself.
- Earshot only contacts GitHub: to ask whether there is a newer version, and to look for the 3D drawing of a model that didn't come with the app.
- Sync goes straight from one device to the other in your own network, encrypted with the key from the QR code.
- On Android, the camera is only used to scan that code. Location is only used if you turn on remembering where the buds disconnected, and the place stays on the phone.

## If something doesn't work

- **The buds don't connect:** check that they are paired and connected in Bluetooth settings, then close the realme Link app. Only one app can control the buds at a time.
- **The PC and phone don't find each other:** use the same Wi-Fi, not a guest network, and allow Earshot in the Windows firewall for private networks. Sync uses port 47815.
- **The equalizer can't be heard:** turn on "Keep it on your buds" on the Equalizer page.
- **The Android app closed by itself:** open Settings, press Copy next to "Earshot stopped unexpectedly", and add it to an [issue](https://github.com/samiifound/Earshot/issues).

## Other earbuds

Earshot is made for the realme Buds Air 7. Many other earbuds from realme, OPPO and OnePlus speak the same language, so it connects to those too. They are marked as experimental, because I can't test them all. [FEATURES.md](FEATURES.md) lists what each model has.

| | Battery, touch controls, switches | Noise control | Equalizer |
| --- | :---: | :---: | :---: |
| realme Buds Air 7 | ✓ | ✓ | On the buds |
| Other realme and DIZO | What they report | What they report | On the phone or PC |
| OPPO and OnePlus | What they report | Over 40 models | On the phone or PC |

OPPO and OnePlus number their noise modes in a different way for each model. Earshot goes by the product number that the earbuds report, and leaves noise control out for a number it doesn't know. The list is in `models.py`. These earbuds only change their mode while at least one is in your ear.

[FEATURES.md](FEATURES.md) lists the settings of each model, and which ones an owner has confirmed.

**Help to add yours:** connect them, press **Send** next to Report (Device details on Windows, Settings and then About on Android), and send the email that opens. You can also press **Copy** and paste it into an [issue](https://github.com/samiifound/Earshot/issues). It has the model, what the buds answered and how the connection went. Bluetooth addresses and the names of your other devices are left out.

## Build it yourself

**Windows:** you need Python 3.13.

```powershell
pip install -r requirements.txt
python app.py
```

To make the app and its installer, which end up in `dist`:

```powershell
pip install pyinstaller
python -m PyInstaller --noconfirm Earshot.spec
python -m PyInstaller --noconfirm "Earshot Setup.spec"
```

**Mac:** a menu bar app with the battery, your buds in 3D, noise control and the main switches. You need macOS 14, Python 3 and the Xcode command line tools.

```bash
mac/build.sh
open dist/Earshot.app
```

<img src="docs/mac.png" width="640" alt="The Mac panel while it opens, and once the earbuds are out of their case">

**Android:** open the `android` folder in Android Studio and press Run. Android only installs an update that is signed with the same key as the app already on the phone, so your own build can't replace the one from a release. Uninstall that one first.

### Publish a new version

1. Raise the version in `version.py`, `android/app/build.gradle` (also `versionCode`) and `android/app/src/main/res/values/strings.xml`.
2. Build both apps, and sign the APK with the same key as before.
3. Make a release with the version as its tag, such as `v4.0.0`, and attach `Earshot Setup.exe` and `Earshot.apk` under exactly those names. The apps look for them.

## Where things are

<details>
<summary>Windows</summary>

| File | What it does |
| --- | --- |
| `app.py` | Starts everything and connects the parts |
| `bluetooth_transport.py`, `buds_protocol.py` | The connection to the earbuds and its messages |
| `paired_buds.py`, `models.py` | Which earbuds are paired, and what each model can do |
| `gui.py`, `bridge.py` | The windows, and the methods their pages can call |
| `tray_app.py`, `connect_card.py`, `walk_lock.py` | Tray icon, connection card, walk-away lock |
| `buds_equalizer.py`, `own_presets.py`, `hearing.py` | The equalizer on the buds, your own presets, and the hearing profile |
| `wifi_sync.py`, `sync_data.py` | Sync with the phone: the connection, and what is shared |
| `shortcuts.py`, `charge_reminder.py` | Keyboard shortcuts, and the reminder in the evening |
| `auto_modes.py`, `sound_apps.py` | Automatic modes, and which apps are playing sound |
| `listening.py`, `touch_lock.py` | Stats, and touch lock |
| `battery.py`, `settings.py`, `windows.py` | Time left, saved settings, Windows theme and start-up |
| `ui/eq_backend.py` | Equalizer APO |
| `ui/web` | The pages: HTML, CSS and JavaScript |
| `updates.py`, `model_files.py` | New versions from GitHub, and the 3D drawing for each model |
| `setup_wizard.py` | The installer |
| `uninstaller.py` | The uninstaller |
| `installation.py` | Where the app lives on a PC, for both of them |
| `icon_gen.py`, `version_resource.py` | Draws the icons, and puts the version into the files that are built |

</details>

<details>
<summary>Mac</summary>

| File | What it does |
| --- | --- |
| `mac/App.swift`, `mac/Panel.swift` | The menu bar item, and its panel |
| `mac/Buds.swift` | The connection to the earbuds and its messages |
| `mac/Models.swift` | What each model can do, from what `build.sh` takes out of `models.py`, `features.py` and `models` |
| `mac/Stage.swift`, `mac/buds.html` | The earbuds in 3D, drawn by `ui/web/js/buds3d.js` |
| `mac/build.sh`, `mac/check.swift` | Makes the app, and checks it against real messages |

</details>

<details>
<summary>Android</summary>

Java files are in `android/app/src/main/java/io/github/samiifound/earshot`, and the pages in `android/app/src/main/assets/web`.

| File | What it does |
| --- | --- |
| `EarshotApp.java` | What the app knows about the earbuds, saved settings and alerts |
| `Link.java`, `Protocol.java` | The connection to the earbuds and its messages |
| `Models.java` | What each model of earbuds can do |
| `MainActivity.java` | The screen, and the methods its page can call |
| `StatusService.java`, `NoiseTile.java`, `BudsWidget.java` | The notification, quick settings tile and widget |
| `Modes.java` | The names of the noise modes |
| `BluetoothReceiver.java` | Hears when the earbuds connect, also while the app is closed |
| `Equalizer.java`, `BudsEqualizer.java`, `OwnPresets.java` | The equalizer on this phone and on the buds, and your own presets |
| `ListeningLog.java`, `Stats.java` | Time in your ears, listening time and battery life |
| `SyncServer.java`, `Seal.java`, `SyncData.java` | Sync with the PC: the connection, its encryption, and what is shared |
| `LastSeen.java` | Where the buds disconnected |
| `ChargeReminder.java`, `ReminderReceiver.java` | The reminder in the evening |
| `Updates.java`, `UpdateReceiver.java` | New versions from GitHub |
| `ModelFiles.java` | The 3D drawing for each model |
| `TimeLeft.java`, `Battery.java`, `LastCrash.java` | Time left, battery levels, and the reason of a crash |

</details>

`models` has the drawings that both apps are built with, `3D buds` has the Buds Air 7 for Blender and as GLB, and `logo` has the logo and icon.

## Credits

Made by [Sami](https://samiii.framer.website).

| Used in Earshot | License |
| --- | --- |
| [Geist](https://vercel.com/font) by Vercel and basement.studio | [OFL 1.1](licenses/Geist.txt) |
| [jsQR](https://github.com/cozmo/jsQR), which reads the QR codes | [Apache 2.0](licenses/jsQR.txt) |
| [Equalizer APO](https://sourceforge.net/projects/equalizerapo/), with its source code there | [GPL 2.0](licenses/Equalizer%20APO.txt) |
| [pywebview](https://github.com/r0x0r/pywebview), [pyserial](https://github.com/pyserial/pyserial) | BSD |
| [Pillow](https://github.com/python-pillow/Pillow) | MIT-CMU |
| [pystray](https://github.com/moses-palmer/pystray) | LGPL 3.0 |

## License

Earshot is under the [MIT License](LICENSE). The parts above keep their own. realme and Buds Air are trademarks of their owner, who has nothing to do with this project.
