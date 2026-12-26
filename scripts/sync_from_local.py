"""Reverse-sync live local Antigravity UI customizations into antigravity-ui-tools.

- Runs directly as a UTF-8 Python file (avoids PowerShell 5.1 ASCII stdin pipe issues).
- Uses strict key ALLOWLISTS when syncing presets (drops unknown keys with a warning).
- Preserves the GPL-3.0 §5(a) modification notice in AIBootAnimations.cs.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import sys

AGY_POWERTOOLS_SAFE_KEYS: set[str] = {
    "webdavRemoteDir",
    "webdavSyncSettings",
    "webdavSyncThemes",
    "webdavSyncI18n",
    "webdavSyncAccountMeta",
    "webdavSyncUsage",
    "webdavAutoSync",
    "webdavMaxSnapshots",
    "enabled",
    "includeCliUsage",
    "includeSafetyMonitor",
    "includeT3Acp",
    "includeOrcaAcp",
    "includeExternalAcp",
    "customCssEnabled",
    "customCssTheme",
    "sshCommandPaste",
    "animationFps",
    "pasteCollapse",
    "pasteCollapseThreshold",
    "promptManager",
    "sidebarFolderDrop",
    "sidebarFolderDropPin",
    "sidebarTitleContext",
    "sidebarPinnedProject",
    "sidebarHideLocalMachine",
    "confirmArchive",
    "autoExpandThinking",
    "autoCollapseMcpTools",
    "autoCollapseMcpMode",
    "customFont",
    "customFontWeight",
    "customCodeFont",
    "compact",
    "userBubbleTint",
    "userBubblePreset",
    "userBubbleColor",
    "userBubbleStrength",
    "contextRing",
    "speedStats",
    "composerIndicatorTone",
    "composerIndicatorCompact",
    "composerQuota",
    "composerQuotaWindow",
    "composerGitBar",
    "composerHideVoiceButton",
    "timing",
    "toolDetails",
    "turnMeta",
    "responseBranch",
    "messageEdit",
    "fileContextMenu",
    "fileRevealClickModifier",
    "officePreview",
    "localHtmlPreview",
    "autoAllow",
    "autoAllowScope",
    "autoAllowTurboOnly",
    "progress",
    "progressOrb",
    "overviewQuota",
    "overviewCodexQuota",
    "titlebarQuickPanel",
    "composerQuotaHalo",
    "composerQuotaHaloWindow",
    "composerQuotaHaloTone",
    "composerWorkingBeam",
    "composerWorkingBeamPalette",
    "composerWorkingBeamSpeed",
    "composerWorkingBeamThickness",
    "sidebarRunningBeam",
    "sidebarRunningBeamPalette",
    "sidebarRunningBeamStyle",
    "sidebarRunningBeamSpeed",
    "sidebarHideNativeSpinner",
    "sidebarRunningGroup",
    "sidebarRunningGroupKeepUnread",
    "sidebarRunningGroupKeepRead",
    "sidebarRunningGroupCompact",
    "subagentTelemetry",
    "keepTurnOutline",
    "keepOverviewOpen",
    "pinOverview",
    "centerConversationWithOverview",
    "taskbarBadge",
    "macAutoRelaunch",
    "autoCheckUpdates",
    "autoInstallUpdates",
    "updateChannel",
    "multiAccount",
    "sidebarQuotaPanel",
    "accountSwitcher",
    "accountViewMode",
    "accountQuotaWindow",
    "hideClaudeQuota",
    "accountPrivacyMode",
    "autoSwitchAccount",
    "autoSwitchQuotaGroup",
    "proxyBypass",
    "proxyForceHttp1",
    "syncPrivacyMode",
    "syncSharedQuotaPool",
    "stageUpdates",
    "efficientIO",
    "language",
    "localizeHostUi",
    "overviewRange",
    "pricingMode",
    "tokenUnit",
    "currency",
    "contextLimit",
    "sessionContextLimit",
    "sidebarProjectLimit",
    "sidebarProjectSortDir",
    "proxyExternalSubagents",
    "betaThinkingTranslate",
    "betaActivityTranslate",
    "betaSidebarTitleTranslate",
    "betaSidebarTitlePrompt",
    "betaThinkingEngine",
    "betaTranslateTargetLang",
    "betaThinkingDisplay",
    "betaThinkingTrigger",
    "betaComposerPredict",
    "betaPredictContextTurns",
    "betaPredictContextMaxChars",
    "betaPredictIncludeCode",
    "betaPredictIncludeTools",
    "betaPromptEnhance",
    "betaPromptEnhanceContext",
    "betaPromptEnhanceHistory",
    "betaPromptEnhanceHistoryTurns",
    "betaPromptEnhanceHistoryMaxChars",
    "betaPromptEnhanceIncludeCode",
    "betaPromptEnhanceGlobalRules",
    "betaPromptEnhanceInstructions",
    "betaPromptEnhanceHotkey",
    "betaAiModel",
    "betaAiTranslateModel",
    "betaAiPredictModel",
    "betaAiEnhanceModel",
    "betaAiTranslateEffort",
    "betaAiPredictEffort",
    "betaAiEnhanceEffort",
    "externalSubagents",
    "externalWorkerTarget",
    "externalPermission",
    "externalAllowModelOverride",
    "externalWorkerEffort",
    "externalCodexEffort",
    "externalClaudeEffort",
    "externalCodexServiceTier",
}

AGY_POWERTOOLS_FORCED_SAFE_DEFAULTS: dict[str, object] = {
    "webdavEnabled": False,
    "webdavUrl": "",
    "webdavUsername": "",
    "extraAcpDirs": [],
    "disabledAcpSourceIds": [],
    "externalAcpQuotaEmails": {},
    "sshBin": "",
    "proxyEnabled": False,
    "proxyUrl": "",
    "syncEnabled": False,
    "syncDir": "",
    "syncDeviceName": "",
    "syncSshHosts": "",
    "trustedCompanionAdapters": [],
}

OBSIDIAN_PRISM_SAFE_KEYS: set[str] = {
    "language",
    "lang",
    "palette",
    "lightPreset",
    "darkAuraStyle",
    "motionLevel",
    "targetFps",
    "telemetryModule",
    "effortSliderModule",
    "effortMemory",
    "periodicModelPicker",
    "thoughtTranslate",
    "thoughtTrigger",
    "homeLayout",
    "homeMode",
    "homeRipple",
    "convRipple",
    "ripple",
    "composerRestyle",
    "composer",
    "placeholderStyle",
    "promptStyle",
    "mascot",
    "logoInk",
    "sidebarRestyle",
    "sidebar",
    "sidebarCompact",
    "sidebarNavFold",
    "smoothCaret",
    "scrollBottomMotion",
    "contextMenu",
    "accentTone",
    "cornerStyle",
    "codeFont",
    "codeLigatures",
    "ambientIntensity",
    "darkAura",
    "thoughtView",
    "omniModule",
    "linkTarget",
    "sidebarStudio",
    "hostLocalization",
    "autoUpdate",
    "updateChannel",
    "autoArchiveOnExit",
    "pollIntervalMs",
}

PET_PORTABLE_DEFAULTS: dict[str, object] = {
    "character": "gemini",
    "mode": "full",
    "size": "md",
    "soundEnabled": True,
    "bubbleEnabled": True,
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: pathlib.Path) -> str:
    return sha256_bytes(path.read_bytes())


def write_if_changed(dst: pathlib.Path, data: bytes, repo_root: pathlib.Path, dry_run: bool, changes: list[str]) -> None:
    rel = dst.relative_to(repo_root).as_posix()
    if dst.exists() and sha256_file(dst) == sha256_bytes(data):
        return
    action = "[DryRun] Update" if dry_run else "[SYNC]"
    changes.append(f"{action} {rel}")
    if not dry_run:
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(data)


def copy_if_changed(src: pathlib.Path, dst: pathlib.Path, repo_root: pathlib.Path, dry_run: bool, changes: list[str]) -> None:
    if not src.is_file():
        return
    write_if_changed(dst, src.read_bytes(), repo_root, dry_run, changes)


def overlay_tree(
    src_root: pathlib.Path,
    dst_root: pathlib.Path,
    repo_root: pathlib.Path,
    dry_run: bool,
    changes: list[str],
    exclude_dirs: set[str],
    exclude_files: set[str],
    exclude_exts: set[str],
) -> None:
    if not src_root.is_dir():
        print(f"[SKIP] Missing local directory: {src_root}")
        return
    for root, dirs, files in os.walk(src_root):
        rel_root = pathlib.Path(root).relative_to(src_root)
        dirs[:] = [
            d for d in sorted(dirs)
            if d not in exclude_dirs
            and (rel_root / d).as_posix() not in exclude_dirs
        ]
        for fname in sorted(files):
            rel_file = pathlib.Path(fname) if str(rel_root) == "." else (rel_root / fname)
            rel_posix = rel_file.as_posix()
            if fname in exclude_files or rel_posix in exclude_files:
                continue
            if pathlib.Path(fname).suffix.lower() in exclude_exts:
                continue
            src_file = pathlib.Path(root) / fname
            if src_file.is_symlink():
                continue
            copy_if_changed(src_file, dst_root / rel_file, repo_root, dry_run, changes)


def filter_allowlisted_json(
    live_obj: dict[str, object],
    safe_keys: set[str],
    forced_defaults: dict[str, object],
    label: str,
) -> dict[str, object]:
    out: dict[str, object] = {}
    skipped: list[str] = []
    for k, v in live_obj.items():
        if k in forced_defaults:
            out[k] = forced_defaults[k]
        elif k in safe_keys:
            out[k] = v
        else:
            skipped.append(k)
    if skipped:
        print(f"[WARN] {label}: skipped {len(skipped)} non-allowlisted key(s): {', '.join(sorted(skipped))}")
    return out


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo-root", required=True)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--skip-boot", action="store_true")
    parser.add_argument("--boot-dir", default="")
    args = parser.parse_args()

    repo_root = pathlib.Path(args.repo_root).resolve()
    home = pathlib.Path.home()
    gemini_root = home / ".gemini"
    plugins_src = gemini_root / "config" / "plugins"
    plugin_data_src = gemini_root / "antigravity" / "plugin_data"
    appdata = pathlib.Path(os.environ.get("APPDATA") or (home / "AppData" / "Roaming"))
    localappdata = pathlib.Path(os.environ.get("LOCALAPPDATA") or (home / "AppData" / "Local"))

    changes: list[str] = []
    common_exclude_exts = {
        ".pyc", ".pyo", ".log", ".pid", ".bak", ".orig", ".tmp",
        ".sqlite", ".sqlite3", ".db", ".asar", ".exe", ".zip", ".jsonl",
    }

    # 1. Sync plugins/gemini-catgirl-pet (overlay, excluding raw_hd drafts & caches)
    overlay_tree(
        src_root=plugins_src / "gemini-catgirl-pet",
        dst_root=repo_root / "plugins" / "gemini-catgirl-pet",
        repo_root=repo_root,
        dry_run=args.dry_run,
        changes=changes,
        exclude_dirs={".git", "node_modules", "__pycache__", ".venv", "assets/raw_hd"},
        exclude_files={".DS_Store", "Thumbs.db"},
        exclude_exts=common_exclude_exts,
    )

    # 2. Sync plugins/obsidian-prism (overlay runtime files; preserve repo-only dev/test/workbench dirs)
    overlay_tree(
        src_root=plugins_src / "obsidian-prism",
        dst_root=repo_root / "plugins" / "obsidian-prism",
        repo_root=repo_root,
        dry_run=args.dry_run,
        changes=changes,
        exclude_dirs={".git", ".github", "node_modules", "__pycache__", ".venv"},
        exclude_files={
            "config.json",
            "repo-meta.json",
            ".bundle-cache.json",
            ".daemon.pid",
            ".patched-shortcuts.json",
            ".relaunch-prompt-state.json",
            "daemon.log",
            "watch.log",
            ".DS_Store",
            "Thumbs.db",
        },
        exclude_exts=common_exclude_exts,
    )

    # 3. Sync presets/agy-powertools (custom.css + strict-allowlist settings.preset.json)
    pt_dir = plugin_data_src / "agy-powertools"
    copy_if_changed(
        pt_dir / "custom.css",
        repo_root / "presets" / "agy-powertools" / "custom.css",
        repo_root,
        args.dry_run,
        changes,
    )
    pt_settings_src = pt_dir / "settings.json"
    if pt_settings_src.is_file():
        pt_live = json.loads(pt_settings_src.read_text(encoding="utf-8-sig"))
        pt_clean = filter_allowlisted_json(
            pt_live,
            AGY_POWERTOOLS_SAFE_KEYS,
            AGY_POWERTOOLS_FORCED_SAFE_DEFAULTS,
            "agy-powertools/settings.json",
        )
        formatted = (json.dumps(pt_clean, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        write_if_changed(
            repo_root / "presets" / "agy-powertools" / "settings.preset.json",
            formatted,
            repo_root,
            args.dry_run,
            changes,
        )

    # 4. Sync presets/obsidian-prism/config.preset.json (strict-allowlist)
    prism_cfg_src = plugins_src / "obsidian-prism" / "config.json"
    if prism_cfg_src.is_file():
        prism_live = json.loads(prism_cfg_src.read_text(encoding="utf-8-sig"))
        prism_clean = filter_allowlisted_json(
            prism_live,
            OBSIDIAN_PRISM_SAFE_KEYS,
            {},
            "obsidian-prism/config.json",
        )
        formatted = (json.dumps(prism_clean, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        write_if_changed(
            repo_root / "presets" / "obsidian-prism" / "config.preset.json",
            formatted,
            repo_root,
            args.dry_run,
            changes,
        )

    # 5. Sync presets/gemini-catgirl-pet/settings.preset.json (strict-allowlist portable keys, strip posX/posY)
    pet_settings_src = plugin_data_src / "gemini-catgirl-pet" / "settings.json"
    if pet_settings_src.is_file():
        pet_live = json.loads(pet_settings_src.read_text(encoding="utf-8-sig"))
        pet_clean = {k: pet_live.get(k, default) for k, default in PET_PORTABLE_DEFAULTS.items()}
        formatted = (json.dumps(pet_clean, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        write_if_changed(
            repo_root / "presets" / "gemini-catgirl-pet" / "settings.preset.json",
            formatted,
            repo_root,
            args.dry_run,
            changes,
        )

    # 6. Optional: sync boot-animation/ai-boot-animations source & preset (zero MP4/PNG media)
    if not args.skip_boot:
        if args.boot_dir:
            boot_dir = pathlib.Path(args.boot_dir)
        elif pathlib.Path("D:\\AIBootAnimations\\AIBootAnimations").is_dir():
            boot_dir = pathlib.Path("D:\\AIBootAnimations\\AIBootAnimations")
        else:
            boot_dir = localappdata / "AIBootAnimations"

        if boot_dir.is_dir():
            aiba_dst = repo_root / "boot-animation" / "ai-boot-animations"
            for fname in ("LICENSE", "build.ps1", "install.ps1", "uninstall.ps1"):
                copy_if_changed(boot_dir / fname, aiba_dst / fname, repo_root, args.dry_run, changes)

            # Sync src/ while preserving the GPL-3.0 §5(a) local modification note in AIBootAnimations.cs
            src_dir = boot_dir / "src"
            if src_dir.is_dir():
                for item in sorted(src_dir.rglob("*")):
                    if not item.is_file() or item.is_symlink():
                        continue
                    if item.suffix.lower() in common_exclude_exts:
                        continue
                    rel_item = item.relative_to(src_dir)
                    dst_item = aiba_dst / "src" / rel_item
                    if rel_item.as_posix() == "AIBootAnimations.cs":
                        cs_text = item.read_text(encoding="utf-8-sig")
                        marker = "// 本程序以 GNU GPL v3 发布，见 LICENSE。修改版同样以 GPL-3.0 授权，并保留原作者署名。"
                        mod_note = (
                            "//   2026-12-25（Lafivibe 本地定制）：新增 introSpeed 开屏播放倍速配置（默认 1.5x，循环背景保持 1.0x），\n"
                            "//     并移植开屏阶段按 Esc 键快速跳过（仅目标应用或浮层位于前台时生效，避免误触其他窗口）。\n"
                            "//\n"
                        )
                        if "2026-12-25（Lafivibe 本地定制）" not in cs_text:
                            if marker not in cs_text:
                                raise RuntimeError("GPL-3.0 marker missing in AIBootAnimations.cs; refusing to drop modification notice.")
                            cs_text = cs_text.replace(marker, mod_note + marker, 1)
                        write_if_changed(dst_item, cs_text.encode("utf-8"), repo_root, args.dry_run, changes)
                    else:
                        copy_if_changed(item, dst_item, repo_root, args.dry_run, changes)

            overlay_tree(
                src_root=boot_dir / "assets",
                dst_root=aiba_dst / "assets",
                repo_root=repo_root,
                dry_run=args.dry_run,
                changes=changes,
                exclude_dirs={".git", "__pycache__"},
                exclude_files={"intro-last.png", "intro_sword-last.png", "intro-last.skip"},
                exclude_exts=common_exclude_exts | {".mp4", ".webm", ".wav", ".png", ".skip"},
            )

        boot_cfg_src = appdata / "AIBootAnimations" / "settings.json"
        boot_cfg_dst = repo_root / "boot-animation" / "ai-boot-animations" / "settings.preset.json"
        if boot_cfg_src.is_file():
            live_boot_obj = json.loads(boot_cfg_src.read_text(encoding="utf-8-sig"))
            existing_boot_obj = None
            if boot_cfg_dst.is_file():
                try:
                    existing_boot_obj = json.loads(boot_cfg_dst.read_text(encoding="utf-8-sig"))
                except Exception:
                    existing_boot_obj = None
            if live_boot_obj != existing_boot_obj:
                formatted = (json.dumps(live_boot_obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
                write_if_changed(boot_cfg_dst, formatted, repo_root, args.dry_run, changes)

    if changes:
        for line in changes:
            print(line)
        print(f"Total changed file(s): {len(changes)}")
    else:
        print("Workspace is already up to date with local Antigravity customizations.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
