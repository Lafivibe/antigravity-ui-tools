# Antigravity × Gemini 启动动画源码

本工程基于 WebGL 2 与 HTML5 Canvas 2D 实时合成 10 秒确定性启动动画与无缝循环壁纸，架构与 `gpt-dragon-motion` 保持一致。

慢加载时使用同一场景的 `Gemini-Wait.mp4` 接续主片。主片结束点 `boot t=10` 与等待段起点 `wallpaper t=0` 使用相同的角色姿态、光照、星轨与字幕，等待段周期为 10 秒。字幕仅提示正在等待工作区，真实就绪由播放器判断，应用可用后可随时退出等待段。

## 文件职责

| 文件 | 职责说明 |
| --- | --- |
| `assets/gemini-original.webp` | Gemini 猫娘原始全身设定图参考 |
| `assets/portrait.png` | 基于猫娘原设精修的 1664 × 944 暗调右侧单眼（左侧玫粉瞳孔）特写母图 |
| `assets/relief.png` | `src/prepare.py` 提取的多尺度轮廓线、光晕与低频浮雕贴图 |
| `assets/mark.svg` | 左上角 Antigravity × Gemini 星轨四角星徽标 |
| `src/eye.js` | 针对 `portrait.png` 亚像素标定的 Hermite 上下眼睑开合曲线与玫粉虹膜反光 |
| `src/portrait.js` | 斜向线框网格显影、材质上色、猫耳微动、发丝波浪与呼吸形变着色器 |
| `src/hud.js` | 左侧 `Antigravity` 顶栏、星轨、`Gemini` 描边扫光金属字、副标题与终端状态 |
| `src/scene.js` | WebGL 2 + 2D 星尘雾气合成，暴露确定性 `window.renderAt(t)` |
| `src/sound.py` | 合成 48 kHz 立体声轻量启动泛音 `boot-cue.wav` |
| `render.py` | 调用无头浏览器与 FFmpeg 逐帧导出 BT.709 H.264 视频并自动校验流参数 |

## 本地预览与重新导出

在本目录打开 PowerShell：

```powershell
# 浏览器实时预览（?mode=boot 为启动版，?mode=wallpaper 为 10 秒无缝循环版）
python -m http.server 8765 --bind 127.0.0.1

# 重新生成轮廓浮雕贴图与轻音效并导出 1080p60 启动片
python src/prepare.py
python src/sound.py checks/boot-cue.wav --force
python render.py --mode boot --duration 10 --fps 60 --width 1920 --height 1080 --image-format png --crf 15 --audio checks/boot-cue.wav --output ../Gemini-Startup.mp4 --force

# 导出与启动片同相位接续的无声等待段
python render.py --mode wallpaper --duration 10 --fps 60 --width 1920 --height 1080 --image-format png --crf 15 --output ../Gemini-Wait.mp4 --force
```

## 紧凑窗口构图

`--layout compact --width 1440 --height 1080` 使用独立的 4∶3 构图。人物从 1920×1080 渲染平面等比截取 x=480 至1920，标题和识别信息在1440×1080空间重新排版。主要标题约在 x=190 至670，粉眼约在 x=1120，适合播放器以覆盖方式显示到1.14至1.6的窗口比例。角标及底部署名在极端比例会被裁切。

```powershell
python render.py --layout compact --mode boot --width 1440 --height 1080 --fps 60 --duration 10 --image-format png --crf 15 --output ../media/compact/Gemini-Startup.mp4 --force
python render.py --layout compact --mode wallpaper --width 1440 --height 1080 --fps 60 --duration 10 --image-format png --crf 15 --output ../media/compact/Gemini-Wait.mp4 --force
python checks/check_compact.py
```

`check_compact.py` 检查原始循环和衔接、编码后的衔接、全片解码以及旧16∶9构图逐像素回归。检查依赖本次源码备份 `backup/compact-20261118-195719`。
