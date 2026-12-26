// UVs and feature anchors use top-left origin in 1664 × 944 portrait space.
window.portraitShader = `#version 300 es
precision highp float;
uniform sampler2D uPortrait;
uniform sampler2D uRelief;
uniform float uTime;
uniform bool uBoot;
in vec2 vUv;
out vec4 fragColor;
const float PI = 3.14159265359;
const float TAU = 6.28318530718;
${window.eyeShader}

float bell(vec2 p, vec2 center, vec2 spread) {
    vec2 d = (p - center) / spread;
    return exp(-dot(d, d));
}

float line(float p, float width) {
    return 1.0 - smoothstep(0.0, width, abs(p));
}

float eyelidOpening(float t) {
    float first = smoothstep(2.72, 3.49, t);
    float twitch = 0.10 * (smoothstep(3.50, 3.63, t) - smoothstep(3.63, 3.83, t));
    float mid = smoothstep(7.31, 7.44, t) - smoothstep(7.48, 7.72, t);
    float idle = smoothstep(5.92, 6.065, t) - smoothstep(6.082, 6.35, t);
    return uBoot ? (first - twitch) * (1.0 - 0.998 * mid) : 1.0 - 0.998 * idle;
}

vec2 movePortrait(vec2 p, float phase) {
    float breath = sin(phase - 0.55);
    float sway = sin(phase + 0.25);
    // Subtle intro camera settle followed by seamless periodic breathing drift.
    float settle = uBoot ? 1.0 - smoothstep(0.18, 4.6, uTime) : 0.0;
    p = vec2(0.66, 0.47) + (p - vec2(0.66, 0.47)) * (0.962 - 0.024 * settle + 0.003 * (1.0 - cos(phase)));
    vec2 base = vec2(0.0025 * sway + 0.0010 * sin(2.0 * phase - 0.35), 0.0044 * breath);
    p += base;

    // Gentle feline cat-ear tip flex & breath at upper silhouette (around x=0.58, y=0.11).
    float ear = bell(p, vec2(0.585, 0.105), vec2(0.088, 0.125)) * (1.0 - smoothstep(0.04, 0.24, p.y));
    float earFlick = pow(max(0.0, sin(phase - 1.05)), 6.0);
    p.x += ear * (0.0032 * sin(phase + 0.5) - 0.0042 * earFlick);
    p.y += ear * (0.0028 * cos(phase + 0.5) + 0.0026 * earFlick);

    // Independent drafts in the lower-left hair waves, side-bun curl wisp, cascades, and cheek lock.
    float tips = bell(p, vec2(0.34, 0.83), vec2(0.22, 0.25));
    float curl = bell(p, vec2(0.50, 0.48), vec2(0.068, 0.095));
    float nape = bell(p, vec2(0.58, 0.74), vec2(0.13, 0.22));
    float cheekLock = bell(p, vec2(0.735, 0.79), vec2(0.075, 0.19));

    float leftWave = sin(2.0 * phase - 6.0 * p.y - 2.0 * p.x);
    p.x += tips * (0.0125 * leftWave + 0.0038 * sin(3.0 * phase - 9.0 * p.y));
    p.y += tips * 0.0076 * sin(2.0 * phase - 8.0 * p.x - 1.6 * p.y);
    p.x += curl * (0.0068 * sin(2.0 * phase - 0.65) + 0.0020 * sin(3.0 * phase + 0.4));
    p.y += curl * 0.0042 * cos(2.0 * phase - 0.3);
    p.x += nape * 0.0078 * sin(phase - 7.0 * p.y);
    p.y += nape * 0.0042 * cos(2.0 * phase + 5.0 * p.x);
    p.x += cheekLock * 0.0064 * sin(2.0 * phase - 6.0 * p.y - 0.8);
    p.y += 0.0045 * smoothstep(0.78, 1.06, p.y) * sin(phase - 0.45);
    return clamp(p, vec2(0.0003), vec2(0.9997));
}

vec3 develop(vec3 base, vec2 p, vec3 relief, float phase) {
    float t = uTime;
    // Diagonal contour scan sweeps from the cat ear and Gemini star pin down across hair and face.
    float locus = 0.58 * p.y + 0.38 * (p.x - 0.40) + 0.045 * sin(p.y * 11.0 + p.x * 13.0) + 0.065 * (1.0 - relief.b);
    float wireAge = t - (0.08 + 1.88 * locus);
    float visible = smoothstep(-0.12, 0.22, wireAge);
    float headFlash = exp(-5.0 * abs(wireAge - 0.055));
    float pigment = smoothstep(-0.24, 0.36, t - (1.55 + 1.12 * locus));

    // Curved 3D relief lattice mesh matching the DeepSeek & ChatGPT startup motion style.
    float m = relief.b;
    float u = 27.0 * p.x + 6.5 * sin(p.y * 2.9 + p.x * 1.6) + 2.8 * m;
    float v = 32.0 * p.y + 3.8 * sin(p.x * 3.9 - p.y * 1.25) - 2.3 * m;
    float lattice = max(line(fract(u) - 0.5, 0.053), line(fract(v) - 0.5, 0.052));
    float diagonal = line(fract(u + 0.91 * v) - 0.5, 0.037) * 0.37;
    float form = smoothstep(0.035, 0.23, m);
    float energy = 1.0 + 0.14 * sin(phase + 8.0 * p.y);

    // Gemini cyber palette: luminous ice-cyan blended with periwinkle-lavender & rose accents.
    vec3 tintMix = mix(vec3(0.36, 0.66, 0.98), vec3(0.76, 0.48, 0.96), smoothstep(0.50, 0.88, p.x));
    vec3 wire = (relief.r * tintMix * 1.16
               + relief.g * vec3(0.08, 0.15, 0.30)
               + (lattice + diagonal) * form * vec3(0.11, 0.24, 0.42)) * energy;
    wire += headFlash * (relief.r + relief.g * 0.38) * vec3(0.48, 0.82, 1.0);
    vec3 shell = base * 0.055 + wire;
    float rim = exp(-6.8 * abs(t - (1.58 + 1.12 * locus)));
    return mix(shell * visible, base, pigment) + rim * (relief.r + 0.36 * relief.g) * vec3(0.32, 0.58, 0.84);
}

void main() {
    float phase = TAU * uTime / 10.0;
    vec2 p = movePortrait(vUv, phase);
    float opening = eyelidOpening(uTime);
    vec2 s = eyeWarp(p, opening);
    vec3 base = texture(uPortrait, s).rgb;
    vec3 relief = texture(uRelief, s).rgb;

    // Preserve the vivid rose-pink iris and lavender-blue hair while keeping midnight cinema shadows crisp.
    base *= vec3(0.968, 0.972, 1.0);
    float ignition = uBoot ? exp(-3.3 * abs(uTime - 3.46)) : 0.0;
    base = irisLight(base, p, s, opening, phase, ignition);

    // Prismatic starlight specular shimmer on the 4-point Gemini star hairpins, collar star, and silky hair.
    float starPin = bell(p, vec2(0.637, 0.332), vec2(0.040, 0.062))
                  + bell(p, vec2(0.900, 0.975), vec2(0.042, 0.048));
    float silk = bell(p, vec2(0.62, 0.14), vec2(0.20, 0.18))
               + bell(p, vec2(0.46, 0.83), vec2(0.22, 0.25));
    float luma = dot(base, vec3(0.24, 0.64, 0.12));
    float sheen = pow(max(0.0, 0.5 + 0.5 * cos(14.0 * p.x + 8.0 * p.y - phase)), 5.0);
    base += vec3(0.036, 0.052, 0.082) * sheen * silk * smoothstep(0.22, 0.76, luma);
    base += vec3(0.11, 0.13, 0.20) * (0.5 + 0.5 * sin(2.0 * phase + 0.9)) * starPin * smoothstep(0.38, 0.85, luma);

    vec3 portrait = uBoot ? develop(base, p, relief, phase) : base;

    // Keep the lower-left footer caption area clean and legible over deep midnight space.
    float footerGuard = smoothstep(0.28, 0.08, vUv.x) * smoothstep(0.84, 0.95, vUv.y);
    portrait *= 1.0 - 0.85 * footerGuard;

    // Subtle cosmic indigo-violet atmosphere in the dark negative space.
    float bg = bell(vUv, vec2(0.32, 0.55), vec2(0.48, 0.56));
    portrait += vec3(0.005, 0.008, 0.020) * bg * (1.0 - smoothstep(0.04, 0.22, luma));
    fragColor = vec4(clamp(portrait, 0.0, 1.0), 1.0);
}`;
