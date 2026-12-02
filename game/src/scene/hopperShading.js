import * as THREE from 'three';

// Shader changes for Hopper mode, made to three's chunks at import, so every
// material picks them up. Imported first in main.jsx, before any material
// copies its uniforms or any program compiles. All values at zero leave the
// stock shading unchanged; Effects.jsx sets them for the game's scene render
// and the paint pass's mask pass zeroes them again, so other canvases and
// later renders in the frame are untouched.
//
// hopperSurface: x texture blur (mip bias), y bump flattening, z matte,
//   w figure marking (opaque skinned meshes write 0.5 into alpha).
// hopperFigure, for skinned meshes: x texture blur, y bump flattening,
//   z two-tone light split, w split softness.
//
// Shared typed arrays: material uniform clones keep the reference (see
// atmosphere.js).
export const hopperSurface = { value: new Float32Array(4) };
export const hopperFigure = { value: new Float32Array(4) };

// Set only inside a render of the game scene. Portrait previews share ShaderLib.
export const illustration = { value: new Float32Array(2) };

// Rigid pieces can be children of a bone. They belong inside the outline too.
// Material names here are authored on the modular patient assets.
export function markIllustratedActor(root) {
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!material) continue;
      const skin = /^(Patient_(FacialSkin|Hands|WristSkin|Lips)|Carmela_LidSkin)$/.test(material.name);
      const textile = /Fabric|ApronLinen|Shirtwaist/i.test(material.name);
      if (skin || textile || !mesh.isSkinnedMesh) {
        material.defines = { ...material.defines };
        if (skin) material.defines.ILLUSTRATED_SKIN = 1;
        if (textile) material.defines.ILLUSTRATED_TEXTILE = 1;
        if (!mesh.isSkinnedMesh) material.defines.ILLUSTRATED_ACCESSORY = 1;
      }
    }
  });
}

for (const shader of Object.values(THREE.ShaderLib)) {
  if (!shader.fragmentShader?.includes('#include <opaque_fragment>')) continue;
  shader.uniforms.illustration = illustration;
  shader.uniforms.hopperSurface = hopperSurface;
  shader.uniforms.hopperFigure = hopperFigure;
}

function patch(name, from, to) {
  if (!THREE.ShaderChunk[name].includes(from)) throw new Error(`hopperShading: ${name} changed`);
  THREE.ShaderChunk[name] = THREE.ShaderChunk[name].replace(from, to);
}

// Fragment shaders cannot see skinning, so the vertex stage passes it on.
// The uv chunks always come in vertex/fragment pairs; begin_vertex does not
// (shadow and points shaders include it alone), hence the define guard.
THREE.ShaderChunk.uv_pars_vertex += '\n#define HOPPER_SHADING\nvarying float vFigure;\n';
THREE.ShaderChunk.uv_vertex += '\nvFigure = 0.0;\n';
patch('skinning_vertex', '#endif', '#ifdef HOPPER_SHADING\n\tvFigure = 1.0;\n#endif\n#endif');
THREE.ShaderChunk.uv_pars_fragment += `
#define HOPPER_SHADING
varying float vFigure;
uniform vec2 illustration;
uniform vec4 hopperSurface;
uniform vec4 hopperFigure;
`;

// Plain fields of colour: a blurrier mip for colour only. Alpha keeps the
// sharp sample so leaf and railing cutouts do not thin out or vanish.
patch('map_fragment', 'vec4 sampledDiffuseColor = texture2D( map, vMapUv );', `vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef HOPPER_SHADING
	float hopperBias = mix( hopperSurface.x, hopperFigure.x, vFigure );
	#ifdef ILLUSTRATED_TEXTILE
    if (illustration.x > .5) hopperBias = 2.4;
  #elif defined(ILLUSTRATED_SKIN)
    if (illustration.x > .5) hopperBias = .65;
  #endif
  if ( hopperBias > 0.0 ) sampledDiffuseColor.rgb = texture2D( map, vMapUv, hopperBias ).rgb;
	#endif`);

patch('normal_fragment_maps', 'mapN.xy *= normalScale;', `mapN.xy *= normalScale;
	#ifdef HOPPER_SHADING
	mapN.xy *= 1.0 - mix( hopperSurface.y, hopperFigure.y, vFigure );
	#endif`);

// The larger folds come from the mesh. Reduce the scanned weave and pores
// only after a material's custom normal layers have been applied.
THREE.ShaderChunk.lights_physical_fragment = `
#ifdef HOPPER_SHADING
  if (illustration.x > .5 && vFigure > .5) normal = normalize(mix(normal, nonPerturbedNormal, .68));
#endif
` + THREE.ShaderChunk.lights_physical_fragment;

// Last, after the roughness map has multiplied in.
THREE.ShaderChunk.roughnessmap_fragment += `
#ifdef HOPPER_SHADING
roughnessFactor = mix( roughnessFactor, 1.0, hopperSurface.z );
#endif
`;

// The paper keeps its printed repeat. Compressing it toward a smoky teal lets
// the patient read against it without blurring the gilt pattern.
THREE.ShaderChunk.map_fragment += `
#if defined(ILLUSTRATED_WALLPAPER) && defined(HOPPER_SHADING)
  if (illustration.x > .5) {
    float motif = smoothstep(.045, .37, dot(diffuseColor.rgb, vec3(.2126, .7152, .0722)));
    vec3 wallpaper = mix(vec3(.076, .139, .128), vec3(.31, .29, .202), motif);
    diffuseColor.rgb = mix(diffuseColor.rgb, wallpaper, .72);
  }
#endif
#if defined(ILLUSTRATED_BROCADE) && defined(USE_MAP) && defined(HOPPER_SHADING)
  if (illustration.x > .5) {
    // The two cloth UV islands share this atlas with the carved wooden frame.
    vec2 uv = vMapUv;
    bool seat = uv.x < .43 && uv.y > .35 && uv.y < .76;
    bool back = uv.x > .51 && uv.x < .88 && uv.y > .59 && uv.y < .90;
    float cloth = float(seat || back) * smoothstep(.38, .65, diffuseColor.g / max(.008, diffuseColor.r));
    float flower = smoothstep(.035, .48, dot(diffuseColor.rgb, vec3(.2126, .7152, .0722)));
    vec3 brocade = mix(vec3(.032, .072, .068), vec3(.165, .228, .172), flower);
    diffuseColor.rgb = mix(diffuseColor.rgb, brocade, cloth * .92);
  }
#endif
`;

// Shape broad light values independently of albedo: the seam on a dark sleeve
// and the iris of a dark eye keep their own colours inside a lit plane.
THREE.ShaderChunk.opaque_fragment = `
#if defined(STANDARD) && defined(HOPPER_SHADING)
  if (illustration.x > 0.5) {
    float figure = vFigure;
    #ifdef ILLUSTRATED_ACCESSORY
      figure = 1.0;
    #endif
    vec3 paper = diffuseColor.rgb;
    vec3 luma = vec3(.2126, .7152, .0722);
    float lightness = dot(totalDiffuse, luma) / max(.008, dot(paper, luma));
    float lit = smoothstep(.27, .50, lightness);
    float high = smoothstep(.78, 1.16, lightness);
    float value = mix(min(.17, lightness * 1.48), .59, lit) + .35 * high;
    #ifdef ILLUSTRATED_SKIN
      lit = smoothstep(.14, .68, lightness);
      value = mix(min(.29, lightness * 1.5), .65, lit) + .32 * high;
    #endif
    vec3 hue = clamp(totalDiffuse / max(.015, lightness) / max(paper, vec3(.018)), .52, 1.65);
    vec3 pigment = paper * value * mix(vec3(1.), hue, .66);
    pigment *= mix(vec3(.91, .97, 1.075), vec3(1.055, 1.016, .97), lit);
    #ifdef ILLUSTRATED_SKIN
      pigment *= mix(vec3(1.085, .995, .958), vec3(1.), lit);
    #endif
    float matte = (1.0 - metalnessFactor) * smoothstep(.15, .66, roughnessFactor);
    outgoingLight += (pigment - totalDiffuse) * matte * mix(.32, .78, figure);
    outgoingLight -= totalSpecular * matte * mix(.16, .43, figure);
    float facing = abs(dot(normal, normalize(vViewPosition)));
    float turn = 1.0 - smoothstep(.06, .27 + min(.12, fwidth(facing)), facing);
    outgoingLight *= 1.0 - .19 * turn * figure * matte;
    outgoingLight = max(vec3(0.), outgoingLight);
  }
#endif
` + THREE.ShaderChunk.opaque_fragment;

// Figures: one clean split between the lit and the shaded side, as on a
// painted doll, with a little of the falloff kept across the lit side.
const SPLIT = `float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	#ifdef HOPPER_SHADING
	float hopperLit = smoothstep( 0.0, hopperFigure.w + 1e-3, dotNL ) * ( 0.75 + 0.25 * dotNL );
	dotNL = mix( dotNL, hopperLit, hopperFigure.z * vFigure );
	#endif`;
for (const name of ['lights_physical_pars_fragment', 'lights_lambert_pars_fragment', 'lights_phong_pars_fragment']) {
  patch(name, 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );', SPLIT);
}

THREE.ShaderChunk.opaque_fragment += `
#if defined( OPAQUE ) && defined( HOPPER_SHADING )
  if ( hopperSurface.w > 0.5 && vFigure > 0.5 ) gl_FragColor.a = 0.5;
  #ifdef ILLUSTRATED_ACCESSORY
    if (illustration.y > 0.5) gl_FragColor.a = 0.5;
  #else
    if (illustration.y > 0.5 && vFigure > 0.5) gl_FragColor.a = 0.5;
  #endif
#endif
`;
