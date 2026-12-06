/**
 * Sets the frame's alpha to 1 everywhere, leaving its colour alone.
 *
 * The body shaders write their antialiased edge coverage to alpha (alpha-to-coverage needs
 * it), so a limb pixel ends the frame with alpha < 1. The output pass carries alpha to the
 * canvas, and the WebGL 2 backend always makes the canvas transparent: every limb would be
 * darkened, a dark outline wherever a body is drawn over something bright (Earth's
 * atmosphere, a moon crossing Jupiter). One full-screen triangle drawn last, blending
 * colour × 1 + 0 and alpha 1, removes that.
 */

import {
  AddEquation,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  OneFactor,
  ZeroFactor,
} from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { positionGeometry, vec4 } from 'three/tsl';

export function createAlphaFill(): Mesh {
  const geometry = new BufferGeometry();
  // One triangle covering clip space [−1, 1]².
  geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const m = new MeshBasicNodeMaterial();
  m.vertexNode = vec4(positionGeometry.xy, 0, 1);
  m.colorNode = vec4(0, 0, 0, 1);
  m.side = DoubleSide;
  m.transparent = true;
  m.depthTest = false;
  m.depthWrite = false;
  m.blending = CustomBlending;
  m.blendEquation = AddEquation;
  m.blendSrc = ZeroFactor;
  m.blendDst = OneFactor;
  m.blendEquationAlpha = AddEquation;
  m.blendSrcAlpha = OneFactor;
  m.blendDstAlpha = ZeroFactor;
  const mesh = new Mesh(geometry, m);
  mesh.name = 'alpha-fill';
  mesh.frustumCulled = false;
  // After every other layer.
  mesh.renderOrder = 1e6;
  return mesh;
}
