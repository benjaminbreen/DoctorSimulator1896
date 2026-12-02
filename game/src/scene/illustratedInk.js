import { LinearFilter, RedFormat, Uniform, Vector2, WebGLRenderTarget } from 'three';
import { Effect } from 'postprocessing';
import { FigureMaskPass } from './hopperPaint.js';

// Keep the figure mark before bloom replaces alpha. Draw on the inside of the
// silhouette so hats meeting faces and people crossing furniture stay clean.
export class IllustratedInk extends Effect {
  constructor() {
    const mask = new WebGLRenderTarget(1, 1, {
      format: RedFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter,
    });
    super('IllustratedInk', `
      uniform sampler2D figureMask;
      uniform vec2 penStep;
      float paperValue(vec2 uv) {
        return dot(texture2D(inputBuffer, uv).rgb, vec3(.2126, .7152, .0722));
      }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        float center = texture2D(figureMask, uv).r;
        vec2 dx = vec2(penStep.x, 0.), dy = vec2(0., penStep.y);
        float inner = min(min(texture2D(figureMask, uv - dx).r, texture2D(figureMask, uv + dx).r),
                          min(texture2D(figureMask, uv - dy).r, texture2D(figureMask, uv + dy).r));
        float silhouette = center * max(0., center - inner);
        // The dark side of a sharp value change picks out lids, lapels and
        // collars. Gentle cheek gradients and cloth weave stay unmarked.
        float detail = 0.;
        if (inner > .5) {
          float value = paperValue(uv);
          float neighbor = max(max(paperValue(uv - dx), paperValue(uv + dx)),
                               max(paperValue(uv - dy), paperValue(uv + dy)));
          detail = smoothstep(.19, .50, (neighbor - value) / (.065 + neighbor));
        }
        vec3 ink = inputColor.rgb * vec3(.39, .32, .35);
        outputColor = vec4(mix(inputColor.rgb, ink, max(.84 * silhouette, .46 * detail)), 1.0);
      }`, { uniforms: new Map([
      ['figureMask', new Uniform(mask.texture)], ['penStep', new Uniform(new Vector2())],
    ]) });
    this.mask = mask;
    this.maskPass = new FigureMaskPass(mask);
  }

  setSize(width, height) {
    this.mask.setSize(width, height);
  }

  update(renderer) {
    const radius = .88 * renderer.getPixelRatio();
    this.uniforms.get('penStep').value.set(radius / this.mask.width, radius / this.mask.height);
  }
}
