(function () {
  "use strict";

  // Coordinates are in the 1920 × 1080 design space. Caller owns canvas scaling.
  // Periodic over 10 seconds in wallpaper mode; deterministic boot timeline in boot mode.
  const TAU = Math.PI * 2;
  const TITLE = "Gemini";
  const TITLE_X = 108;
  const TITLE_Y = 536;
  const TITLE_WIDTH = 656;
  const TITLE_FONT = 'italic 900 152px "Arial Black", "Segoe UI Black", "Arial", sans-serif';

  function smooth(start, end, value) {
    const amount = Math.max(0, Math.min(1, (value - start) / (end - start)));
    return amount * amount * (3 - 2 * amount);
  }

  function line(ctx, x1, y1, x2, y2, color, width) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function tracking(ctx, text, x, y, spacing) {
    for (const letter of text) {
      ctx.fillText(letter, x, y);
      x += ctx.measureText(letter).width + spacing;
    }
  }

  // Signature four-point concave Gemini star spark with soft prismatic halo.
  function spark(ctx, x, y, brightness, size) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const halo = ctx.createRadialGradient(x, y, 0, x, y, size * 4.0);
    halo.addColorStop(0, "rgba(236,246,255," + brightness * 0.62 + ")");
    halo.addColorStop(0.28, "rgba(154,188,255," + brightness * 0.24 + ")");
    halo.addColorStop(0.62, "rgba(232,140,225," + brightness * 0.10 + ")");
    halo.addColorStop(1, "rgba(120,160,255,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(x - size * 4.2, y - size * 4.2, size * 8.4, size * 8.4);

    ctx.beginPath();
    ctx.moveTo(x - size, y);
    ctx.quadraticCurveTo(x - 1.3, y - 1.2, x, y - size * 0.86);
    ctx.quadraticCurveTo(x + 1.3, y - 1.2, x + size, y);
    ctx.quadraticCurveTo(x + 1.3, y + 1.2, x, y + size * 0.86);
    ctx.quadraticCurveTo(x - 1.3, y + 1.2, x - size, y);
    ctx.fillStyle = "rgba(244,249,255," + brightness + ")";
    ctx.fill();
    ctx.restore();
  }

  function drawOrbit(ctx, phase, opacity) {
    ctx.save();
    ctx.globalAlpha *= opacity;
    ctx.translate(442, 482);
    ctx.rotate(-0.145);
    ctx.beginPath();
    ctx.ellipse(0, 0, 358, 74, 0, 0, TAU);
    ctx.strokeStyle = "rgba(154,186,248,0.20)";
    ctx.lineWidth = 0.9;
    ctx.stroke();

    const angle = phase - 0.72;
    const trail = ctx.createLinearGradient(
      Math.cos(angle - 0.5) * 358,
      Math.sin(angle - 0.5) * 74,
      Math.cos(angle) * 358,
      Math.sin(angle) * 74
    );
    trail.addColorStop(0, "rgba(150,185,255,0)");
    trail.addColorStop(0.6, "rgba(182,196,255,0.36)");
    trail.addColorStop(1, "rgba(246,198,255,0.68)");
    ctx.beginPath();
    ctx.ellipse(0, 0, 358, 74, 0, angle - 0.50, angle);
    ctx.strokeStyle = trail;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    spark(ctx, Math.cos(angle) * 358, Math.sin(angle) * 74, 0.95, 11);
    ctx.restore();
  }

  function drawTitle(ctx, time, loop, phase) {
    const outline = loop ? 1 : smooth(2.40, 3.48, time);
    const fill = loop ? 1 : smooth(3.02, 4.10, time);
    if (outline <= 0) return;

    ctx.save();
    ctx.font = TITLE_FONT;
    ctx.textBaseline = "alphabetic";
    const naturalWidth = ctx.measureText(TITLE).width;
    ctx.translate(TITLE_X, TITLE_Y);
    ctx.scale(TITLE_WIDTH / naturalWidth, 1);

    // Per-letter holographic contour trace followed by one continuous metallic fill scan.
    let position = 0;
    for (let index = 0; index < TITLE.length; index += 1) {
      const glyph = TITLE[index];
      const width = ctx.measureText(glyph).width;
      const progress = loop ? 1 : smooth(2.40 + index * 0.105, 3.04 + index * 0.082, time);
      ctx.save();
      ctx.beginPath();
      ctx.rect(position - 24, -162, (width + 48) * progress, 194);
      ctx.clip();
      ctx.strokeStyle = "rgba(188,214,255," + outline * 0.66 + ")";
      ctx.lineWidth = 1.2;
      ctx.strokeText(glyph, position, 0);
      ctx.restore();
      position += width;
    }

    // Cool pearl-silver to periwinkle-lavender & subtle rose-ice metallic chrome gradient.
    const metal = ctx.createLinearGradient(0, -132, naturalWidth * 0.55, 16);
    metal.addColorStop(0, "#f6fbff");
    metal.addColorStop(0.28, "#d4e2fa");
    metal.addColorStop(0.47, "#ffffff");
    metal.addColorStop(0.53, "#9eabcf");
    metal.addColorStop(0.74, "#cbc8f4");
    metal.addColorStop(1, "#f9ecff");

    ctx.save();
    ctx.beginPath();
    ctx.rect(-32, -172, (naturalWidth + 64) * fill, 208);
    ctx.clip();
    ctx.fillStyle = metal;
    ctx.shadowColor = "rgba(148,180,255,0.36)";
    ctx.shadowBlur = 18;
    ctx.fillText(TITLE, 0, 0);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(232,242,255,0.58)";
    ctx.lineWidth = 0.7;
    ctx.strokeText(TITLE, 0, 0);

    const reflection = 0.055 + 0.035 * Math.cos(phase);
    ctx.fillStyle = "rgba(245,248,255," + reflection + ")";
    ctx.fillText(TITLE, 0, -0.5);
    ctx.restore();

    if (fill > 0 && fill < 1) {
      const scanX = -32 + (naturalWidth + 64) * fill;
      const beam = ctx.createLinearGradient(scanX - 24, 0, scanX + 8, 0);
      beam.addColorStop(0, "rgba(165,205,255,0)");
      beam.addColorStop(0.76, "rgba(226,238,255,0.82)");
      beam.addColorStop(1, "rgba(244,175,240,0)");
      ctx.save();
      ctx.beginPath();
      ctx.rect(scanX - 24, -150, 32, 180);
      ctx.clip();
      ctx.fillStyle = beam;
      ctx.shadowColor = "#a8c8ff";
      ctx.shadowBlur = 26;
      ctx.fillText(TITLE, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawSubtitle(ctx, opacity) {
    ctx.save();
    ctx.translate(-44, 0);
    ctx.globalAlpha *= opacity;
    ctx.font = '400 25px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
    ctx.fillStyle = "rgba(232,240,255,0.93)";
    tracking(ctx, "让灵感升空", 398, 601, 12);

    ctx.font = '400 10px "Consolas", "Segoe UI Mono", monospace';
    ctx.fillStyle = "rgba(176,194,232,0.72)";
    tracking(ctx, "ANTIGRAVITY  ·  AGENTIC STUDIO", 358, 634, 3.6);

    for (let index = 0; index < 5; index += 1) {
      line(ctx, 328 + index * 8, 592, 332 + index * 8, 586, "rgba(156,192,255,0.65)", 1.6);
      line(ctx, 602 + index * 8, 592, 606 + index * 8, 586, "rgba(222,164,242,0.65)", 1.6);
    }
    ctx.restore();
  }

  function drawIdentity(ctx, opacity, phase) {
    ctx.save();
    ctx.globalAlpha *= opacity;
    const mark = window.geminiMark;
    if (mark && mark.complete && mark.naturalWidth > 0) {
      ctx.globalAlpha *= 0.92;
      ctx.drawImage(mark, 58, 60, 38, 38);
      ctx.globalAlpha /= 0.92;
    } else {
      spark(ctx, 77, 79, 0.85, 13);
    }

    // Top-left Antigravity × Gemini identity bar
    ctx.font = '600 20px "Segoe UI", "Arial", sans-serif';
    ctx.fillStyle = "rgba(234,242,255,0.90)";
    ctx.fillText("Antigravity", 110, 83);
    line(ctx, 232, 78, 502, 78, "rgba(172,196,242,0.36)", 0.85);
    line(ctx, 512, 73, 512, 83, "rgba(206,222,255,0.72)", 0.85);
    line(ctx, 507, 78, 517, 78, "rgba(206,222,255,0.72)", 0.85);

    ctx.font = '400 9.5px "Consolas", monospace';
    ctx.fillStyle = "rgba(176,196,232,0.68)";
    tracking(ctx, "POWERED BY GOOGLE GEMINI", 111, 107, 2.2);

    // Upper-left capability telemetry stack (matching DeepSeek & ChatGPT HUD)
    ctx.font = '400 10px "Consolas", monospace';
    const labels = ["THINK", "REASON", "ARCHITECT", "ELEVATE"];
    for (let index = 0; index < labels.length; index += 1) {
      ctx.fillStyle = "rgba(184,204,242," + (0.42 + 0.14 * Math.cos(phase - index * 1.25)) + ")";
      tracking(ctx, labels[index], 62, 194 + index * 16, 2.5);
    }
    const barGrad = ctx.createLinearGradient(62, 0, 126, 0);
    barGrad.addColorStop(0, "rgba(126,196,255,0.82)");
    barGrad.addColorStop(1, "rgba(228,144,232,0.78)");
    line(ctx, 62, 265, 124, 265, barGrad, 1.5);
    line(ctx, 62, 269, 96, 269, "rgba(156,192,255,0.16)", 1.0);

    // Left vertical reticle bracket beside hero title
    line(ctx, 62, 371, 62, 525, "rgba(172,198,242,0.32)", 0.85);
    line(ctx, 58, 371, 66, 371, "rgba(172,198,242,0.44)", 0.85);
    line(ctx, 58, 525, 66, 525, "rgba(172,198,242,0.44)", 0.85);

    // Bottom-left two-line Antigravity × Gemini signature (matching DeepSeek layout)
    ctx.save();
    ctx.shadowColor = "rgba(2,4,12,0.95)";
    ctx.shadowBlur = 5;
    line(ctx, 62, 954, 118, 954, "rgba(190,214,252,0.56)", 0.85);
    line(ctx, 212, 954, 266, 954, "rgba(222,176,246,0.52)", 0.85);
    ctx.fillStyle = "rgba(216,228,255,0.82)";
    ctx.fillRect(266, 953, 2, 2);
    ctx.font = '400 9.5px "Consolas", monospace';
    ctx.fillStyle = "rgba(206,222,252,0.78)";
    tracking(ctx, "ANTIGRAVITY  ×  GEMINI", 62, 972, 2.0);
    ctx.font = '400 8.5px "Consolas", monospace';
    ctx.fillStyle = "rgba(174,196,236,0.66)";
    tracking(ctx, "DEFY GRAVITY. BUILD BEYOND.", 62, 988, 1.8);
    ctx.restore();

    // Upper-right corner stamp positioned cleanly away from the eye and cat ear
    ctx.save();
    ctx.textAlign = "right";
    ctx.shadowColor = "rgba(4,6,18,0.92)";
    ctx.shadowBlur = 4;
    ctx.font = '600 16px "Consolas", monospace';
    ctx.fillStyle = "rgba(238,245,255,0.92)";
    ctx.fillText("ANTIGRAVITY", 1854, 79);
    ctx.font = '400 10px "Consolas", monospace';
    ctx.fillStyle = "rgba(206,218,248,0.82)";
    ctx.fillText("GEMINI  /  01", 1854, 99);
    line(ctx, 1744, 112, 1854, 112, "rgba(208,224,252,0.56)", 0.9);
    ctx.restore();

    ctx.restore();
  }

  function drawTerminal(ctx, time, loop, phase) {
    const line1Alpha = loop ? 0.62 : smooth(1.15, 1.95, time) * 0.62;
    const line2Alpha = loop ? 0.82 : smooth(3.48, 4.08, time) * 0.82;
    if (line1Alpha <= 0 && line2Alpha <= 0) return;

    ctx.save();
    ctx.font = '400 12px "Consolas", monospace';
    if (line1Alpha > 0) {
      ctx.globalAlpha = line1Alpha;
      ctx.fillStyle = "rgba(164,190,236,0.84)";
      const text1 = "› initializing antigravity...";
      const count1 = loop ? text1.length : Math.max(1, Math.floor(smooth(1.15, 2.25, time) * text1.length));
      ctx.fillText(text1.slice(0, count1), 112, 704);
    }
    if (line2Alpha > 0) {
      ctx.globalAlpha = line2Alpha;
      ctx.fillStyle = "rgba(168,214,255,0.92)";
      // Application readiness is owned by the player, so this prerecorded cue
      // stays truthful while the workspace is still loading.
      const text2 = "› waiting for workspace...";
      ctx.fillText(text2, 112, 725);
      const textWidth = ctx.measureText(text2).width;
      ctx.globalAlpha = line2Alpha * (0.52 + 0.36 * Math.cos(phase * 2));
      ctx.fillStyle = "rgba(228,166,246,0.92)";
      ctx.fillRect(112 + textWidth + 10, 715, 6, 11);
    }
    ctx.restore();
  }

  window.drawCompactHUD = function (ctx, time, mode) {
    const loop = mode === "wallpaper";
    const phase = TAU * time / 10;
    const perimeter = loop ? 1 : 0.56 + 0.44 * smooth(0.25, 1.25, time);
    ctx.save();
    ctx.globalAlpha = perimeter;
    ctx.fillStyle = "rgba(234,242,255,0.90)";
    ctx.font = '600 20px "Segoe UI", sans-serif';
    ctx.drawImage(window.geminiMark, 188, 63, 34, 34);
    ctx.fillText("Antigravity", 238, 86);
    line(ctx, 362, 80, 602, 80, "rgba(172,196,242,0.36)", .85);
    ctx.font = '400 9.5px "Consolas", monospace';
    ctx.fillStyle = "rgba(176,196,232,0.78)";
    tracking(ctx, "POWERED BY GOOGLE GEMINI", 238, 108, 1.7);
    ctx.textAlign = "right";
    ctx.font = '600 15px "Consolas", monospace';
    ctx.fillStyle = "rgba(238,245,255,0.9)";
    ctx.fillText("ANTIGRAVITY", 1238, 83);
    ctx.textAlign = "left";
    ctx.font = '400 10px "Consolas", monospace';
    ctx.fillStyle = "rgba(206,222,252,0.78)";
    tracking(ctx, "ANTIGRAVITY  ×  GEMINI", 190, 991, 1.7);
    ctx.font = '400 9px "Consolas", monospace';
    ctx.fillStyle = "rgba(174,196,236,0.66)";
    tracking(ctx, "DEFY GRAVITY. BUILD BEYOND.", 190, 1010, 1.5);
    ctx.restore();

    // Keep lettering isotropic while giving the title and eye a shared safe area.
    ctx.save();
    ctx.translate(112, 140);
    ctx.scale(.72, .72);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    drawOrbit(ctx, phase, loop ? 1 : smooth(2.35, 3.65, time));
    drawTitle(ctx, time, loop, phase);
    drawSubtitle(ctx, loop ? 1 : smooth(3.50, 4.10, time));
    drawTerminal(ctx, time, loop, phase);
    ctx.restore();
  };

  window.drawHUD = function (ctx, time, mode) {
    const loop = mode === "wallpaper";
    const phase = TAU * time / 10;
    const perimeter = loop ? 1 : 0.56 + 0.44 * smooth(0.25, 1.25, time);
    const orbit = loop ? 1 : smooth(2.35, 3.65, time);
    const subtitle = loop ? 1 : smooth(3.50, 4.10, time);

    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    drawIdentity(ctx, perimeter, phase);
    drawOrbit(ctx, phase, orbit);
    drawTitle(ctx, time, loop, phase);
    drawSubtitle(ctx, subtitle);
    drawTerminal(ctx, time, loop, phase);
    ctx.restore();
  };
})();
