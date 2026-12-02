import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Color, Uniform, Vector3 } from 'three';
import { BloomEffect, Effect, ToneMappingMode, VignetteEffect } from 'postprocessing';
import {
  EffectComposer, Bloom, DepthOfField, N8AO, ToneMapping, Vignette, wrapEffect,
} from '@react-three/postprocessing';
import { getInteraction, subscribe } from '../world/interaction.js';
import { examinationFocus, subscribeExamination } from '../consultation/examPresentation.js';
import { HopperPaintPass } from './hopperPaint.js';
import { IllustratedInk } from './illustratedInk.js';
import { SeuratPaintPass } from './seuratPaint.js';
import { hopperFigure, hopperSurface } from './hopperShading.js';
import { StageSetEffect, stageSetMounted, stageSetTarget } from './stageSet.js';
import { subscribePlayer } from '../world/player.js';

// The authored warm cast: period-photograph warmth without disturbing the HDR
// balance that bloom reads from. Outdoors only — the gaslit interiors are
// already warm. Saturation and contrast ride along in the same pass because a
// second full-screen pass would cost as much as this one does and buy nothing.
const WARM_TINT = new Vector3(1.045, 1.0, 0.945);

// The input is linear light. Contrast pivoting at 0.5 there subtracted a fixed
// amount from every channel, which zeroed red and green in the shade and left
// it indigo. It now acts on luminance in a rough gamma-2 space, pivoting at
// mid-grey, and scales the colour by the change, so hue is never touched.
class WarmGradeEffect extends Effect {
  constructor() {
    super(
      'WarmGradeEffect',
      'uniform vec3 tint;'
        + 'uniform float saturation;'
        + 'uniform float contrast;'
        + 'void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {'
        + '  vec3 c = inputColor.rgb * tint;'
        // Rec. 709 luma: desaturating toward plain average green would go muddy.
        + '  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));'
        + '  c = max(mix(vec3(luma), c, saturation), 0.0);'
        + '  float graded = max((sqrt(luma) - 0.43) * contrast + 0.43, 0.0);'
        + '  c *= graded * graded / max(luma, 1e-5);'
        + '  outputColor = vec4(c, inputColor.a);'
        + '}',
      {
        uniforms: new Map([
          ['tint', new Uniform(WARM_TINT.clone())],
          ['saturation', new Uniform(1)],
          ['contrast', new Uniform(1)],
        ]),
      },
    );
  }
}
const WarmGrade = wrapEffect(WarmGradeEffect);
const StageSet = wrapEffect(StageSetEffect);

const scratchColor = new Color();

// The composer forces the renderer to NoToneMapping and expects a pass of its
// own to do the job, so the panel's selection has to be restated here. Without
// it the whole game renders untonemapped and the exposure slider does nothing.
const TONE_MAPPING_MODES = {
  ACESFilmic: ToneMappingMode.ACES_FILMIC,
  AgX: ToneMappingMode.AGX,
  Neutral: ToneMappingMode.NEUTRAL,
  Linear: ToneMappingMode.LINEAR,
};

// Bloom gives the sun and gaslights their glow; the sky's over-1.0 cloud
// rims are aimed at exactly this pass. Indoors, ambient occlusion does the
// heavy lifting: without it a lamp-lit room reads as flat, with corners as
// bright as the middle of the floor.
//
// Two rules hold this file together, both learned the hard way:
//
// No ref on an effect. @react-three/postprocessing memoises each effect on
// JSON.stringify of its props, and under React 19 the ref is a prop — so the
// moment it holds an effect, the stringify walks three's circular parent
// chain and throws, taking the canvas down on the next re-render.
//
// No live values as props either. Nothing re-renders this component when a
// slider writes into the runtime, so anything passed as JSX is frozen at
// mount. That is why the AO sliders moved and the image did not.
//
// The composer ref is safe, so both are reached through its passes instead.
// The focus of a close examination or of the consultation's examination
// reading, or null. Depth of field is the one pass that runs only for these
// modes, so it is switched in on this rather than left in the chain at zero
// strength. Re-rendering on it is cheap: the value changes twice per
// examination. A prop under the glass wants a razor focus band; the patient
// reading keeps the whole figure sharp and melts the room behind her.
function examineFocusNow() {
  const using = getInteraction().using;
  if (using?.kind === 'examine' && using.framing?.target) {
    return { target: using.framing.target, range: 0.16, bokeh: 5 };
  }
  const reading = examinationFocus();
  // The focus target sits inside the chest, while the face, sleeves, and
  // presented hands may be half a metre nearer. Keep that whole volume clean.
  return reading ? { target: reading, range: 1.8, bokeh: 5.5 } : null;
}

function useExamineFocus() {
  const [focus, setFocus] = useState(examineFocusNow);
  useEffect(() => subscribe(() => setFocus(examineFocusNow())), []);
  useEffect(() => subscribeExamination(() => setFocus(examineFocusNow())), []);
  return focus;
}

// Paint settings are switched from the settings menu, which does not
// re-render this component, so it listens for the change itself.
function useTuning(runtime, id) {
  const [value, setValue] = useState(runtime.values[id]);
  useEffect(() => runtime.onChange((changed, next) => { if (changed === id) setValue(next); }), [runtime, id]);
  return value;
}

// Expanded neurasthenia (stageSet.js) joins the chain only while the nerves
// are high enough to show it, or the preview slider is up.
function useStageSet(runtime) {
  const [mounted, setMounted] = useState(() => stageSetMounted(runtime.values));
  useEffect(() => {
    const update = () => setMounted(stageSetMounted(runtime.values));
    const stopPlayer = subscribePlayer(update);
    const stopTuning = runtime.onChange(update);
    return () => { stopPlayer(); stopTuning(); };
  }, [runtime]);
  return mounted;
}

export default function Effects({ runtime, indoors }) {
  const composerRef = useRef();
  const stageSet = useStageSet(runtime);
  const examineFocus = useExamineFocus();
  const style = useTuning(runtime, 'paintStyle');
  const illustrated = style === 'illustrated';
  const painted = style !== 'off' && !illustrated;
  const ink = useMemo(() => illustrated ? new IllustratedInk() : null, [illustrated]);
  useEffect(() => () => ink?.dispose(), [ink]);
  const dots = useTuning(runtime, 'paintMethod') === 'dots';
  const dpr = useThree((state) => state.viewport.dpr);
  const camera = useThree((state) => state.camera);
  // Named for Hopper, but Seurat's pass stands in here too: both carry a
  // maskPass and both want the scene-side shading switched on.
  const hopperPass = useMemo(() => {
    if (!painted) return null;
    return dots ? new SeuratPaintPass(runtime) : new HopperPaintPass(camera, runtime);
  }, [painted, dots, camera, runtime]);
  useEffect(() => () => hopperPass?.dispose(), [hopperPass]);
  // Retina rendering already supersamples the image. Extra MSAA there adds
  // substantial bandwidth and resolve work without a visible edge benefit.
  // Do not substitute FXAA here: it has twice caused a substantial full-scene
  // quality regression in playtesting. Fix shimmering facade geometry at the
  // asset/LOD level, or evaluate targeted MSAA/SMAA separately.
  const multisampling = dpr >= 1.5 ? 0 : 2;
  const vignetteBase = indoors ? 0.55 : 0.24;

  useFrame((_, delta) => {
    const composer = composerRef.current;
    if (!composer) return;
    let stage = null;
    let bloom = null;
    let ao = null;
    let grade = null;
    let vignette = null;
    for (const pass of composer.passes) {
      for (const effect of pass.effects ?? []) {
        if (effect instanceof BloomEffect) bloom = effect;
        else if (effect instanceof VignetteEffect) vignette = effect;
        else if (effect instanceof WarmGradeEffect) grade = effect;
        else if (effect instanceof StageSetEffect) stage = effect;
      }
      // n8ao keeps its settings on a config object rather than on uniforms.
      if (pass.configuration?.aoRadius !== undefined) ao = pass;
    }

    const values = runtime.values;
    stage?.advance(camera, delta, stageSetTarget(values), indoors);
    // Only for this frame's scene render; the mask pass zeroes them again
    // (hopperShading.js).
    const on = hopperPass ? 1 : 0;
    hopperSurface.value.set([values.hopperTextureBlur * on, values.hopperFlatten * on, values.hopperMatte * on, on]);
    hopperFigure.value.set([
      values.hopperFigureTextureBlur * on, values.hopperFigureFlatten * on,
      values.hopperFigureSplit * on, values.hopperFigureSplitSoftness,
    ]);
    if (bloom) {
      bloom.intensity = values.bloomIntensity * (illustrated ? .64 : 1);
      bloom.luminanceMaterial.threshold = values.bloomThreshold;
    }
    if (ao) {
      const intensity = values.aoIntensity * (illustrated ? .72 : 1);
      const radius = values.aoRadius;
      // Writes go through n8ao's Proxy, and some of them rebuild render
      // targets, so only push a value that actually changed.
      if (ao.configuration.intensity !== intensity) ao.configuration.intensity = intensity;
      if (ao.configuration.aoRadius !== radius) ao.configuration.aoRadius = radius;
    }
    if (grade) {
      // Warmth scales the authored cast; the tint colour multiplies on top, so
      // leaving it white keeps the look exactly as authored. Indoors the pass
      // carries only the player's contrast setting: warmth and saturation stay
      // neutral so the authored gaslit look does not shift.
      const warmth = indoors ? 0 : values.gradeWarmth;
      scratchColor.set(values.gradeTint);
      grade.uniforms.get('tint').value.set(
        (1 + (WARM_TINT.x - 1) * warmth) * scratchColor.r,
        (1 + (WARM_TINT.y - 1) * warmth) * scratchColor.g,
        (1 + (WARM_TINT.z - 1) * warmth) * scratchColor.b,
      );
      grade.uniforms.get('saturation').value = indoors ? 1 : values.saturation;
      grade.uniforms.get('contrast').value = values.contrast;
    }
    // Indoors and outdoors carry different authored vignettes, so the slider
    // scales whichever one this composer mounted rather than replacing it.
    if (vignette) {
      // Examination adds its own shaped room falloff in the consultation UI.
      // Doubling the full-screen vignette buried the patient and the set.
      const examScale = examineFocus ? 0.62 : 1;
      vignette.darkness = vignetteBase * values.vignetteAmount * examScale * (illustrated ? .58 : 1);
    }
  });

  return (
    // Keyed on the pixel ratio: adaptive DPR resizes the drawing buffer, but
    // the composer's internal targets (n8ao's especially) keep their old
    // resolution, and stale half-res AO smears dark ghosts on the walls.
    // Steps are rare by design, so a rebuild per step is cheap.
    // Keyed on the paint pass too: swapping one pass object for another in a
    // live composer leaves the new one out of the chain.
    <EffectComposer key={`${dpr}:${illustrated}:${painted && dots}`} ref={composerRef} multisampling={multisampling}>
      {/* Each effect is switched in and out of the chain rather than turned
          down to zero: a pass that still runs still costs its full-screen
          work, which is the whole point when measuring where frames go. */}
      {/* First: reads the figure mark from the raw scene's alpha. */}
      {ink ? <primitive object={ink.maskPass} /> : <></>}
      {hopperPass ? <primitive object={hopperPass.maskPass} /> : <></>}
      {/* Not under Seurat: the dabs average away contact shading. */}
      {(indoors || runtime.values.aoOutdoors) && runtime.values.aoEnabled && !(painted && dots) ? (
        // Half the default sample count and a plain upsample: measured at 3 ms
        // of an 11 ms office frame, with no visible change in the room.
        <N8AO distanceFalloff={1} halfRes aoSamples={8} depthAwareUpsampling={false} color="#120d08" />
      ) : (
        <></>
      )}
      {runtime.values.bloomEnabled ? <Bloom mipmapBlur luminanceSmoothing={0.24} /> : <></>}
      {/* Close examination throws the room away behind the object. The target
          is the same point the camera orbits, so focus follows the framing and
          never has to be chased. Before the tone map, or the bokeh discs come
          out grey. */}
      {examineFocus ? (
        <DepthOfField
          target={examineFocus.target}
          worldFocusRange={examineFocus.range}
          bokehScale={examineFocus.bokeh}
          resolutionScale={examineFocus.scale}
        />
      ) : (
        <></>
      )}
      {/* Order matters: bloom works on the HDR scene, the tone map compresses
          it, and the vignette darkens the finished image. Exposure rides in on
          the renderer, which FrameSettings keeps current. */}
      <ToneMapping mode={TONE_MAPPING_MODES[runtime.values.toneMapping] ?? ToneMappingMode.AGX} />
      {/* After the tone map: palette and value steps are judged on the
          finished picture. A Pass, so it splits the effect chain here. */}
      {ink ? <primitive object={ink} /> : <></>}
      {hopperPass ? <primitive object={hopperPass} /> : <></>}
      {/* Mounted indoors too so the settings menu's contrast slider works
          everywhere; at default contrast the indoor pass is a no-op. */}
      {runtime.values.gradeEnabled ? <WarmGrade /> : <></>}
      {/* Before the vignette, so the dark set still falls off at the edges. */}
      {stageSet ? <StageSet /> : <></>}
      {/* The exterior already has strong edge contrast from sky, buildings,
          and the HUD. A lighter vignette keeps facade detail out of black. */}
      {runtime.values.vignetteEnabled ? (
        <Vignette eskil={false} offset={0.28} darkness={vignetteBase} />
      ) : (
        <></>
      )}
    </EffectComposer>
  );
}
