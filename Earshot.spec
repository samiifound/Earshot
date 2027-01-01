import sys

sys.path.insert(0, SPECPATH)
from version_resource import version_resource

icons = ["app_icon.ico"]
icons += [f"icon_{name}.png" for name in ("anc", "transparency", "normal", "disconnected")]

a = Analysis(
    ["app.py"],
    datas=[
        ("ui/web", "ui/web"),
        ("models/*.json", "models"),
        ("models/*.bin", "models"),
        *((icon, ".") for icon in icons),
    ],
    hiddenimports=["clr"],
    excludes=["tkinter"],
)
exe = EXE(
    PYZ(a.pure),
    a.scripts,
    a.binaries,
    a.datas,
    name="Earshot",
    console=False,
    upx=False,
    icon="app_icon.ico",
    version=version_resource("Earshot"),
)
