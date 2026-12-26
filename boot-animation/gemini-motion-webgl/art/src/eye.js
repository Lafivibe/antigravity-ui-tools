(function () {
  "use strict";

  // Calibrated against assets/portrait.png at its native 1664 × 944 size.
  // UV origin is the upper-left corner, matching the parent portrait shader.
  window.eyeShader = `
const vec2 EYE_IMAGE_SIZE = vec2(1664.0, 944.0);
const vec2 IRIS_CENTER = vec2(1397.0, 416.0);
const vec2 IRIS_RADIUS = vec2(59.0, 52.5);

float eyeHermite(float a, float b, float slopeA, float slopeB, float t) {
    float t2 = t * t;
    float t3 = t2 * t;
    return (2.0 * t3 - 3.0 * t2 + 1.0) * a
         + (t3 - 2.0 * t2 + t) * slopeA
         + (-2.0 * t3 + 3.0 * t2) * b
         + (t3 - t2) * slopeB;
}

// Follows the inner edge of the dark upper lash line and the lower wet skin rim
// so opening = 0 seals the rose iris completely with zero color leak.
vec2 eyeLidCurves(float x) {
    float upper;
    float lower;
    if (x < 1384.0) {
        float q = clamp((x - 1270.0) / 114.0, 0.0, 1.0);
        upper = eyeHermite(409.5, 378.5, -39.0, 0.0, q);
    } else {
        float q = clamp((x - 1384.0) / 129.0, 0.0, 1.0);
        upper = eyeHermite(378.5, 454.0, 0.0, 118.0, q);
    }
    if (x < 1392.0) {
        float q = clamp((x - 1270.0) / 122.0, 0.0, 1.0);
        lower = eyeHermite(411.5, 464.2, 98.0, 0.0, q);
    } else {
        float q = clamp((x - 1392.0) / 121.0, 0.0, 1.0);
        lower = eyeHermite(464.2, 454.5, 0.0, -18.0, q);
    }
    return vec2(upper, max(upper + 0.2, lower));
}

float eyeSideWeight(float x) {
    return smoothstep(1190.0, 1254.0, x)
         * (1.0 - smoothstep(1513.0, 1538.0, x));
}

vec2 eyeMovingLids(float x, float opening) {
    vec2 lids = eyeLidCurves(x);
    float seam = mix(lids.x, lids.y, 0.83);
    return mix(vec2(seam), lids, clamp(opening, 0.0, 1.0));
}

vec2 eyeWarp(vec2 uv, float opening) {
    vec2 p = uv * EYE_IMAGE_SIZE;
    vec2 lids = eyeLidCurves(p.x);
    vec2 moving = eyeMovingLids(p.x, opening);
    float side = eyeSideWeight(p.x);
    float upperTravel = moving.x - lids.x;
    float lowerTravel = lids.y - moving.y;

    // Narrow the upper skin falloff on the right side so the foreground lavender bangs stay steady.
    float upperSpan = mix(148.0, 92.0, smoothstep(1390.0, 1490.0, p.x));
    float upperSkin = smoothstep(moving.x - upperSpan, moving.x - 25.0, p.y);
    float lowerSkin = 1.0 - smoothstep(moving.y + 18.0, moving.y + 84.0, p.y);
    float above = 1.0 - smoothstep(moving.x - 0.6, moving.x + 0.6, p.y);
    float below = smoothstep(moving.y - 0.6, moving.y + 0.6, p.y);
    float upperOffset = -upperTravel * upperSkin * above;
    float lowerOffset = lowerTravel * lowerSkin * below;
    p.y += (upperOffset + lowerOffset) * side;
    return p / EYE_IMAGE_SIZE;
}

vec3 irisLight(vec3 col, vec2 preLidUv, vec2 sampleUv,
               float opening, float phase, float ignition) {
    vec2 p = preLidUv * EYE_IMAGE_SIZE;
    vec2 source = sampleUv * EYE_IMAGE_SIZE;
    vec2 moving = eyeMovingLids(p.x, opening);
    vec2 original = eyeLidCurves(source.x);
    float aperture = smoothstep(moving.x + 2.2, moving.x + 5.6, p.y)
                   * (1.0 - smoothstep(moving.y - 4.0, moving.y - 1.0, p.y));
    float originalAperture = smoothstep(original.x + 1.0, original.x + 4.5, source.y)
                          * (1.0 - smoothstep(original.y - 3.0, original.y, source.y));
    vec2 radial = (source - IRIS_CENTER) / IRIS_RADIUS;
    float radius = length(radial);
    float iris = (1.0 - smoothstep(0.86, 1.0, radius))
               * smoothstep(0.24, 0.42, radius);
    float visible = aperture * originalAperture * iris
                  * smoothstep(0.02, 0.12, opening) * eyeSideWeight(p.x);

    // Enhance the Gemini catgirl's signature rose-pink / ruby-magenta iris fibers and wake glint.
    float angle = atan(radial.y, radial.x);
    float pulse = 0.72 + 0.15 * sin(phase) + 0.10 * sin(phase * 2.0 + 0.7);
    float fibers = 0.78 + 0.22 * sin(angle * 30.0 + radius * 22.0 + sin(phase) * 0.14);
    float ring = exp(-pow((radius - 0.70) / 0.22, 2.0));
    vec3 roseGlow = vec3(0.66, 0.18, 0.52) * ring * fibers * pulse * 0.12;
    vec3 wake = vec3(0.75, 0.38, 0.86) * ring * clamp(ignition, 0.0, 1.0) * 0.20;

    vec2 reflectionCenter = vec2(-0.18 + 0.08 * sin(phase),
                                 -0.38 + 0.042 * cos(phase));
    vec2 reflectionDelta = (radial - reflectionCenter) / vec2(0.088, 0.044);
    float reflection = exp(-dot(reflectionDelta, reflectionDelta) * 1.85);
    vec2 smallCenter = vec2(0.38 + 0.045 * cos(phase), -0.05 + 0.05 * sin(phase));
    vec2 smallDelta = (radial - smallCenter) / vec2(0.044, 0.085);
    float smallReflection = exp(-dot(smallDelta, smallDelta) * 1.7);
    vec3 glints = vec3(0.88, 0.94, 1.00) * reflection * 0.26
                + vec3(0.96, 0.68, 0.92) * smallReflection * 0.14;
    return col + (roseGlow + wake + glints) * visible;
}
`;
})();
