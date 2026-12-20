import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

// 桌面端后处理管线（按需动态加载，移动端零下载零开销）
export function createPostProcessingPipeline({ renderer, scene, camera, dpr }) {
  try {
    const isWebGL2 = renderer.capabilities.isWebGL2;
    const supportsHalfFloatRT = isWebGL2 && (
      renderer.extensions.has('EXT_color_buffer_float') ||
      renderer.extensions.has('EXT_color_buffer_half_float')
    );
    const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, {
      type: supportsHalfFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: supportsHalfFloatRT ? 4 : 0
    });
    const composer = new EffectComposer(renderer, rt);
    composer.setPixelRatio(dpr);
    composer.setSize(innerWidth, innerHeight);
    composer.addPass(new RenderPass(scene, camera));

    let gtaoPass = null;
    try {
      gtaoPass = new GTAOPass(scene, camera, innerWidth, innerHeight);
      gtaoPass.blendIntensity = 0.62;
      gtaoPass.updateGtaoMaterial({
        radius: 0.24,
        distanceExponent: 1.6,
        thickness: 1.2,
        scale: 1.05,
        samples: 12
      });
      gtaoPass.overrideVisibility = () => {
        const cache = gtaoPass._visibilityCache;
        scene.traverse((obj) => {
          cache.set(obj, obj.visible);
          if (!obj.visible) return;
          if (obj.isPoints || obj.isLine || obj.isSprite) {
            obj.visible = false;
            return;
          }
          const mat = obj.material;
          if (!mat) return;
          const skipMat = (m) => !m || m.visible === false || m.transparent === true || m.depthWrite === false || m.alphaTest > 0;
          if (Array.isArray(mat) ? mat.some(skipMat) : skipMat(mat)) {
            obj.visible = false;
          }
        });
      };
      gtaoPass.enabled = false;
      composer.addPass(gtaoPass);
    } catch {
      gtaoPass = null;
    }

    const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.36, 0.45, 0.78);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    return { composer, gtaoPass, bloomPass };
  } catch {
    return { composer: null, gtaoPass: null, bloomPass: null };
  }
}
