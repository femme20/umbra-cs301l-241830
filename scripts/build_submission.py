from __future__ import annotations

import hashlib
import os
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ZIP_PATH = ROOT / "241830.zip"
PDF_SOURCE = ROOT / "241830_CS301L_Umbra_Report_Final.pdf"
PDF_NAME = "241830_CS301L_Umbra_Report.pdf"
MANIFEST = ROOT / "MANIFEST.txt"
EXCLUDED_DIRS = {
    "node_modules", "dist", "public", "coverage", "exports", ".git",
    ".venv", ".vscode", "__MACOSX", "__pycache__",
}
EXCLUDED_FILES = {".env", "241830.zip", "MANIFEST.txt"}
EXCLUDED_SUFFIXES = {".sqlite", ".sqlite3", ".db", ".log", ".pyc"}
EXCLUDED_NAMES = {"index-BI5OU3HM.js", "index-CSeoCS1.css"}


def digest(path: Path) -> str:
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def included(path: Path) -> bool:
    rel = path.relative_to(ROOT)
    if any(part in EXCLUDED_DIRS for part in rel.parts[:-1]):
        return False
    if path.name in EXCLUDED_FILES or path.name in EXCLUDED_NAMES:
        return False
    if path.suffix.lower() in EXCLUDED_SUFFIXES:
        return False
    if ".sqlite" in path.name.lower():
        return False
    if path.name.lower().startswith(".env"):
        return False
    if path.suffix.lower() == ".pdf" and path != PDF_SOURCE:
        return False
    return path.is_file()


def main() -> None:
    if not PDF_SOURCE.is_file():
        raise SystemExit(f"Final report is missing: {PDF_SOURCE.name}")
    files = sorted((path for path in ROOT.rglob("*") if included(path)), key=lambda p: p.relative_to(ROOT).as_posix())
    entries: list[tuple[str, Path]] = [(path.relative_to(ROOT).as_posix(), path) for path in files]
    entries = [(PDF_NAME if archive_name == PDF_SOURCE.name else archive_name, path) for archive_name, path in entries]
    manifest_lines = [
        "Umbra CS 301 L submission manifest (SHA-256)",
        "Each listed hash is for the exact file bytes stored under the listed ZIP path.",
        "MANIFEST.txt is included but intentionally not self-hashed: a file cannot contain its own final cryptographic hash without changing that hash.",
        "",
    ]
    for archive_name, path in entries:
        manifest_lines.append(f"{digest(path)}  {archive_name}")
    MANIFEST.write_text("\n".join(manifest_lines) + "\n", encoding="utf-8")
    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=8) as archive:
        for archive_name, path in entries:
            archive.write(path, archive_name)
        archive.write(MANIFEST, "MANIFEST.txt")
    print(f"Created {ZIP_PATH} ({ZIP_PATH.stat().st_size} bytes)")
    print(f"Included files: {len(entries) + 1}; source files: {len(entries)}; node_modules excluded")
    print(f"Report in ZIP: {PDF_NAME}")


if __name__ == "__main__":
    main()
