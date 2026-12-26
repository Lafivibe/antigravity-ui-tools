"""Privacy, secret, forbidden-artifact, image-metadata, and file-size gate for antigravity-ui-tools.

- Zero hardcoded local usernames in this script (uses generic user-home regex + runtime $USERNAME check)
- Detects text vs binary via BOM / null-byte inspection (handles UTF-8 and PowerShell UTF-16LE/BE)
- Scans full UTF-8/UTF-16 text files plus embedded PNG (tEXt/zTXt/iTXt/eXIf) & WebP (EXIF/XMP) metadata chunks

Exits 0 if clean, 1 if any violation is detected.
"""
from __future__ import annotations

import os
import pathlib
import re
import struct
import sys
import zlib

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent

FORBIDDEN_EXTS = {
    ".mp4", ".webm", ".wav", ".sqlite", ".sqlite3", ".db", ".asar",
    ".exe", ".pyc", ".pyo", ".pid", ".log", ".orig", ".bak",
    ".zip", ".tmp", ".jsonl",
}
FORBIDDEN_NAMES = {
    ".env",
    "account-timeline.json",
    "composer-drafts.json",
    "app_storage.json",
    ".bundle-cache.json",
    ".daemon.pid",
    ".patched-shortcuts.json",
    ".relaunch-prompt-state.json",
    "repo-meta.json",
    "intro-last.png",
    "intro_sword-last.png",
}
MAX_FILE_BYTES = 10 * 1024 * 1024  # 10 MiB

# Generic secret & personal-path patterns (zero personal strings embedded in source)
SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("github-token", re.compile(r"\b(?:gh[opsu]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b")),
    ("google-api-key", re.compile(r"\bAIza[0-9A-Za-z\-_]{30,}\b")),
    ("openai-or-anthropic-key", re.compile(r"\bsk-(?:proj-|svcacct-|ant-)?[A-Za-z0-9_\-]{20,}\b")),
    ("pem-private-key", re.compile(r"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----")),
    ("aws-access-key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("win-user-home-path", re.compile(r"(?i)[A-Z]:[\\/]+Users[\\/]+([^\\/\s\"'<>|`)}\]]+)")),
]

SAFE_DOC_USERNAMES = {
    "public", "default", "all users", "administrator",
    "<user>", "<username>", "user", "username", "yourname", "your-user",
    "alice", "bob", "example", "dev", "demo", "private", "测试用户",
}

SYNTHETIC_TOKEN_TEST_ALLOWLIST = {
    "plugins/obsidian-prism/test/av-heuristics-hygiene.test.mjs",
    "plugins/obsidian-prism/test/storage-archive-workbench.test.mjs",
    "plugins/obsidian-prism/test/prompt-suggester.test.mjs",
    "plugins/obsidian-prism/test/security-vendor.test.mjs",
    "plugins/obsidian-prism/test/thought-translator.test.mjs",
}
SELF_REL = "scripts/verify-privacy.py"


def build_runtime_patterns() -> list[tuple[str, re.Pattern[str]]]:
    patterns = list(SECRET_PATTERNS)
    current_user = (os.environ.get("USERNAME") or os.environ.get("USER") or "").strip()
    if len(current_user) >= 4 and current_user.lower() not in SAFE_DOC_USERNAMES:
        patterns.append(("current-os-username", re.compile(re.escape(current_user), re.IGNORECASE)))
    extra = os.environ.get("PRIVACY_EXTRA_PATTERNS", "").strip()
    if extra:
        for idx, token in enumerate(t.strip() for t in extra.split(",") if t.strip()):
            patterns.append((f"extra-{idx}", re.compile(re.escape(token), re.IGNORECASE)))
    return patterns


def decode_if_textual(raw: bytes) -> str | None:
    """Return decoded text if raw bytes are UTF-8 or UTF-16 text; None if binary."""
    if not raw:
        return ""
    if raw.startswith(b"\xff\xfe") or raw.startswith(b"\xfe\xff"):
        try:
            return raw.decode("utf-16", errors="replace")
        except Exception:
            return None
    sample = raw[:8192]
    if b"\x00" in sample:
        even_zeros = sum(1 for b in sample[0::2] if b == 0)
        odd_zeros = sum(1 for b in sample[1::2] if b == 0)
        if odd_zeros > len(sample) * 0.3 and even_zeros < len(sample) * 0.05:
            return raw.decode("utf-16-le", errors="replace")
        return None
    return raw.decode("utf-8", errors="replace")


def extract_image_metadata_texts(path: pathlib.Path, raw: bytes) -> str:
    """Extract embedded text/EXIF/XMP metadata from PNG and WebP files."""
    ext = path.suffix.lower()
    parts: list[str] = []
    if ext == ".png" and raw.startswith(b"\x89PNG\r\n\x1a\n"):
        pos = 8
        total = len(raw)
        while pos + 12 <= total:
            length = struct.unpack(">I", raw[pos:pos + 4])[0]
            ctype = raw[pos + 4:pos + 8]
            data_start = pos + 8
            data_end = data_start + length
            if data_end + 4 > total:
                break
            cdata = raw[data_start:data_end]
            if ctype in (b"tEXt", b"eXIf"):
                parts.append(cdata.decode("utf-8", errors="replace"))
            elif ctype == b"iTXt":
                # keyword\0 compression_flag(1) compression_method(1) lang\0 translated_kw\0 text
                nul1 = cdata.find(b"\x00")
                if nul1 != -1 and nul1 + 3 <= len(cdata):
                    comp_flag = cdata[nul1 + 1]
                    rest = cdata[nul1 + 3:]
                    nul2 = rest.find(b"\x00")
                    if nul2 != -1:
                        rest2 = rest[nul2 + 1:]
                        nul3 = rest2.find(b"\x00")
                        if nul3 != -1:
                            text_bytes = rest2[nul3 + 1:]
                            if comp_flag == 1:
                                try:
                                    text_bytes = zlib.decompress(text_bytes)
                                except Exception:
                                    pass
                            parts.append(text_bytes.decode("utf-8", errors="replace"))
                            pos = data_end + 4
                            continue
                parts.append(cdata.decode("utf-8", errors="replace"))
            elif ctype == b"zTXt":
                nul = cdata.find(b"\x00")
                if nul != -1 and nul + 2 <= len(cdata):
                    keyword = cdata[:nul].decode("latin1", errors="replace")
                    try:
                        decompressed = zlib.decompress(cdata[nul + 2:]).decode("utf-8", errors="replace")
                        parts.append(f"{keyword}:{decompressed}")
                    except Exception:
                        parts.append(keyword)
            pos = data_end + 4
    elif ext == ".webp" and len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        pos = 12
        total = len(raw)
        while pos + 8 <= total:
            ctype = raw[pos:pos + 4]
            length = struct.unpack("<I", raw[pos + 4:pos + 8])[0]
            data_start = pos + 8
            data_end = data_start + length
            if data_end > total:
                break
            if ctype in (b"EXIF", b"XMP "):
                parts.append(raw[data_start:data_end].decode("utf-8", errors="replace"))
            pos = data_end + (length & 1)
    return "\n".join(parts)


def scan_text(
    text: str,
    rel_posix: str,
    patterns: list[tuple[str, re.Pattern[str]]],
    prefix: str,
    violations: list[str],
) -> None:
    for label, pat in patterns:
        if rel_posix in SYNTHETIC_TOKEN_TEST_ALLOWLIST and label in (
            "openai-or-anthropic-key",
            "github-token",
            "aws-access-key",
            "pem-private-key",
        ):
            continue
        if label == "win-user-home-path":
            for m in pat.finditer(text):
                uname = m.group(1).strip().lower()
                if uname and uname not in SAFE_DOC_USERNAMES and not uname.startswith("$") and not uname.startswith("%"):
                    violations.append(f"[{prefix}:{label}:{m.group(1)}] {rel_posix}")
                    break
        else:
            if pat.search(text):
                violations.append(f"[{prefix}:{label}] {rel_posix}")


def main() -> int:
    patterns = build_runtime_patterns()
    violations: list[str] = []
    scanned = 0
    total_bytes = 0

    for p in sorted(REPO_ROOT.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(REPO_ROOT)
        if ".git" in rel.parts or "node_modules" in rel.parts:
            continue

        scanned += 1
        sz = p.stat().st_size
        total_bytes += sz
        rel_posix = rel.as_posix()

        if "__pycache__" in rel.parts or ".venv" in rel.parts:
            violations.append(f"[FORBIDDEN_DIR] {rel_posix}")
        if p.suffix.lower() in FORBIDDEN_EXTS:
            violations.append(f"[FORBIDDEN_EXT] {rel_posix}")
        if p.name in FORBIDDEN_NAMES or p.name.startswith("quota-") or p.name.startswith(".env."):
            violations.append(f"[FORBIDDEN_NAME] {rel_posix}")
        if sz > MAX_FILE_BYTES:
            violations.append(
                f"[OVERSIZED>{MAX_FILE_BYTES // (1024 * 1024)}MB] {rel_posix} ({sz / (1024 * 1024):.2f} MB)"
            )

        if rel_posix == SELF_REL:
            continue

        raw = p.read_bytes()
        txt = decode_if_textual(raw)
        if txt is not None:
            scan_text(txt, rel_posix, patterns, "SECRET_OR_PRIVACY", violations)
        else:
            meta_txt = extract_image_metadata_texts(p, raw)
            if meta_txt:
                scan_text(meta_txt, rel_posix, patterns, "IMAGE_METADATA", violations)

    # Compliance invariant: GPL-3.0 §5(a) local modification notice must remain intact
    aiba_cs = REPO_ROOT / "boot-animation" / "ai-boot-animations" / "src" / "AIBootAnimations.cs"
    if aiba_cs.is_file():
        cs_txt = aiba_cs.read_text(encoding="utf-8-sig", errors="replace")
        if "2026-12-25（Lafivibe 本地定制）" not in cs_txt:
            violations.append("[COMPLIANCE:missing-gpl-mod-notice] boot-animation/ai-boot-animations/src/AIBootAnimations.cs")

    print(f"Scanned {scanned} files ({total_bytes / (1024 * 1024):.2f} MiB total)")
    print(f"Violations: {len(violations)}")
    for v in violations:
        print(" ", v)
    return 1 if violations else 0


if __name__ == "__main__":
    sys.exit(main())
