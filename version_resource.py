"""Used only while building: the details Windows shows under Properties > Details."""

from PyInstaller.utils.win32 import versioninfo as vi

from version import VERSION


def version_resource(name: str) -> vi.VSVersionInfo:
    numbers = (*map(int, VERSION.split(".")), 0)
    texts = {
        "CompanyName": "Sami",
        "FileDescription": name,
        "FileVersion": VERSION,
        "InternalName": name,
        "LegalCopyright": "\u00a9 2026 Sami",
        "OriginalFilename": f"{name}.exe",
        "ProductName": "Earshot",
        "ProductVersion": VERSION,
    }
    table = vi.StringTable("040904B0", [vi.StringStruct(k, v) for k, v in texts.items()])
    return vi.VSVersionInfo(
        ffi=vi.FixedFileInfo(filevers=numbers, prodvers=numbers),
        kids=[
            vi.StringFileInfo([table]),
            vi.VarFileInfo([vi.VarStruct("Translation", [1033, 1200])]),
        ],
    )
