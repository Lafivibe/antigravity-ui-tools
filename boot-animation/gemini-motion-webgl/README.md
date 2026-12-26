# Antigravity × Gemini · 让灵感升空

这段 10 秒、1920 × 1080、60 fps 启动动画用于 Windows 上的 **Antigravity**，在构图、光影与实时代码动效上完整对齐此前的 ChatGPT 龙娘（Codex 启动动画）与 DeepSeek 动态壁纸。

底部 Nexus 图标直接打开 Antigravity。现已升级为**跨版本免受更新影响**的原生单窗口方案：仅在 `app.asar` 入口文件顶部注入 1 行容错引导代码，其余窗口几何、覆盖层加载、淡出释放和三层回退逻辑全部托管在外部 `native/runtime-hook.cjs` 中；原版影片在 Antigravity 主窗口自己的加载层里静音播放。加载超过 10 秒会接续 `Gemini-Wait.mp4`；工作区可用时，视频层淡出并释放。已有工作窗口时，点击图标可回到它。按 `Esc` 可跳过动画。

首次启动继续使用居中的 16∶9 工作区，最大为 1920×1080，小屏幕等比缩小。启动结束后可自由调整窗口大小。

后台常驻守护 `AntigravityStartupGuardian`（`native/startup-guardian.mjs` + Windows 计划任务）实时监听安装目录变化：每次官方自动更新覆盖 `app.asar` 后，会自动校验 Electron Fuse 安全标志、备份新版原厂 `app.asar` 至 `native/backups/`（保留最近 3 个版本）、生成仅含 1 行引导的新包并在 `app.asar` 未被占用或应用退出释放锁后原子替换。状态记录在 `native/install-status.json`（`waiting-for-exit` 表示应用运行中正等待退出替换，`installed` 表示已生效，`fuse-blocked` 表示官方启用了 ASAR 校验已安全放弃改动）。

## 画面与动效构成

- **右侧单眼半脸特写**：基于原画 Gemini 拟人猫娘立绘（`art/assets/gemini-original.webp`）精修为暗黑电影级 3D 半写实特写母图（`art/assets/portrait.png`），忠实保留蓝紫毛绒猫耳、侧边小丸子发髻、四角星发饰、挑染粉紫长发、**猫娘左侧玫粉宝石瞳孔**（金色右眼置于画幅右边界外）、柔和猫系微笑与深蓝金边星扣立领。
- **实时着色器动效**：由 `art/src/portrait.js` 与 `art/src/eye.js` 驱动斜向赛博线框通电扫描、曲面网格过渡、材质上色、Hermite 曲线眼睑闭合 → 睁眼 → 眨眼、虹膜星芒点亮，以及猫耳微动、发丝波浪与呼吸起伏。
- **左侧 Antigravity × Gemini HUD**：由 `art/src/hud.js` 实时绘制顶部 `Antigravity · POWERED BY GOOGLE GEMINI` 识别栏、斜向星轨与四角星芒、逐字描边扫光成型的金属 `Gemini` 主标题、`让灵感升空 / ANTIGRAVITY · AGENTIC STUDIO` 副标题及终端启动状态行。

## 预览、重导出、状态查看与一键回退

- 直接打开同目录 `Gemini-Startup.mp4` 可单独观看（含轻量玻璃泛音启动音效），`Gemini-Preview.jpg` 为成片高清预览帧。
- 单独打开 `Gemini-Wait.mp4` 可观看慢加载时的循环。
- 进入 `art` 目录可启动浏览器实时预览或重新导出成片（详见 `art/README.md`）。
- 运行 `Sync-NativeStart.cmd`（或 `node native/startup-guardian.mjs --status`）可查看当前适配状态或重新启用守护。
- 如需彻底恢复官方原厂加载页并停用守护，先正常退出 Antigravity，再运行同目录 `Restore-OriginalStartup.cmd`（写入 `native/disabled.flag`、注销计划任务并原子还原对应版本原厂 `app.asar`）。程序坞始终保留原应用入口。
