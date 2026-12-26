# Antigravity UI Tools

一套面向 **Google Antigravity Desktop（Windows 10/11）** 的个人界面与桌面交互定制工具集（Monorepo），将自研全桌面 AI 娘桌宠、`obsidian-prism` 深度二开光学界面、`agy-powertools` 自定义 CSS 与 Codex 风格预设，以及遵循原项目无视频分发规范的四合一开机动画源码统一管理，支持跨设备一键部署、日常反向同步与安全回滚。

---

## 模块总览

| 目录 | 模块 | 说明 | 默认安装 |
| :--- | :--- | :--- | :---: |
| [`plugins/gemini-catgirl-pet/`](./plugins/gemini-catgirl-pet) | **Gemini 猫娘 & 10 角色全桌面桌宠** | 100% 自研零 Hook Sidecar 插件：10 套 4K 高清 2 头身 Q 版 AI 娘全动作帧图集、全桌面无任务栏/托盘/Dock 悬浮窗、顶栏右上角状态微点开关、毛玻璃单气泡事件提醒 | ✅ |
| [`plugins/obsidian-prism/`](./plugins/obsidian-prism) | **`obsidian-prism` 深度二开版** | 基于 [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism) `v1.0.8-beta.3`（GPL-3.0）二开：输入框顶部 10 角色 AI 娘队列舞台（v6）、思考强度滑条 9 大模型家族专属配色与跑步小人、编排器 Carbon/Neon 识别修复、Side Question 独立光学流光、侧边栏 Markdown 中文路径图片内联修复 | ✅ |
| [`presets/agy-powertools/`](./presets/agy-powertools) | **`agy-powertools` 自定义样式与预设** | 搭配 [`WhiteBr1ck/agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools) 使用：`custom.css`（侧栏防挤压折行 + 隐藏随机端口反复弹出的状态角标 + 浅色 Crystal 冰晶四芒星 Ultra 徽章）与脱敏后的 Codex 紧凑工作台预设 | ✅ |
| [`presets/obsidian-prism/`](./presets/obsidian-prism) & [`presets/gemini-catgirl-pet/`](./presets/gemini-catgirl-pet) | **插件脱敏配置预设** | 与 `agy-powertools` 零冲突共存的 Crystal / Prism 开关预设，以及跨屏幕安全的桌宠默认配置 | ✅ |
| [`boot-animation/ai-boot-animations/`](./boot-animation/ai-boot-animations) | **四合一开机动画 + 10% 循环动态背景（主力）** | 基于 [`wynneceles/ai-boot-animations`](https://github.com/wynneceles/ai-boot-animations) `aio-win-v1.1.0`（GPL-3.0）二开：新增 `1.5x` 开屏倍速与前台 `Esc` 跳过补丁；**仓库零 `.mp4` 视频**，安装脚本自动从原作者 Releases 拉取原版素材并用系统自带 `.NET Framework csc.exe` 免 SDK 编译 | 可选（`-WithBootAnimation`） |
| [`boot-animation/gemini-motion-webgl/`](./boot-animation/gemini-motion-webgl) | **Gemini 猫娘 WebGL2 启动动画源码（归档）** | 参考 `gpt-dragon-motion` 的纯代码复现方式：仅保留 WebGL2 着色器源码、特写母图与外部单窗 Hook，无大体积 `.mp4` / `.asar`，按需本地 `render.py` 复现导出 | 归档源码 |

---

## 环境前置

- **Antigravity Desktop**（Windows 10 / 11，推荐 `2.42+`）
- **Node.js 22+**（供 `obsidian-prism` 与 `gemini-catgirl-pet` Sidecar 运行）
- **Python 3.11+**（供 `gemini-catgirl-pet` 桌面悬浮窗运行，需安装 `PySide6`、`Pillow`、`numpy`；可通过环境变量 `GEMINI_PET_PYTHONW` 或 `GEMINI_PET_PYTHON` 指定解释器，默认自动探测系统/用户级 Python）
- **可选但推荐**：先安装上游 [`WhiteBr1ck/agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools)，本套件会自动写入配套 `custom.css` 与 Codex 风格 `settings.json`

---

## 快速安装与回滚

在仓库根目录打开 PowerShell：

```powershell
# 1. 仅部署 UI 插件与配置预设（自动先备份原配置到 ~/.gemini/backups/）
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1

# 2. 若需覆盖已有的预设配置（custom.css / config.json / settings.json）
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -ForcePresets

# 3. 同时编译并部署四合一开机动画（自动从 wynneceles/ai-boot-animations Releases 拉取原版视频）
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -WithBootAnimation

# 4. 仅预演检查，不写入任何文件
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -DryRun
```

卸载与回滚：

```powershell
# 卸载本套件部署的插件并在 config.json 中停用
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1

# 或指定安装时生成的备份目录一键还原
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1 -RestoreBackup "$HOME\.gemini\backups\antigravity-ui-tools-<timestamp>"
```

---

## 日常维护与双向同步（本机运行态 → 工作区 → GitHub）

平时在 Antigravity 内调整了 `agy-powertools` 的 `custom.css` / 设置、`obsidian-prism` 开关、桌宠配置或开机动画源码后，可直接一键回抽脱敏到本工作区并自动通过隐私门禁：

```powershell
# 1. 预演查看本机运行态有哪些改动会回抽到工作区
powershell -ExecutionPolicy Bypass -File .\scripts\sync-from-local.ps1 -DryRun

# 2. 执行反向同步（自动剥离账号/WebDAV/代理/屏幕坐标等隐私与本机字段，并运行 verify-privacy.py）
powershell -ExecutionPolicy Bypass -File .\scripts\sync-from-local.ps1

# 3. 核对 diff 后提交并推送到 GitHub
git diff
git add -A; git commit -m "chore: sync local UI customizations"; git push
```

---

## 隐私检查与本地测试

在推送或修改仓库前，运行内置隐私与体积门禁检查及插件单测：

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
python .\scripts\verify-privacy.py
node --test .\plugins\gemini-catgirl-pet\tests\test_pet_hybrid.mjs
node --test .\plugins\obsidian-prism\test\orchestrator-carbon-codex-compat.test.mjs .\plugins\obsidian-prism\test\dual-mascot-rig.test.mjs
```

---

## 许可证与上游致谢

本仓库根目录包含 [`LICENSE`](./LICENSE) 与 [`NOTICE`](./NOTICE)，代码与可分离立绘资产严格分权声明：

- **自研脚本、预设与独立插件代码**（`scripts/`、`presets/`、`plugins/gemini-catgirl-pet/` 代码、`boot-animation/gemini-motion-webgl/` 代码）：采用 **MIT License**。
- **`plugins/obsidian-prism/`（程序代码）**：基于 [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism) 二次开发，遵循 **GNU GPL-3.0**（不附加任何额外限制），完整保留上游 `LICENSE`、`NOTICE` 与 `THIRD_PARTY_NOTICES.md`。
- **`boot-animation/ai-boot-animations/`（程序代码与素材分离）**：程序源码基于 [`wynneceles/ai-boot-animations`](https://github.com/wynneceles/ai-boot-animations) 修改，遵循 **GNU GPL-3.0**（不附加任何额外限制）并在 `src/AIBootAnimations.cs` 头部标注 `2026-12-25` 修改记录；上游动画视频素材遵循 **CC BY-NC-ND 4.0**，本仓库不存储也不再分发任何视频文件，仅在安装时由用户直接从原作者官方 Releases 获取。
- **`presets/agy-powertools/`**：配合 [`WhiteBr1ck/agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools) 使用，不包含其插件本体源码。
- **可分离 AI 拟人同人立绘数据**：`plugins/gemini-catgirl-pet/assets/sprites*`、`plugins/obsidian-prism/assets/custom-mascots/` 与 `plugins/obsidian-prism/assets/effort-runners/` 为独立、可替换的非代码图像数据（不与 GPL-3.0 代码绑定，用户可自由替换任意自绘素材），详见 [`NOTICE`](./NOTICE)。
