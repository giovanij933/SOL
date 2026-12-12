/**
 * The frame's exposure, shared by every physical material (ADR-0010).
 *
 * Physical shaders compute luminance relative to a white Lambertian surface lit face-on by
 * the Sun at 1 au (sim/exposure.ts) and write `expose(L)`: times the exposure, so the
 * half-float target holds display values of order 1 whatever the scene's brightness (the Sun
 * at 10⁴, Neptune's night side at 10⁻⁹), clamped below the half-float maximum. Overlays
 * (orbit lines, markers, star sprites) write display values directly and are not exposed.
 *
 * The target's alpha marks physical pixels for the meter (render/postprocess.ts): bodies,
 * rings and air set it. Markers and orbit lines clear it under themselves, so their display
 * brightness never reads as light; star sprites leave it alone (they carry about their
 * physical flux, see sim/exposure.ts, and count where they shine through air). Clearing
 * writes CLEARED_ALPHA, far below zero, rather than 0: a pixel an overlay only partly covers
 * (the multisampled edges of a line across a planet) then still reads as non-physical,
 * instead of as the planet with the line's light added; so do the meter's bilinear taps
 * that touch it. three.js clamps a node material's output at zero ("unsigned floats for
 * render targets"), so the value is set as the material's output node, after that clamp
 * (`overlayBlending`): set as the colour node's alpha it arrived as 0, and the partly
 * covered edges of every line and marker over air or a planet were metered as light.
 */

import { AddEquation, CustomBlending, OneFactor, ZeroFactor } from 'three';
import { min, output, uniform, vec3, vec4 } from 'three/tsl';
import type { Node, NodeMaterial } from 'three/webgpu';

/** Largest display value written (the half-float maximum is 65 504). */
export const HDR_MAX = 6e4;

/** Display value per unit relative luminance, for the frame being drawn. */
export const exposure = uniform(1);

/** Relative luminance → display value: times the exposure, clamped to the half-float range. */
export function expose(rgb: Node<'vec3'>): Node<'vec3'> {
  return min(rgb.mul(exposure), vec3(HDR_MAX));
}

/** Alpha a clearing overlay writes (see above): one covered sample in 16 outweighs the rest. */
export const CLEARED_ALPHA = -1024;

/**
 * Additive colour. `mask`: 'clear' marks the meter's mask non-physical where drawn
 * (markers, lines: not light), writing CLEARED_ALPHA as the material's output alpha (set
 * here, after three.js's clamp at zero; see above); 'keep' leaves it alone (stars, the
 * Sun's glare). The material's colour node outputs `overlayAlpha(mask)` as its alpha.
 */
export function overlayBlending(m: NodeMaterial, mask: 'clear' | 'keep'): void {
  m.blending = CustomBlending;
  m.blendEquation = AddEquation;
  m.blendSrc = OneFactor;
  m.blendDst = OneFactor;
  m.blendEquationAlpha = AddEquation;
  m.blendSrcAlpha = mask === 'keep' ? ZeroFactor : OneFactor;
  m.blendDstAlpha = mask === 'keep' ? OneFactor : ZeroFactor;
  m.outputNode = mask === 'clear' ? vec4(output.rgb, CLEARED_ALPHA) : null;
}

/** The alpha an overlay's material outputs, with `overlayBlending(m, mask)`. */
export function overlayAlpha(mask: 'clear' | 'keep'): number {
  return mask === 'clear' ? CLEARED_ALPHA : 0;
}
