# Gemini 猫娘桌宠 (`gemini-catgirl-pet`)

1:1 对齐 **OpenAI Codex 官方桌面宠物** 的零钩子纯只读混合架构：

- **默认随 Antigravity 自动启用**：通过 Antigravity 原生 `sidecars/pet/sidecar.json` 自动拉起，无需手动启动，也不依赖 `hooks.json`（插件页无黄色钩子警告，零工具调用开销）。
- **全桌面自由悬浮 + 零 Dock / 任务栏 / 托盘图标**：可在整个 4K 桌面/多屏任意拖动，底层强制 `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`，绝不挤占任务栏、Alt+Tab 或 Nexus Dock。
- **Antigravity 顶栏右上角内置开关**：辅助侧栏按钮旁提供一枚极简猫娘星标按钮（带状态微点），一键显示 / 隐藏全桌面猫娘。

## 交互方式

- **左键单击猫娘或气泡**：置顶唤起 Antigravity 并直达对应的等待 / 完成 / 活跃对话，同时清除绿色未读 `✓` 角标。
- **左键拖拽**：全桌面自由移动（左右拖拽播放奔跑动作，位置自动记忆且支持副屏）。
- **右键极简菜单**：活跃对话跳转、`打开 Antigravity`、大小（`小` / `中` / `大`）、`收起为小图标` ↔ `展开完整猫娘`、`提示音` 开关、`重置位置`、`隐藏桌宠`。
- **管理入口**：`[gemini-catgirl-pet](customization://gemini-catgirl-pet)`。

## 验证命令

```powershell
node --test "$HOME\.gemini\config\plugins\gemini-catgirl-pet\tests\test_pet_hybrid.mjs"
```
