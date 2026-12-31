from __future__ import annotations

import hashlib
import os
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ZIP_PATH = ROOT / "241830.zip"
PDF = ROOT / "241830_CS301L_Umbra_Student_Report_Ready.pdf"
EXCLUDE_DIRS = {"node_modules", "dist", "public", "exports", ".git", ".venv", ".vscode", ".submission_stage", "__MACOSX", "secrets", "credentials"}
EXCLUDE_NAMES = {"241830.zip", "MANIFEST.txt"}

def files_to_package():
    for current, dirs, names in os.walk(ROOT):
        dirs[:] = sorted(d for d in dirs if d not in EXCLUDE_DIRS)
        folder = Path(current)
        for name in sorted(names):
            path = folder / name
            rel = path.relative_to(ROOT).as_posix()
            if name in EXCLUDE_NAMES or name.startswith("~$"):
                continue
            if name == ".env" or name.startswith(".env."):
                continue
            if path.suffix.lower() in {".sqlite", ".log", ".pyc"} or ".sqlite" in name.lower():
                continue
            if path.suffix.lower() in {".pem", ".key", ".p12", ".pfx"}:
                continue
            if path.suffix.lower() == ".pdf":
                continue
            yield path, rel

items = list(files_to_package())
items.append((PDF, "241830_CS301L_Umbra_Report.pdf"))
manifest = ["Umbra submission manifest (SHA-256)", "Each listed file is included in this ZIP. MANIFEST.txt is intentionally omitted from its own hash list."]
for path, rel in sorted(items, key=lambda item: item[1]):
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    manifest.append(f"{digest}  {rel}")
with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=8) as archive:
    for path, rel in items:
        archive.write(path, rel)
    archive.writestr("MANIFEST.txt", "\n".join(manifest) + "\n")
with zipfile.ZipFile(ZIP_PATH) as archive:
    names = archive.namelist()
    assert "241830_CS301L_Umbra_Report.pdf" in names
    assert "MANIFEST.txt" in names
    assert not any("node_modules/" in n or n.startswith("node_modules/") for n in names)
    assert not any(n.startswith(("dist/", "public/", "exports/", ".git/")) for n in names)
    assert not any(".sqlite" in n.lower() or n.lower().endswith(".log") for n in names)
print(f"Created {ZIP_PATH} ({ZIP_PATH.stat().st_size} bytes), {len(names)} files; node_modules excluded.")
