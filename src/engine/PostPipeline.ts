import * as THREE from 'three';
import { BloomEffect, DepthOfFieldEffect, EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode, VignetteEffect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

/**
 * High-tier HDR post chain (tier 2 only; tier 0/1 render straight to the MSAA backbuffer). The composer's multisampled
 * HalfFloat target keeps alpha-to-coverage fur edges. Scene materials skip tone mapping/colour conversion automatically when
 * rendering into a render target; the final ToneMappingEffect includes three's (Punchy-patched) AgX chunk and reads
 * renderer.toneMappingExposure, so the look matches the forward path.
 */
export class PostPipeline {
  private composer: EffectComposer;
  private dof: DepthOfFieldEffect;
  private dofPass: EffectPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
    this.composer.addPass(new RenderPass(scene, camera));
    const ao = new N8AOPostPass(scene, camera, 1, 1);
    // transparencyAware auto-detects water/particles and re-renders the scene + shadow map twice per frame; disable it.
    Object.assign(ao.configuration, {
      aoRadius: 1.2, distanceFalloff: 0.8, intensity: 2.5, halfRes: true,
      gammaCorrection: false, colorMultiply: true, transparencyAware: false,
    });
    ao.setQualityMode('Performance');
    ao.configuration.aoSamples = 6;
    ao.configuration.denoiseIterations = 1;
    ao.configuration.denoiseRadius = 10;
    this.composer.addPass(ao);
    this.dof = new DepthOfFieldEffect(camera, { focusDistance: 3, focusRange: 1.6, bokehScale: 2.2, resolutionScale: 0.5 });
    // Separate pet-only DoF pass so roaming pays zero CoC/bokeh passes.
    this.dofPass = new EffectPass(camera, this.dof);
    this.dofPass.enabled = false;
    this.composer.addPass(this.dofPass);
    this.composer.addPass(new EffectPass(camera,
      new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.4, intensity: 0.32, resolutionScale: 0.5, levels: 5 }),
      new VignetteEffect({ offset: 0.3, darkness: 0.35 }),
      new ToneMappingEffect({ mode: ToneMappingMode.AGX })));
  }

  setSize(w: number, h: number) { this.composer.setSize(w, h, false); }

  /** Pet mode: macro bokeh focused on the animal; roam stays sharp. */
  render(dt: number, petFocus: THREE.Vector3 | null) {
    this.dofPass.enabled = petFocus !== null;
    if (petFocus) this.dof.target = petFocus;
    this.composer.render(dt);
  }

  dispose() { this.composer.dispose(); }
}
