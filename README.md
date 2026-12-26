# Antigravity UI Tools

面向 **Google Antigravity Desktop（Windows 10 / 11）** 的桌面伴侣与界面定制工具集，整合 10 角色全桌面悬浮桌宠、`Obsidian Prism` 模型主题化扩展、`agy-powertools` 工作台样式预设与启动过场动画。

<p>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-2563eb?style=flat-square" alt="Platform: Windows 10 / 11" />
  <img src="https://img.shields.io/badge/Antigravity-2.42%2B-334155?style=flat-square" alt="Antigravity 2.42+" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT%20%2F%20GPL--3.0-475569?style=flat-square" alt="License: MIT / GPL-3.0" /></a>
</p>

> 本仓库为独立个人开源项目，与 Google LLC 无隶属、赞助或官方背书关系；文中提及的 “Antigravity” 与 “Google” 仅用于说明适用环境。

---

## 预览

<p align="center">
  <img src="./docs/assets/ui-overview.png" width="100%" alt="Antigravity UI Tools 整体使用界面预览：Crystal 浅色主题、输入框顶部 10 角色舞台、侧栏冰晶 Ultra 徽章、顶栏桌宠开关与全桌面悬浮桌宠" /><br />
  <sub>整体界面预览：Crystal 浅色主题、输入框顶部 10 角色舞台、侧栏冰晶 Ultra 徽章、顶栏桌宠开关与右下角全桌面悬浮桌宠</sub>
</p>

<p align="center">
  <img src="./plugins/gemini-catgirl-pet/assets/qa/ui_qa_character_switch_grid.png" width="100%" alt="AI 角色立绘切换与迷你图标预览" />
</p>

<table>
  <tr>
    <td width="58%" align="center">
      <img src="./plugins/gemini-catgirl-pet/assets/qa/ui_qa_codex_desktop_running.png" width="100%" alt="任务运行态毛玻璃气泡与状态角标" /><br />
      <sub>任务运行态毛玻璃气泡与状态角标</sub>
    </td>
    <td width="42%" align="center">
      <img src="./plugins/gemini-catgirl-pet/assets/qa/ui_qa_codex_desktop_menu.png" width="100%" alt="右键快捷菜单" /><br />
      <sub>右键快捷菜单：活跃会话跳转、尺寸与收起切换</sub>
    </td>
  </tr>
</table>

---

## 功能与模块说明

### 1. 全桌面 AI 角色悬浮桌宠 ([`plugins/gemini-catgirl-pet`](./plugins/gemini-catgirl-pet))

- **10 套 Q 版角色动作图集**：内置 Gemini 猫娘、Claude 橙娘、GPT 白龙娘、DeepSeek 鲸鱼娘、Grok 金发娘、Kimi 月娘、Qwen 千问娘、GLM 狐娘、混元娘、MiniMax 海螺娘共 10 位 2 头身角色，涵盖待机、左右行走、编码工作、等待确认、完成庆祝、代码审查、异常提示与拖拽悬空动作帧。
- **会话状态联动与一键跳转**：通过 Antigravity 原生 Sidecar 随客户端自动启动，只读跟踪当前会话的运行、待确认与完成事件，通过顶部毛玻璃气泡与可选提示音实时提醒；左键点击桌宠或气泡即可唤起主窗口并跳转到对应会话。
- **无干扰桌面悬浮层**：基于 `PySide6` 透明分层窗口（`WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`），支持多显示器自由拖拽与位置记忆，不占用任务栏、`Alt+Tab` 或桌面 Dock；支持一键收起为迷你圆角图标，也可点击 Antigravity 顶栏右上角微点按钮随时显示或隐藏。

### 2. Obsidian Prism 定制扩展版 ([`plugins/obsidian-prism`](./plugins/obsidian-prism))

基于上游 [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism)（`v1.0.8-beta.3`）构建，保留四套深浅光学配色（深空黑曜、暖炭玄岩、白昼冷晶、暖白画册）、512K 上下文用量试管、元素周期表模型选择器、Omni 大文件检视台与思考过程转译等基础能力，并包含以下扩展：

- **输入框顶部 10 角色互动舞台**：将输入框上方的伙伴扩展为 10 位 AI 拟人角色队列，自适应标准会话窗、窄宽度分屏与首页欢迎布局。
- **9 大模型家族专属推理滑块**：思考强度滑块随当前选中的模型家族（Gemini、Claude、OpenAI、DeepSeek、Grok、Kimi、Qwen、GLM、MiniMax）自动切换主题色与奔跑小人，并补齐 Orchestrator（Carbon / Neon / Argon）多行强度识别。
- **侧边提问局部流光与图片预览修复**：为 Side Question 与子代理面板补充局部呼吸流光，并修复侧边栏 Markdown 预览中含中文路径或二次 URL 编码的本地图片显示问题。
- **Monorepo 本地热同步支持**：插件内 Git 状态检查与热重载直接兼容本仓库 `plugins/obsidian-prism` 子目录结构。

### 3. 工作台配套样式与默认预设 ([`presets/`](./presets))

面向 [`WhiteBr1ck/agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools) 与本仓库插件提供配套样式与默认配置：

- **[`presets/agy-powertools/custom.css`](./presets/agy-powertools/custom.css)**：修复新版客户端下左侧栏「插件 / Powertools / 进行中」同行横向挤压问题；为浅色（Crystal）界面定制 Google AI Ultra 冰晶柔光胶囊徽章与四芒星标识；隐藏随本地随机端口变化反复弹出的快捷状态提示浮卡。
- **跨插件协调默认配置**：提供 `agy-powertools`、`obsidian-prism` 与 `gemini-catgirl-pet` 的配套默认开关（`*.preset.json`），避免侧栏、输入框皮肤或配额组件在同一界面重复叠加。

### 4. 启动过场动画与动态背景 ([`boot-animation/`](./boot-animation))

- **[`boot-animation/ai-boot-animations/`](./boot-animation/ai-boot-animations)**：基于 [`wynneceles/ai-boot-animations`](https://github.com/wynneceles/ai-boot-animations)（`aio-win-v1.1.0`）修改，支持 Antigravity、Claude、ChatGPT、DeepSeek 桌面端开屏动画与 10% 透明度动态背景循环，新增 **`1.5x` 开屏播放倍速**（循环背景保持 `1.0x`）与**前台 `Esc` 键快速跳过**。构建调用系统自带 `.NET Framework csc.exe`，无需额外安装 .NET SDK；执行安装脚本时直接从上游官方 Releases 下载原版视频素材。
- **[`boot-animation/gemini-motion-webgl/`](./boot-animation/gemini-motion-webgl)**：10 秒 `1920×1080 60fps` WebGL2 启动动画源码工程，包含线框扫描、眨眼与星芒实时着色器（`art/`）以及客户端主窗口加载层的外部挂载脚本（`native/`），可在浏览器直接预览或通过 `render.py` 重新渲染成片。

---

## 目录结构

```text
antigravity-ui-tools/
├── plugins/
│   ├── gemini-catgirl-pet/        # 全桌面 10 角色悬浮桌宠插件（Node Sidecar + PySide6）
│   └── obsidian-prism/            # Obsidian Prism 定制扩展版（GPL-3.0）
├── presets/
│   ├── agy-powertools/            # custom.css 与 settings.preset.json
│   ├── obsidian-prism/            # config.preset.json
│   └── gemini-catgirl-pet/        # settings.preset.json
├── boot-animation/
│   ├── ai-boot-animations/        # 四合一启动动画修改源码（GPL-3.0，不含视频素材）
│   └── gemini-motion-webgl/       # WebGL2 启动动画源码与外部挂载脚本
├── scripts/
│   ├── install.ps1                # 部署插件与预设（安装前自动备份）
│   ├── uninstall.ps1              # 卸载插件或从备份目录还原
│   ├── sync-from-local.ps1        # 将本机运行目录改动回抽到工作区
│   ├── sync_from_local.py         # 白名单过滤与增量同步实现
│   └── verify-privacy.py          # 密钥、个人路径、图片元数据与合规检查
├── LICENSE
└── NOTICE
```

---

## 环境要求

- **操作系统**：Windows 10 / 11
- **宿主客户端**：Google Antigravity Desktop（建议 `2.42+`）
- **Node.js**：`22+`（运行 `obsidian-prism` 与 `gemini-catgirl-pet` Sidecar）
- **Python**：`3.11+`（运行桌宠悬浮窗），安装依赖：
  ```powershell
  pip install PySide6 Pillow numpy
  ```
  脚本默认自动探测 `PATH` 及常见安装目录中的 Python，也可通过环境变量 `GEMINI_PET_PYTHONW` 或 `GEMINI_PET_PYTHON` 手动指定解释器路径。
- **可选依赖**：如希望应用 `presets/agy-powertools/` 中的配套样式与设置，建议先安装上游 [`WhiteBr1ck/agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools)。

---

## 安装、同步与卸载

> 执行 `install.ps1` 或 `uninstall.ps1` 前请先完全退出 Antigravity Desktop，以免后台进程占用插件目录。

### 安装与部署

在仓库根目录打开 PowerShell，每次安装会自动先将现有配置与插件备份至 `~/.gemini/backups/antigravity-ui-tools-<timestamp>`：

```powershell
# 1. 部署插件与默认预设（默认保留本机已有的配置文件）
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1

# 2. 用仓库内的预设覆盖本机已有配置（custom.css / config.json / settings.json）
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -ForcePresets

# 3. 同时编译并部署四合一启动动画（自动从上游 Releases 拉取原版视频素材）
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -WithBootAnimation

# 4. 仅预演检查，不写入任何文件
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -DryRun
```

### 日常改动回抽同步

平时在客户端里修改了 Powertools 样式、插件开关或源码后，可按白名单将改动回抽到工作区并自动检查隐私信息，再提交推送：

```powershell
# 预演查看本机与工作区的差异
powershell -ExecutionPolicy Bypass -File .\scripts\sync-from-local.ps1 -DryRun

# 执行同步并运行隐私检查
powershell -ExecutionPolicy Bypass -File .\scripts\sync-from-local.ps1

# 确认改动后提交推送
git diff
git add -A; git commit -m "chore: sync local UI customizations"; git push
```

### 卸载与备份还原

```powershell
# 卸载本仓库部署的插件并清理 config.json 条目（附带 -RemoveBootAnimation 可一并卸载启动动画）
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1

# 或指定安装时生成的备份目录一键还原到安装前状态
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1 -RestoreBackup "$HOME\.gemini\backups\antigravity-ui-tools-<timestamp>"
```

---

## 本地测试与检查

修改代码或准备提交前，可运行隐私与合规检查及内置单测：

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
python .\scripts\verify-privacy.py
node --test .\plugins\gemini-catgirl-pet\tests\test_pet_hybrid.mjs
node --test .\plugins\obsidian-prism\test\orchestrator-carbon-codex-compat.test.mjs .\plugins\obsidian-prism\test\dual-mascot-rig.test.mjs
```

---

## 许可证与致谢

本仓库完整许可条款与上游署名见根目录 [`LICENSE`](./LICENSE) 与 [`NOTICE`](./NOTICE)：

- **自研脚本、预设与独立代码**（`scripts/`、`presets/`、`plugins/gemini-catgirl-pet/` 代码、`boot-animation/gemini-motion-webgl/` 代码）：采用 **MIT License**。
- **[`plugins/obsidian-prism/`](./plugins/obsidian-prism)**（程序代码）：基于 [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism) 修改，遵循 **GNU GPL-3.0**，完整保留上游 `LICENSE`、`NOTICE` 与 `THIRD_PARTY_NOTICES.md`。
- **[`boot-animation/ai-boot-animations/`](./boot-animation/ai-boot-animations)**：程序源码基于 [`wynneceles/ai-boot-animations`](https://github.com/wynneceles/ai-boot-animations) 修改，遵循 **GNU GPL-3.0**（修改记录标注于 `src/AIBootAnimations.cs` 头部）；上游视频素材遵循 **CC BY-NC-ND 4.0**，本仓库不存储也不再分发任何视频文件，安装时直接从原作者官方 Releases 获取。
- **[`presets/agy-powertools/`](./presets/agy-powertools)**：配合 [`WhiteBr1ck/agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools) 使用，不包含其插件源码。
- **可分离角色立绘数据**：`plugins/gemini-catgirl-pet/assets/sprites*`、`plugins/obsidian-prism/assets/custom-mascots/` 与 `plugins/obsidian-prism/assets/effort-runners/` 为独立、可替换的非代码图像素材，仅限个人非商业桌面展示，用户可自由替换为任意自绘立绘。
