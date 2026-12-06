import * as THREE from 'three';
import { PATTERN_IDS, SPECIES_BY_ID, type Coat, type SpeciesDef } from '../data/species';

/**
 * Real-time GPU shell fur.
 *
 * Every animal's fur is ONE skinned InstancedBufferGeometry draw: gl_InstanceID is the shell index
 * (0 = opaque skin, N-1 = silky tips). Shells are displaced in REST (bind-pose) space before
 * skinning, so strokes stored in rest space stay glued to the coat while the animal breathes/arches.
 */

export const MAX_STROKES = 20;
// 20 not 26: on Iris Xe, 26 shells measured 14.5-17 ms GPU in pet mode and 22 dropped woodland scenes to 56 fps.
export const FOCUS_SHELLS = 20;
export const LOD_SHELLS = 4;

/** Uniforms shared by every fur material (one upload per frame). */
export const furShared = {
  uTime: { value: 0 },
  uRimColor: { value: new THREE.Color('#ffe2b8') },
  uBreeze: { value: 1 },
  /** 0 day .. 1 moonlight (pupil dilation, eye glints). */
  uNight: { value: 0 },
};

// ───────────────────────────── GLSL ─────────────────────────────

const FUR_NOISE = /* glsl */ `
float furHash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 furHash33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float furNoise(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(furHash13(i), furHash13(i + vec3(1, 0, 0)), f.x), mix(furHash13(i + vec3(0, 1, 0)), furHash13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(furHash13(i + vec3(0, 0, 1)), furHash13(i + vec3(1, 0, 1)), f.x), mix(furHash13(i + vec3(0, 1, 1)), furHash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float furFbm(vec3 p) { return furNoise(p) * 0.571 + furNoise(p * 2.03 + 17.1) * 0.286 + furNoise(p * 4.1 + 3.7) * 0.143; }
float furCells(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); float d = 8.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 r = g + furHash33(i + g) - f;
    d = min(d, dot(r, r));
  }
  return sqrt(d);
}
`;

const FUR_COAT = /* glsl */ `
uniform vec3 uColBase; uniform vec3 uColSecond; uniform vec3 uColAccent; uniform vec3 uColLight;
uniform vec4 uFeatA; // belly, points, socks, tailTip
uniform vec4 uFeatB; // tailRings, earTips, mask, faceStripes
uniform vec4 uFeatC; // belt, snowTips, muzzle, hood
uniform vec4 uFeatD; // wing, saddle, patternScale, patternKind
uniform float uPatternSeed;

vec3 furPaint(vec3 c, float v, float m) { return mix(c, v >= 0.0 ? uColLight : uColAccent, clamp(abs(v) * m, 0.0, 1.0)); }
float furIs(float id, float k) { return 1.0 - step(0.5, abs(id - k)); }

// part ids: 0 torso, 1 head, 2 muzzle, 3 ear, 4 leg, 5 tail, 6 neck, 7 wing, 8 cheek
vec3 furCoat(vec3 p, vec3 n, vec4 part, vec3 loc, float h) {
  float id = part.x; float along = part.y;
  float torso = furIs(id, 0.0), head = furIs(id, 1.0), muzzle = furIs(id, 2.0), ear = furIs(id, 3.0);
  float leg = furIs(id, 4.0), tail = furIs(id, 5.0), neck = furIs(id, 6.0), wing = furIs(id, 7.0), cheek = furIs(id, 8.0);
  float body = max(torso, neck);
  float face = max(max(head, muzzle), cheek);
  float kind = uFeatD.w;
  vec3 q = p * uFeatD.z + uPatternSeed;
  vec3 c = uColBase;

  if (kind > 0.5 && kind < 1.5) {            // tabby: mackerel stripes, ringed legs & tail, forehead lines
    float nz = furFbm(q * 3.0);
    float coord = body * p.z * 11.0 * uFeatD.z + (leg + tail) * along * 7.0 + face * loc.x * 4.0 + wing * along * 6.0;
    float s = smoothstep(0.42, 0.72, sin(coord * 3.1416 + (nz - 0.5) * 3.5) * 0.5 + 0.5);
    float top = mix(1.0, smoothstep(-0.5, 0.2, n.y), body) * (1.0 - face * smoothstep(0.2, 0.7, loc.z) * 0.7);
    c = mix(c, uColSecond, s * top * 0.92);
  } else if (kind > 1.5 && kind < 2.5) {     // patches: calico / piebald / broken
    c = mix(c, uColSecond, smoothstep(0.54, 0.6, furFbm(q * 1.5)));
    c = mix(c, uColAccent, smoothstep(0.58, 0.64, furFbm(q * 1.8 + 41.0)));
  } else if (kind > 2.5 && kind < 3.5) {     // spots: fawn dapples, appaloosa, owl flecks
    float d = furCells(q * 7.0 + furFbm(q * 3.0) * 0.5);
    float top = (body + wing + tail) > 0.5 ? smoothstep(-0.35, 0.3, n.y) : 0.6;
    c = mix(c, uColLight, (1.0 - smoothstep(0.16, 0.26, d)) * top);
  } else if (kind > 3.5 && kind < 4.5) {     // rosettes: broken rings with warmer centres
    float d = furCells(q * 5.0 + furFbm(q * 3.0) * 0.7);
    float ring = smoothstep(0.2, 0.28, d) * (1.0 - smoothstep(0.36, 0.46, d));
    float broken = smoothstep(0.3, 0.55, furNoise(q * 14.0));
    c = mix(c, uColSecond, (1.0 - smoothstep(0.1, 0.28, d)) * 0.5);
    c = mix(c, uColAccent, ring * broken * (1.0 - face * 0.5));
    c = mix(c, uColAccent, (1.0 - smoothstep(0.1, 0.17, furCells(q * 11.0))) * max(face, leg) * 0.9);
  } else if (kind > 4.5 && kind < 5.5) {     // brindle / agouti streaks
    float s = sin(p.z * 38.0 * uFeatD.z + furFbm(q * 4.0) * 8.0 + p.y * 12.0);
    c = mix(c, uColSecond, smoothstep(0.3, 0.95, s) * 0.7);
  } else if (kind > 5.5) {                   // woolly curls: tonal clumps
    float w = furNoise(q * 20.0) * 0.6 + furNoise(q * 43.0) * 0.4;
    c = mix(uColSecond, c, smoothstep(0.3, 0.7, w));
  }

  c = furPaint(c, uFeatC.w, max(max(face, ear), neck * smoothstep(0.25, 0.75, along)));             // hood
  c = furPaint(c, uFeatD.y, (body + tail * 0.8) * smoothstep(0.35, 0.8, n.y));                       // saddle
  float lower = smoothstep(0.15, -0.55, n.y);
  c = furPaint(c, uFeatA.x, body * lower + face * smoothstep(-0.05, -0.6, n.y) * 0.85 + tail * lower * 0.5); // belly
  c = furPaint(c, uFeatC.x, torso * (1.0 - smoothstep(0.12, 0.22, abs(loc.z))));                    // belt
  c = furPaint(c, uFeatC.z, muzzle + cheek * 0.85 + head * smoothstep(0.35, 0.8, loc.z) * smoothstep(0.25, -0.35, loc.y)); // muzzle
  c = furPaint(c, uFeatA.y, ear + muzzle + head * smoothstep(0.25, 0.85, loc.z) * 0.85
                         + leg * smoothstep(0.25, 0.85, along) + tail * smoothstep(0.1, 0.6, along));   // colour points
  float sk = abs(uFeatA.z);
  c = furPaint(c, sign(uFeatA.z), leg * smoothstep(1.0 - sk - 0.06, 1.0 - sk + 0.06, along));        // socks
  float eyeBand = 1.0 - smoothstep(0.65, 1.0, length(vec2((abs(loc.x) - 0.42) / 0.36, (loc.y - 0.12) / 0.26)));
  c = furPaint(c, uFeatB.z, (head + cheek) * eyeBand * smoothstep(0.0, 0.35, loc.z));                 // eye mask
  float stripe = smoothstep(0.1, 0.17, abs(loc.x)) * (1.0 - smoothstep(0.34, 0.42, abs(loc.x)));
  c = furPaint(c, uFeatB.w, (head * step(-0.2, loc.y) + muzzle * step(0.0, n.y)) * stripe);           // face stripes
  c = furPaint(c, uFeatB.y, ear * smoothstep(0.45, 0.7, along));                                     // ear tips / rims
  c = furPaint(c, sign(uFeatB.x), tail * step(0.5, fract(along * 4.5 + 0.25)) * smoothstep(0.08, 0.2, along) * abs(uFeatB.x)); // rings
  float tt = abs(uFeatA.w);
  c = furPaint(c, sign(uFeatA.w), tail * smoothstep(1.0 - tt * 0.35 - 0.05, 1.0 - tt * 0.35 + 0.05, along)); // tail tip
  c = mix(c, uColSecond, wing * clamp(uFeatD.x, 0.0, 1.0));                                          // wing sails
  c = furPaint(c, uFeatC.y, smoothstep(0.45, 0.95, h));                                              // frosted / dark tips
  return c;
}
`;

const FUR_STRAND = /* glsl */ `
uniform float uDensity; uniform float uThickness; uniform float uCurl;
// Two strand layers, cross-section measured in the tangent plane so every strand is a round tapered hair:
// k = 0 dense, short, thicker undercoat; k = 1 sparser, taller, finer guard hairs (guard = 1 when a guard hair wins).
// Strand tips lean toward low-frequency clump centres (locks); ruffling splits the coat into tufts, combing tightens it.
// aa = screen-space softening, computed by the caller in uniform control flow (derivatives).
float furStrand(vec3 p, vec3 n, float h, float ruffle, float comb, float aa, out float guard) {
  float a = 0.0;
  guard = 0.0;
  float cs = uDensity * 0.28;
  vec3 cr = furHash33(floor(p * cs));
  vec3 toC = (floor(p * cs) + 0.5 + (cr - 0.5) * 0.6) / cs - p;
  toC -= n * dot(toC, n);
  float clump = (0.35 + ruffle * 0.4 + comb * 0.2) * h * h;
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float dens = uDensity * mix(1.35, 0.8, fk);
    vec3 q = p * dens + fk * 17.31;
    vec3 r = furHash33(floor(q));
    vec3 f = fract(q) - 0.5 - (r - 0.5) * 0.5;
    float t = h / mix(mix(0.45, 0.72, r.y), mix(0.8, 1.0, r.y), fk);
    if (t >= 1.0) continue;
    float ang = r.z * 6.2832 + h * (2.0 + 10.0 * uCurl);
    f += vec3(cos(ang), sin(ang), cos(ang * 1.3 + 1.0)) * (0.1 * uCurl + 0.2 * ruffle) * h;
    vec3 pull = toC * dens;
    float pl = length(pull);
    f -= pull / max(pl, 1e-4) * min(pl, 0.2) * clump;
    f -= n * dot(f, n);
    float rad = uThickness * mix(1.15, 0.72, fk) * (1.0 - t) * (1.0 + uCurl * 0.35);
    float m = 1.0 - smoothstep(rad - aa, rad + aa, length(f));
    if (m > a) { a = m; guard = fk; }
  }
  return a;
}
float furStrand(vec3 p, vec3 n, float h, float ruffle, float aa) { float g; return furStrand(p, n, h, ruffle, 0.0, aa, g); }
`;

const VERT_DECL = /* glsl */ `
attribute vec3 furFlow;
attribute vec4 furPart; // partId, along, lengthMul, side
attribute vec3 furLocal;
uniform float uShellCount; uniform float uFurLength; uniform float uLay; uniform float uTime; uniform float uBreeze;
uniform vec4 uStrokeA[${MAX_STROKES}]; // xyz rest-space position, w radius
uniform vec4 uStrokeB[${MAX_STROKES}]; // xyz rest-space direction, w strength
uniform float uStrokeT[${MAX_STROKES}]; // birth time
uniform int uStrokeCount;
varying vec3 vFurPos; varying vec3 vFurNormal; varying vec4 vFurPart; varying vec3 vFurLocal;
varying float vShell; varying vec3 vStrandView; varying float vRuffle; varying float vComb;
#ifdef FUR_FIN
attribute vec2 furFin; // x arc length along the coat edge (randomly offset), y 0 root .. 1 tip
varying vec2 vFin;     // x arc length, y silhouette fade
#endif
#ifdef FUR_FEATHER
varying vec3 vFeatherFlow; varying vec3 vFeatherFlowView; // rest-space / view-space coat flow
#endif
${FUR_NOISE}
`;

const VERT_SHELL = /* glsl */ `
#ifdef FUR_FIN
// Fins only matter where the coat edge is on the silhouette (N perpendicular to V); elsewhere the tip collapses onto the
// root so the quad has zero area and costs no fragments.
float finFacing = abs(dot(normalize(transformedNormal), normalize((modelViewMatrix * skinMatrix * vec4(position, 1.0)).xyz)));
vFin = vec2(furFin.x, smoothstep(0.26, 0.08, finFacing));
float furH = furFin.y * step(0.01, vFin.y);
#else
// Slightly non-linear spacing packs more shells near the tips, where the strands taper.
float furH = pow(float(gl_InstanceID) / max(uShellCount - 1.0, 1.0), 0.9);
#endif
vec3 furN = normalize(normal);
vec3 furF = furFlow - furN * dot(furFlow, furN);
furF = dot(furF, furF) > 1e-6 ? normalize(furF) : vec3(0.0);
vec3 furG = vec3(0.0, -1.0, 0.0) - furN * (-furN.y);
float furLen = uFurLength * furPart.z;
float furWave = sin(uTime * 1.7 + position.x * 9.0 + position.z * 7.0) * 0.6 + sin(uTime * 2.9 + position.y * 11.0) * 0.4;

// Stroke impulses: comb along the stroke, press under the palm, damped spring-back, grain memory.
vec3 furBend = vec3(0.0); float furPress = 0.0; float furRuffle = 0.0; float furComb = 0.0;
for (int i = 0; i < ${MAX_STROKES}; i++) {
  if (i >= uStrokeCount) break;
  float age = uTime - uStrokeT[i];
  if (age < 0.0 || age > 4.5) continue;
  vec4 A = uStrokeA[i]; vec4 B = uStrokeB[i];
  vec3 dl = position - A.xyz;
  float fall = exp(-dot(dl, dl) / (A.w * A.w));
  if (fall < 0.004) continue;
  float spring = exp(-2.1 * age) * cos(3.6 * age);   // ~2s damped harmonic return with a soft overshoot
  vec3 sd = B.xyz - furN * dot(B.xyz, furN);
  float grain = dot(sd, furF);
  float w = fall * B.w;
  float memory = exp(-0.6 * age);
  furBend += sd * w * spring;
  furPress += w * max(spring, 0.0);
  furRuffle += w * max(-grain, 0.0) * memory;
  furComb += w * max(grain, 0.0) * memory;
}
furPress = clamp(furPress, 0.0, 1.0); furRuffle = clamp(furRuffle, 0.0, 1.0); furComb = clamp(furComb, 0.0, 1.0);
float furLift = (1.0 - furPress * 0.6) * (1.0 - furComb * 0.3) * (1.0 + furRuffle * 0.4);
// Real hair leaves the skin at a shallow angle, so most of its length runs along the coat's flow, not straight out.
float furLay = uLay * 1.5 + 0.15;
vec3 furTip = furF * (furLay * (1.0 + furComb * 0.9) * (1.0 - furRuffle * 0.8) + furWave * 0.07 * uBreeze)
            + furG * 0.3 + furBend * 1.7;
vec3 furRnd = furHash33(floor(position * 70.0)) * 2.0 - 1.0;
furTip += (furRnd - furN * dot(furRnd, furN)) * furRuffle * 0.9;
transformed += furN * (furLen * furH * furLift * (1.0 - 0.3 * uLay)) + furTip * (furLen * furH * furH);

vFurPos = position; vFurNormal = furN; vFurPart = furPart; vFurLocal = furLocal; vShell = furH;
vRuffle = furRuffle; vComb = furComb;
vec3 furStrandObj = normalize(furN * furLift + furTip * 2.0 * max(furH, 0.35));
#ifdef USE_SKINNING
furStrandObj = (skinMatrix * vec4(furStrandObj, 0.0)).xyz;
#endif
vStrandView = normalize((modelViewMatrix * vec4(furStrandObj, 0.0)).xyz);
#ifdef FUR_FEATHER
vFeatherFlow = furF;
vFeatherFlowView = (modelViewMatrix * skinMatrix * vec4(furF, 0.0)).xyz;
#endif
`;

const FRAG_DECL = /* glsl */ `
uniform float uRootShade; uniform float uSpecStrength; uniform vec3 uRimColor;
varying vec3 vFurPos; varying vec3 vFurNormal; varying vec4 vFurPart; varying vec3 vFurLocal;
varying float vShell; varying vec3 vStrandView; varying float vRuffle; varying float vComb;
float furGuardG = 0.0; // 1 where a guard hair (not undercoat) owns the fragment; set in main, read by RE_Direct_Fur
#ifdef FUR_FIN
varying vec2 vFin;
#endif
#ifdef FUR_FEATHER
varying vec3 vFeatherFlow; varying vec3 vFeatherFlowView;
float furFeatherBend = 0.0; // feather surface tilt along the flow (curved vanes, lifted when ruffled)
float furIrid = 0.0;        // thin-film iridescence weight (drake crown)
#endif
${FUR_NOISE}
${FUR_COAT}
${FUR_STRAND}
`;

const FRAG_COLOR = /* glsl */ `
float furA = 1.0;
vec3 furNrm = normalize(vFurNormal);
float furAA = length(fwidth(vFurPos * uDensity)) * 0.6 + 0.015;
#ifdef FUR_FIN
// A fin is a cross-section through the coat at the silhouette: tapered hairs of random length standing on the edge.
float finQ = vFin.x * uDensity * 0.8;
vec3 finR = furHash33(vec3(floor(finQ), vFurPart.x, 7.0));
float finT = vShell / mix(0.3, 0.95, finR.y);
float finAA = fwidth(finQ) * 0.7 + 0.02;
float finRad = uThickness * 0.6 * (1.0 - finT);
// Curly coats (wool) kink along the hair instead of standing as straight quills.
float finX = fract(finQ) - 0.5 - (finR.x - 0.5) * 0.4 + sin(vShell * 14.0 + finR.z * 6.28) * 0.3 * uCurl * vShell;
furA = finT < 1.0 ? (1.0 - smoothstep(finRad - finAA, finRad + finAA, abs(finX))) * vFin.y * step(0.35, finR.z) : 0.0;
furGuardG = step(0.6, finR.z);
if (furA < 0.04) discard;
#else
if (vShell > 0.001) {
  furA = furStrand(vFurPos, furNrm, vShell, vRuffle, vComb, furAA, furGuardG);
  if (furA < 0.04) discard;
}
#endif
vec3 furCol = furCoat(vFurPos, furNrm, vFurPart, vFurLocal, vShell);
furCol *= 0.9 + 0.2 * furHash13(floor(vFurPos * uDensity));
// Natural pigment: coat hexes are picked as swatches; real hair reads ~20% less saturated under the Punchy AgX look.
float furL0 = dot(furCol, vec3(0.2126, 0.7152, 0.0722));
furCol = mix(vec3(furL0), furCol, 0.8);
#ifdef FUR_FEATHER
{
  // Imbricated contour feathers on the single base shell: staggered rows along the flow, each upstream feather
  // overlapping the base of the next. lc = position inside the visible feather (y > 0 toward its rounded tip).
  vec3 fF = vFeatherFlow - furNrm * dot(vFeatherFlow, furNrm);
  fF = dot(fF, fF) > 1e-6 ? normalize(fF) : normalize(cross(furNrm, vec3(0.31, 0.95, 0.0)));
  // Wings carry long flight feathers: narrow, ~2.5x longer cells lying in parallel strips, not round scallop rings.
  float wingP = 1.0 - step(0.5, abs(vFurPart.x - 7.0));
  vec2 q = vec2(dot(vFurPos, cross(furNrm, fF)), dot(vFurPos, fF)) * uDensity * 0.33 * vec2(1.0 + 0.5 * wingP, 1.0 - 0.6 * wingP);
  float j = floor(q.y), odd = mod(j, 2.0) * 0.5;
  vec2 c = vec2(floor(q.x - odd) + 0.5 + odd, j);
  vec2 lc = (q - c) / vec2(0.62, 0.85);
  if (dot(lc, lc) > 1.0) { odd = 0.5 - odd; c = vec2(floor(q.x - odd) + 0.5 + odd, j + 1.0); lc = (q - c) / vec2(0.62, 0.85); }
  float fr = furHash13(vec3(c, vFurPart.x));
  float detail = 1.0 - smoothstep(0.25, 0.7, length(fwidth(q))); // fade sub-pixel feather detail to its average
  float barbs = 0.5 + 0.5 * sin((abs(lc.x) * 0.9 - lc.y * 0.45) * 64.0);
  float shaft = 1.0 - smoothstep(0.015, 0.06, abs(lc.x));
  // Each feather sits in the soft shadow of the one overlapping its base: rows read as scallops, not stripes.
  float scallop = mix(1.0, 0.5, smoothstep(0.15, -0.9, lc.y) * smoothstep(1.0, 0.55, abs(lc.x) + max(-lc.y, 0.0) * 0.4));
  scallop = mix(scallop, (1.0 - 0.3 * smoothstep(0.55, 0.95, abs(lc.x))) * mix(0.8, 1.0, smoothstep(-0.9, 0.2, lc.y)), wingP);
  float shade = (0.94 + 0.06 * barbs) * (1.0 + 0.1 * shaft) * scallop * mix(1.0, 1.08, smoothstep(0.55, 0.95, length(lc)) * step(0.0, lc.y));
  furCol *= mix(0.86, shade * (0.94 + 0.12 * fr), detail);
  // Ruffled against the grain the vanes lift and scatter; smoothed with the grain they lie flat and glossy.
  furFeatherBend = ((lc.y * 0.4 + 0.15) * detail + (fr - 0.5) * 0.25 * (1.0 + vRuffle * 4.0)) * (1.0 - vComb * 0.6) + vRuffle * 0.3;
  float head = 1.0 - step(0.5, abs(vFurPart.x - 1.0)), neck = 1.0 - step(0.5, abs(vFurPart.x - 6.0));
  furIrid = max(head, neck) * max(-uFeatC.w, 0.0);
}
#else
// Inter-strand occlusion deepens toward the roots, but pale coats multiply-scatter light back out (white fur stays white)
// and the light that survives in depth is tinted by every strand it bounced off (deeper = more saturated).
float furDepth = 1.0 - smoothstep(0.0, 0.85, vShell);
furCol *= mix(1.0, uRootShade, furDepth * (1.0 - 0.7 * smoothstep(0.25, 0.8, furL0)));
furCol = max(mix(vec3(dot(furCol, vec3(0.2126, 0.7152, 0.0722))), furCol, 1.0 + 0.35 * furDepth), 0.0);
#endif
// Warm, slightly darker undercoat; guard hairs brighten toward their tips.
furCol *= mix(vec3(0.97, 0.92, 0.865), vec3(1.0 + 0.1 * vShell), furGuardG);
// Soft knee: snow-white coats stay below physical white (~0.92 albedo) without flattening strand-to-strand variation.
float furL = dot(furCol, vec3(0.2126, 0.7152, 0.0722));
float furK = furL < 0.62 ? furL : 0.62 + 0.3 * (1.0 - exp(-(furL - 0.62) / 0.3));
furCol *= furK / max(furL, 1e-4);
diffuseColor.rgb = furCol;
diffuseColor.a = furA;
`;

// Kajiya-Kay anisotropic strand highlight + backlit strand/ear translucency added to every direct light
// (keeps shadows from three's light loop).
const FRAG_LIGHT = /* glsl */ `
void RE_Direct_Fur(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  #ifdef FUR_FEATHER
    // Plumage: GGX on the curved vane + a thin-film sheen whose hue shifts with angle (structural colour).
    vec3 fN = normalize(geometryNormal + normalize(vFeatherFlowView) * furFeatherBend);
    RE_Direct_Physical(directLight, geometryPosition, fN, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
    vec3 fH = normalize(directLight.direction + geometryViewDir);
    // Drake crown: green at normal incidence sliding to violet at grazing angles.
    vec3 film = mix(vec3(0.08, 0.75, 0.38), vec3(0.45, 0.2, 0.85), smoothstep(0.75, 0.2, dot(fN, geometryViewDir)));
    reflectedLight.directSpecular += directLight.color * film * furIrid * pow(saturate(dot(fN, fH)), 10.0) * saturate(dot(fN, directLight.direction)) * 0.9;
    return;
  #endif
  vec3 T = normalize(vStrandView);
  // Stroked fur: tilt the shading normal along the comb/ruffle flow so brushed patches catch light like velvet.
  vec3 N = normalize(geometryNormal + T * (vComb * 0.45 + vRuffle * 0.25));
  // Directional self-shadowing: light reaching depth (1 - h) crosses (1 - h) / cos(theta) of coat (Beer-Lambert), so grazing
  // light leaves deep furrows; a share of what's lost multiply-scatters back out, tinted by the albedo (Yan 2015-style).
  float furT = exp(-1.3 * (1.0 - vShell) / max(dot(geometryNormal, directLight.direction) + 0.3, 0.15));
  IncidentLight furLight = directLight;
  furLight.color *= furT + (1.0 - furT) * material.diffuseColor * 0.85;
  RE_Direct_Physical(furLight, geometryPosition, N, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  vec3 H = normalize(directLight.direction + geometryViewDir);
  float th = dot(T, H);
  float s1 = pow(sqrt(max(1.0 - th * th, 0.0)), 90.0);
  vec3 T2 = normalize(T + N * 0.3);
  float th2 = dot(T2, H);
  float s2 = pow(sqrt(max(1.0 - th2 * th2, 0.0)), 24.0);
  float wrap = saturate(dot(N, directLight.direction) * 0.6 + 0.4);
  // Fade the sheen toward the silhouette, where outward-standing strands would otherwise rim everything in white.
  float facing = smoothstep(0.05, 0.45, abs(dot(geometryNormal, geometryViewDir)));
  // Pale coats already sit near white: a gentler sheen keeps them silky instead of clipped.
  float pale = smoothstep(0.45, 0.85, dot(material.diffuseColor, vec3(0.2126, 0.7152, 0.0722)));
  // Guard hairs carry the bright primary tip highlight; the matte undercoat only a soft one.
  float tip = mix(0.55, 1.35, furGuardG) * (0.3 + 0.7 * vShell);
  vec3 spec = (vec3(s1) * 0.14 + material.diffuseColor * s2 * 0.7) * uSpecStrength * (1.0 + vComb * 1.4) * tip * facing * (1.0 - 0.35 * pale);
  reflectedLight.directSpecular += directLight.color * spec * wrap * furT;

  // Backlit fur: light scattering forward through thin strands near the silhouette, only when the light is behind.
  float back = saturate(dot(-geometryViewDir, directLight.direction));
  float edge = 1.0 - abs(dot(geometryNormal, geometryViewDir));
  reflectedLight.directDiffuse += directLight.color * material.diffuseColor * pow(back, 3.0) * edge * edge * vShell * 0.9;
  // Ears are thin vascular tissue: a warm pink-amber glow through the whole pinna. The pinna's own shadow would
  // cancel it, so it mostly uses the unshadowed sun.
  float ear = 1.0 - step(0.5, abs(vFurPart.x - 3.0));
  vec3 earLight = directLight.color;
  #if NUM_DIR_LIGHTS > 0
    earLight = mix(earLight, directionalLights[0].color, 0.6);
  #endif
  reflectedLight.directDiffuse += earLight * ear * vec3(1.0, 0.42, 0.26) * back * back * (0.35 + 0.65 * edge) * 0.55;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Fur
`;

const FRAG_RIM = /* glsl */ `
// Faint sky bounce grazing the silhouette; the strong backlit glow is directional (RE_Direct_Fur).
float furRim = pow(1.0 - saturate(dot(normal, geometryViewDir)), 4.0);
outgoingLight += uRimColor * furRim * vShell * diffuseColor.rgb * 0.35;
`;

/** Replace an `#include <chunk>` anchor; throws if the anchor is missing so a three upgrade can't silently no-op. */
export function injectChunk(src: string, chunk: string, code: string, where: 'before' | 'after' | 'replace' = 'after'): string {
  const anchor = `#include <${chunk}>`;
  if (!src.includes(anchor)) throw new Error(`Shader anchor missing: ${anchor}`);
  const out = where === 'replace' ? code : where === 'after' ? `${anchor}\n${code}` : `${code}\n${anchor}`;
  return src.replace(anchor, out);
}

// ───────────────────────────── Coat → uniforms ─────────────────────────────

function coatFeatureVectors(coat: Coat) {
  const f = coat.features ?? {};
  return {
    a: new THREE.Vector4(f.belly ?? 0, f.points ?? 0, f.socks ?? 0, f.tailTip ?? 0),
    b: new THREE.Vector4(f.tailRings ?? 0, f.earTips ?? 0, f.mask ?? 0, f.faceStripes ?? 0),
    c: new THREE.Vector4(f.belt ?? 0, f.snowTips ?? 0, f.muzzle ?? 0, f.hood ?? 0),
    d: new THREE.Vector4(f.wing ?? 0, f.saddle ?? 0, coat.scale ?? 1, PATTERN_IDS[coat.pattern]),
  };
}

function makeCoatUniforms(coat: Coat, fur: SpeciesDef['fur'], seed: number) {
  const fv = coatFeatureVectors(coat);
  return {
    uColBase: { value: new THREE.Color(coat.colors[0]) },
    uColSecond: { value: new THREE.Color(coat.colors[1]) },
    uColAccent: { value: new THREE.Color(coat.colors[2]) },
    uColLight: { value: new THREE.Color(coat.colors[3]) },
    uFeatA: { value: fv.a }, uFeatB: { value: fv.b }, uFeatC: { value: fv.c }, uFeatD: { value: fv.d },
    uPatternSeed: { value: seed },
    uDensity: { value: fur.density },
    uThickness: { value: 0.28 },
    uCurl: { value: fur.curl ?? 0 },
  };
}

function applyCoat(u: ReturnType<typeof makeCoatUniforms>, coat: Coat) {
  u.uColBase.value.set(coat.colors[0]);
  u.uColSecond.value.set(coat.colors[1]);
  u.uColAccent.value.set(coat.colors[2]);
  u.uColLight.value.set(coat.colors[3]);
  const fv = coatFeatureVectors(coat);
  u.uFeatA.value.copy(fv.a); u.uFeatB.value.copy(fv.b); u.uFeatC.value.copy(fv.c); u.uFeatD.value.copy(fv.d);
}

// ───────────────────────────── FurSkin ─────────────────────────────

/** Per-animal fur material + stroke ring buffer. */
export class FurSkin {
  readonly material: THREE.MeshStandardMaterial;
  /** Silhouette fins (focused animal only): same uniforms and shading, FUR_FIN variant. */
  readonly finMaterial: THREE.MeshStandardMaterial;
  readonly uniforms;
  private cursor = 0;

  /** featherRoughness > 0 = bird plumage on one base shell (no hair shells). */
  constructor(private fur: SpeciesDef['fur'], coat: Coat, seed: number, featherRoughness = 0) {
    const feathers = featherRoughness > 0;
    this.uniforms = {
      ...makeCoatUniforms(coat, fur, seed),
      // Finer, denser strands read as hair rather than yarn (cost is per fragment, not per strand).
      uDensity: { value: fur.density * 1.45 },
      uShellCount: { value: feathers ? 1 : LOD_SHELLS },
      uFurLength: { value: fur.length },
      uLay: { value: fur.lay ?? 0.5 },
      uRootShade: { value: 0.5 },
      uSpecStrength: { value: 0.32 },
      uStrokeA: { value: Array.from({ length: MAX_STROKES }, () => new THREE.Vector4(0, -999, 0, 0.1)) },
      uStrokeB: { value: Array.from({ length: MAX_STROKES }, () => new THREE.Vector4()) },
      uStrokeT: { value: new Array<number>(MAX_STROKES).fill(-100) },
      uStrokeCount: { value: 0 },
      uTime: furShared.uTime,
      uBreeze: furShared.uBreeze,
      uRimColor: furShared.uRimColor,
    };
    const make = (fin: boolean) => {
      const m = new THREE.MeshStandardMaterial({ roughness: feathers && !fin ? featherRoughness : 0.88, metalness: 0 });
      m.alphaToCoverage = true; // soft strand edges under MSAA; plain discard stays the baseline cutout
      if (fin) { m.defines = { FUR_FIN: '' }; m.side = THREE.DoubleSide; }
      else if (feathers) m.defines = { FUR_FEATHER: '' };
      const key = fin ? 'wps-fur-fin-v1' : feathers ? 'wps-feather-v1' : 'wps-fur-v3';
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, this.uniforms);
        let vs = injectChunk(shader.vertexShader, 'common', VERT_DECL);
        vs = injectChunk(vs, 'begin_vertex', VERT_SHELL);
        let fs = injectChunk(shader.fragmentShader, 'common', FRAG_DECL);
        // Double-sided fins keep the coat normal on both faces (three would flip it on the back face).
        if (fin) fs = injectChunk(fs, 'normal_fragment_begin', 'normal = normalize(vNormal); nonPerturbedNormal = normal;');
        fs = injectChunk(fs, 'color_fragment', FRAG_COLOR, 'replace');
        fs = injectChunk(fs, 'lights_physical_pars_fragment', FRAG_LIGHT);
        fs = injectChunk(fs, 'opaque_fragment', FRAG_RIM, 'before');
        // Shell normals aren't strand normals: full IBL specular would Fresnel-halo every silhouette in white.
        fs = injectChunk(fs, 'lights_fragment_maps', feathers && !fin ? 'radiance *= 0.6;' : 'radiance *= 0.25;');
        shader.vertexShader = vs;
        shader.fragmentShader = fs;
      };
      m.customProgramCacheKey = () => key;
      return m;
    };
    this.material = make(false);
    this.finMaterial = make(true);
  }

  setCoat(coat: Coat) { applyCoat(this.uniforms, coat); }

  setShells(n: number) { this.uniforms.uShellCount.value = n; }

  setFluff(fluff: number) { this.uniforms.uFurLength.value = this.fur.length * fluff; }

  /** pos/dir in rest (bind-pose) space; radius in rest units; strength 0..1; time = furShared clock. */
  addStroke(pos: THREE.Vector3, dir: THREE.Vector3, radius: number, strength: number, time: number) {
    const i = this.cursor;
    this.uniforms.uStrokeA.value[i].set(pos.x, pos.y, pos.z, radius);
    this.uniforms.uStrokeB.value[i].set(dir.x, dir.y, dir.z, strength);
    this.uniforms.uStrokeT.value[i] = time;
    this.cursor = (i + 1) % MAX_STROKES;
    this.uniforms.uStrokeCount.value = Math.min(this.uniforms.uStrokeCount.value + 1, MAX_STROKES);
  }

  clearStrokes() {
    this.uniforms.uStrokeCount.value = 0;
    this.cursor = 0;
  }

  dispose() { this.material.dispose(); this.finMaterial.dispose(); }
}

/**
 * Shared shadow-pass material for every fur mesh. The shadow pass draws only shell 0 (see AnimalFactory's
 * onBeforeShadow), which is the undisplaced hull, so plain depth is exact and one material serves all animals.
 */
export const furDepthMaterial = new THREE.MeshDepthMaterial();

// ───────────────────────────── Coat swatches ─────────────────────────────

const SWATCH_FRAG = /* glsl */ `
varying vec2 vUv;
${FUR_NOISE}
${FUR_COAT}
${FUR_STRAND}
void main() {
  vec2 c = vUv - 0.5;
  if (length(c) > 0.5) discard;
  // A patch of flank: top edge = back, bottom = belly; lower-right corner = paw / points.
  float ny = mix(-0.85, 0.9, vUv.y);
  vec3 n = normalize(vec3(sqrt(max(1.0 - ny * ny, 0.0)), ny, 0.0));
  vec3 p = vec3(0.2, ny * 0.22, (vUv.x - 0.5) * 0.42);
  vec4 part = vec4(0.0, 0.5, 1.0, 1.0);
  vec3 loc = vec3(1.0, ny, (vUv.x - 0.5) * 0.9);
  if (length(vUv - vec2(0.86, 0.14)) < 0.24) { part = vec4(4.0, 0.95, 1.0, 1.0); }
  vec3 flow = vec3(0.0, -0.25, -1.0);
  vec3 col = vec3(0.0);
  float aa = length(fwidth(p * uDensity)) * 0.6 + 0.015;
  const int N = 14;
  for (int s = N - 1; s >= 0; s--) {
    float h = float(s) / float(N - 1);
    vec3 ps = p + flow * h * 0.012;
    float m = s == 0 ? 1.0 : furStrand(ps, n, h, 0.0, aa);
    if (m > 0.5) {
      col = furCoat(ps, n, part, loc, h) * mix(0.45, 1.05, h) * (0.9 + 0.2 * furHash13(floor(ps * uDensity)));
      float sheen = pow(max(1.0 - abs(vUv.y - 0.66) * 3.2, 0.0), 3.0) * h;
      col += sheen * 0.22 * (0.5 + col);
      break;
    }
  }
  gl_FragColor = vec4(col * (0.78 + 0.3 * vUv.y), 1.0);
  #include <colorspace_fragment>
}
`;

let swatchCtx: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.OrthographicCamera; material: THREE.ShaderMaterial } | null = null;
const swatchCache = new Map<string, string>();

/** Crisp 64x64 procedural fur swatch for a coat variant, rendered with the same GLSL as the live fur. */
export function generateCoatSwatchDataUrl(speciesId: string, coatIndex: number, size = 64): string {
  const key = `${speciesId}:${coatIndex}:${size}`;
  const hit = swatchCache.get(key);
  if (hit) return hit;
  const species = SPECIES_BY_ID[speciesId];
  const coat = species?.coats[coatIndex];
  if (!coat || typeof document === 'undefined') return '';
  try {
    if (!swatchCtx) {
      const canvas = document.createElement('canvas');
      const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
      const material = new THREE.ShaderMaterial({
        uniforms: makeCoatUniforms(coat, species.fur, 3.7),
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }',
        fragmentShader: SWATCH_FRAG,
        transparent: true,
      });
      const scene = new THREE.Scene();
      scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));
      swatchCtx = { renderer, scene, camera: new THREE.OrthographicCamera(), material };
    }
    const { renderer, scene, camera, material } = swatchCtx;
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    const u = material.uniforms as ReturnType<typeof makeCoatUniforms>;
    applyCoat(u, coat);
    u.uDensity.value = 36;
    u.uCurl.value = species.fur.curl ?? 0;
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/png');
    swatchCache.set(key, url);
    return url;
  } catch {
    return '';
  }
}
