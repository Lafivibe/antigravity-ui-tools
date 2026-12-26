(() => {
  "use strict";
  const options = new URLSearchParams(location.search);
  const mode = options.get("mode") === "boot" ? "boot" : "wallpaper";
  const compact = options.get("layout") === "compact";
  const stage = document.getElementById("stage");
  stage.width = Number(options.get("w")) || 1920;
  stage.height = Number(options.get("h")) || 1080;
  const ctx = stage.getContext("2d", { alpha: false });
  const film = document.createElement("canvas");
  film.width = compact ? 1920 : stage.width;
  film.height = compact ? 1080 : stage.height;
  const gl = film.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  const tau = Math.PI * 2;

  function compile(kind, code) {
    const s = gl.createShader(kind);
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  async function loadImage(path) {
    const im = new Image();
    im.src = path;
    await im.decode();
    return im;
  }

  function bindTexture(im, unit, name, program) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
  }

  let seed = 20261118;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  const grains = Array.from({ length: 76 }, () => ({
    x: rand() * 1960,
    y: rand() * 1130,
    r: 0.45 + rand() * 1.38,
    offset: rand(),
    depth: rand(),
    tilt: rand() - 0.5,
    hue: rand(),
  }));

  const focus = Array.from({ length: 13 }, () => ({
    x: rand() * 1120,
    y: rand() * 1080,
    r: 18 + rand() * 52,
    offset: rand(),
    depth: rand(),
  }));

  const mist = document.createElement("canvas");
  mist.width = mist.height = 128;
  const m = mist.getContext("2d");
  const g = m.createRadialGradient(64, 64, 1, 64, 64, 63);
  g.addColorStop(0, "rgba(104,136,225,0.38)");
  g.addColorStop(0.45, "rgba(116,96,204,0.25)");
  g.addColorStop(0.78, "rgba(72,62,148,0.10)");
  g.addColorStop(1, "rgba(28,32,88,0)");
  m.fillStyle = g;
  m.fillRect(0, 0, 128, 128);

  const clamp = (x) => Math.max(0, Math.min(1, x));

  function atmosphere(t) {
    const p = (t * tau) / 10;
    const fade = mode === "boot" ? 0.24 + 0.76 * clamp(t / 2.8) : 1;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (const a of focus) {
      const x = a.x + Math.sin(a.offset * tau + p) * 24;
      const y = a.y + Math.cos(a.offset * tau + p) * (9 + 14 * a.depth);
      const r = a.r * (1 + 0.12 * Math.sin(p + a.offset * 13));
      ctx.globalAlpha = fade * (0.055 + 0.10 * a.depth);
      ctx.drawImage(mist, x - r, y - r, r * 2, r * 2);
    }
    for (const a of grains) {
      const k = (a.offset + t / 10) % 1;
      const env = Math.sin(Math.PI * k) ** 2;
      const x = a.x + 96 * k * a.tilt + 10 * Math.sin(p + a.offset * 17);
      const y = a.y - k * (26 + 86 * a.depth);
      // Dim stardust over the right-side face & eye so the rose iris stays pristine.
      const faceDimming = 1 - 0.88 * clamp((x - 1140) / 280);
      ctx.globalAlpha = fade * env * (0.08 + 0.42 * a.depth) * faceDimming;
      ctx.fillStyle = a.hue > 0.72 ? "#f6b8ff" : a.depth > 0.78 ? "#c2e8ff" : "#889ad4";
      ctx.beginPath();
      ctx.ellipse(x, y, a.r * 0.82, a.r * (0.95 + a.depth * 0.35), -0.52, 0, tau);
      ctx.fill();
    }
    ctx.restore();
  }

  window.sceneReady = (async () => {
    if (!gl) throw new Error("This scene requires WebGL 2.");
    const [art, relief, mark] = await Promise.all([
      loadImage("assets/portrait.png"),
      loadImage("assets/relief.png"),
      loadImage("assets/mark.svg"),
    ]);
    window.geminiMark = mark;
    const vs = compile(
      gl.VERTEX_SHADER,
      `#version 300 es
      out vec2 vUv;
      void main(){
        vec2 xy = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
        vUv = vec2(xy.x, 1.0 - xy.y);
        gl_Position = vec4(xy * 2.0 - 1.0, 0.0, 1.0);
      }`
    );
    const fs = compile(gl.FRAGMENT_SHADER, window.portraitShader);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    bindTexture(art, 0, "uPortrait", prog);
    bindTexture(relief, 1, "uRelief", prog);
    gl.uniform1i(gl.getUniformLocation(prog, "uBoot"), mode === "boot" ? 1 : 0);
    const timeUniform = gl.getUniformLocation(prog, "uTime");
    gl.viewport(0, 0, film.width, film.height);

    window.renderAt = function (seconds) {
      const t = mode === "boot" ? Math.min(10, Math.max(0, seconds)) : ((seconds % 10) + 10) % 10;
      gl.uniform1f(timeUniform, t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (compact) {
        // Retain the portrait's native proportions and move its focal eye into
        // the compact safe area. The scene fills the canvas at every edge.
        ctx.drawImage(film, 480, 0, 1440, 1080, 0, 0, stage.width, stage.height);
        ctx.setTransform(stage.width / 1440, 0, 0, stage.height / 1080, 0, 0);
        ctx.save();
        ctx.translate(-480, 0);
        atmosphere(t);
        ctx.restore();
        window.drawCompactHUD(ctx, t, mode);
      } else {
        ctx.drawImage(film, 0, 0);
        ctx.setTransform(stage.width / 1920, 0, 0, stage.height / 1080, 0, 0);
        atmosphere(t);
        window.drawHUD(ctx, t, mode);
      }
    };

    await document.fonts.ready;
    window.renderAt(0);
    if (!options.has("export")) {
      const first = performance.now();
      function tick(now) {
        const t = (now - first) / 1000;
        window.renderAt(t);
        if (mode === "wallpaper" || t < 10) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }
  })();

  window.sceneReady.catch((err) => {
    console.error(err);
    document.title = "渲染失败 · " + err.message;
  });
})();
