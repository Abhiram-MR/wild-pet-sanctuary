import type * as THREE from 'three';

/** 0 = mobile / software GL, 1 = integrated (Iris Xe class), 2 = discrete / Apple Silicon. */
export type QualityTier = 0 | 1 | 2;

const MAX_DPR: Record<QualityTier, number> = { 0: 1.25, 1: 1.5, 2: 1.75 };
const MIN_DPR = 0.75;

/** `?tier=0|1|2` overrides detection; otherwise a GPU-name heuristic (no network, unlike benchmark-based detectors). */
export function detectTier(renderer: THREE.WebGLRenderer): QualityTier {
  const forced = new URLSearchParams(location.search).get('tier');
  if (forced === '0' || forced === '1' || forced === '2') return Number(forced) as QualityTier;
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || /Mali|Adreno|PowerVR|SwiftShader|llvmpipe|Software|Microsoft Basic/i.test(gpu)) return 0;
  if (/Intel|Iris|UHD|Apple GPU|Radeon\(TM\) (Vega|Graphics)|Radeon Graphics/i.test(gpu)) return 1;
  return 2;
}

/**
 * Frame-time governor: a 30-frame EMA of the real frame interval steps the pixel ratio down when the GPU can't hold
 * ~50 fps for 2 s and back up after 5 s of headroom. (vsync pins a healthy frame at 16.7 ms, so "slow" means > 20 ms.)
 */
export class QualityManager {
  readonly tier: QualityTier;
  private ema = 1 / 60;
  private slowFor = 0;
  private fastFor = 0;
  private upAfter = 5;
  private dpr: number;
  private maxDpr: number;

  constructor(private renderer: THREE.WebGLRenderer, private onDprChange: () => void) {
    this.tier = detectTier(renderer);
    this.maxDpr = Math.min(window.devicePixelRatio || 1, MAX_DPR[this.tier]);
    this.dpr = this.maxDpr;
    renderer.setPixelRatio(this.dpr);
    renderer.domElement.dataset.tier = String(this.tier);
  }

  update(dt: number) {
    if (dt <= 0 || dt >= 0.12) return; // tab switches / shader-compile hitches are not a steady state
    this.ema += (dt - this.ema) / 30;
    this.slowFor = this.ema > 0.02 ? this.slowFor + dt : 0;
    this.fastFor = this.ema < 0.0175 ? this.fastFor + dt : 0;
    if (this.slowFor > 2 && this.dpr > MIN_DPR) {
      this.setDpr(this.dpr - 0.125);
      this.upAfter = Math.min(this.upAfter * 2, 120); // back off retries so a vsync-capped GPU doesn't oscillate
    } else if (this.fastFor > this.upAfter && this.dpr < this.maxDpr) this.setDpr(this.dpr + 0.125);
  }

  get pixelRatio() { return this.dpr; }

  private setDpr(v: number) {
    this.dpr = Math.min(this.maxDpr, Math.max(MIN_DPR, v));
    this.slowFor = this.fastFor = 0;
    this.renderer.setPixelRatio(this.dpr);
    this.onDprChange();
  }
}
