"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * GradientAscii: an animated WebGL2 background of a soft glow drawn in text
 * characters.
 *
 * A slow glow lies over a dark (or light) background, and a grid of characters
 * lies over the glow: the brighter the spot, the further along `characters` it
 * picks. Characters flicker a little on their own, scramble under the pointer,
 * and a click sends a ring of scrambled characters outwards. Modelled on React
 * Bits' Gradient ASCII; the shader and the code are our own.
 *
 * The characters are drawn once into a small texture, at the exact pixel size
 * of a cell, so they stay as sharp as real text. One fullscreen pass does the
 * rest. Props change live without recreating the WebGL context. The loop idles
 * off screen, `prefers-reduced-motion` holds a still frame, and a lost context
 * is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#08090D]">
 *     <GradientAscii className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface GradientAsciiProps {
  /**
   * Where the light is. "horizon" glows above a dark curve, "band" is a strip
   * across the middle, "rise" glows up from the bottom edge and "ring"
   * surrounds a dark disc. Default "horizon".
   */
  shape?: "horizon" | "band" | "rise" | "ring";
  /** Behind everything, and the colour of the unlit parts. Hex. A light one switches the characters to dark ink. */
  background?: string;
  /** The light from its faint edge (1) to its brightest part (3). Hex. */
  color1?: string;
  color2?: string;
  color3?: string;
  /** Characters from faintest to brightest, up to 48. Start with a space to leave the faintest spots empty. */
  characters?: string;
  /** Height of a character cell in px (6-64). Default 18. */
  cellSize?: number;
  /** Share of the cells that hold a character (0-1). Default 0.85. */
  density?: number;
  /** How strongly the characters stand out (0-1). Default 0.85. */
  glyphs?: number;
  /** Soft halo around each character (0-1). Default 0.3. */
  glow?: number;
  /** Strength of the gradient behind the characters (0 = characters only). Default 0.85. */
  gradient?: number;
  /** How much characters change on their own (0-1). Default 0.25. */
  flicker?: number;
  /** How gradually the light fades out (0-1). Default 0.5. */
  softness?: number;
  /** Size of the light (0.4-2.5). Default 1. */
  scale?: number;
  /** How much the light wavers as it moves (0-2). Default 0.5. */
  drift?: number;
  /** Speed of the drift and the flicker. 0 holds them still. Default 1. */
  speed?: number;
  /** Radius around the pointer where characters scramble, as a share of the section's height. 0 turns it off. Default 0.1. */
  scramble?: number;
  /** What a click does: a ring of scrambled characters, a patch of them, or nothing. Default "wave". */
  clickEffect?: "wave" | "burst" | "none";
  /** Fade the light in, brightest part first, while the characters settle. Default true. */
  intro?: boolean;
  /** Film grain (0-2). Default 0.4. */
  grain?: number;
  /** Font of the characters. Monospaced ones look best. CSS variables work. */
  fontFamily?: string;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  /** Cap on devicePixelRatio. Lower is cheaper but blurs the characters. Default 2. */
  maxPixelRatio?: number;
  className?: string;
  style?: CSSProperties;
}

export const GRADIENT_ASCII_DEFAULTS = {
  shape: "horizon",
  background: "#08090D",
  color1: "#2340D9",
  color2: "#45AEF2",
  color3: "#F1F5FF",
  characters: " -+xoXOS8#@",
  cellSize: 18,
  density: 0.85,
  glyphs: 0.85,
  glow: 0.3,
  gradient: 0.85,
  flicker: 0.25,
  softness: 0.5,
  scale: 1,
  drift: 0.5,
  speed: 1,
  scramble: 0.1,
  clickEffect: "wave",
  intro: true,
  grain: 0.4,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  paused: false,
  maxPixelRatio: 2,
} as const;

type ResolvedProps = Required<Omit<GradientAsciiProps, "className" | "style">>;

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["background", "color1", "color2", "color3"] as const;
const SHAPES = ["horizon", "band", "rise", "ring"];
const CLICK_EFFECTS = ["none", "wave", "burst"];

/** Pointer marks and clicks the shader can hold at once. */
const MAX_MARKS = 20;
const MAX_CLICKS = 4;
const MAX_CHARACTERS = 48;

const MARK_SECONDS = 0.7;
const CLICK_SECONDS = 1.4;
const INTRO_SECONDS = 2.2;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const warnedColors = new Set<string>();

function parseHexColor(input: string, fallback: string): [number, number, number] {
  let hex = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  } else if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) {
    hex = hex.slice(0, 6);
  } else {
    if (!warnedColors.has(input)) {
      warnedColors.add(input);
      console.warn(`GradientAscii: invalid color "${input}" — falling back to "${fallback}".`);
    }
    hex = fallback.replace(/^#/, "");
  }
  const v = parseInt(hex, 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */

const VERT = `#version 300 es
layout(location = 0) in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;

uniform vec2  uResolution;
uniform float uTime;       // already × speed
uniform float uClock;      // real seconds, for the scrambling
uniform int   uShape;
uniform vec3  uColors[4];  // background, then faint to bright
uniform float uDark;       // 1 on a dark background, 0 on a light one
uniform sampler2D uAtlas;  // top row: characters, bottom row: their halos
uniform vec2  uCell;       // one character cell, in whole device pixels
uniform float uCount;
uniform float uDensity;
uniform float uGlyphs;
uniform float uGlow;
uniform float uGradient;
uniform float uFlicker;
uniform float uSoftness;
uniform float uScale;
uniform float uDrift;
uniform float uScramble;
uniform float uIntro;      // 0 to 1
uniform float uGrain;
uniform int   uClickEffect;
uniform vec3  uMarks[${MAX_MARKS}];   // xy: place, z: strength. In section heights from the middle
uniform vec3  uClicks[${MAX_CLICKS}]; // xy: place, z: seconds since the click, below 0 when unused

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// How much light falls on a spot, 0 to 1. p is in section heights from the middle.
float lightAt(vec2 p) {
  float t = uTime * 0.35;
  float wide = 0.5 * max(uResolution.x / uResolution.y, 1.0);
  p /= uScale;

  // Crossing sine currents make the edge of the light waver.
  float amount = uDrift * (uShape == 3 ? 0.02 : 0.07);
  p += amount * vec2(sin(3.1 * p.y + 1.3 * t) + 0.6 * sin(5.3 * p.y - 0.9 * t + 2.0 * p.x),
                     sin(2.7 * p.x - t) + 0.6 * sin(4.6 * p.x + 1.2 * t + 1.7));

  float light;
  if (uShape == 0) {
    // Above the edge of a very large circle, brightest at the top middle.
    float drop = 0.34;
    float radius = (wide * wide + drop * drop) / (2.0 * drop);
    float above = length(p - vec2(0.0, -0.13 - radius)) - radius;
    float sky = smoothstep(-0.04, mix(0.38, 0.72, uSoftness), above);
    float x = p.x / wide - 0.12 * sin(0.7 * t);
    light = sky * (0.66 + 0.40 * exp(-2.6 * x * x) * smoothstep(0.15, 0.62, above));
  } else if (uShape == 1) {
    // A strip that is thin and bright in the middle and opens to the sides.
    float x = p.x / wide;
    float thick = mix(0.10, 0.20, uSoftness) * (1.0 + 1.5 * x * x) * (1.0 + 0.08 * sin(1.6 * t));
    light = exp(-pow(abs(p.y) / thick, 1.8)) * mix(1.0, 0.5, smoothstep(0.0, 1.0, abs(x)));
  } else if (uShape == 2) {
    // A wide dome on the bottom edge.
    vec2 q = (p - vec2(0.08 * wide * sin(0.9 * t), -0.55)) / vec2(1.25 * wide, 0.82);
    light = pow(max(1.0 - length(q), 0.0), mix(0.7, 1.3, uSoftness)) * 1.15;
  } else {
    // Rays of different lengths around a dark disc.
    float fit = min(1.0, uResolution.x / uResolution.y);
    float angle = atan(p.y, p.x);
    float rays = 1.0 + 0.28 * sin(3.0 * angle + 0.8 * t) + 0.20 * sin(5.0 * angle - 1.1 * t + 1.0);
    float beyond = length(p) - 0.22 * fit;
    light = smoothstep(-0.012, 0.012, beyond) * exp(-max(beyond, 0.0) / (mix(0.08, 0.17, uSoftness) * rays * fit));
  }
  light = clamp(light, 0.0, 1.0);

  // The intro lets the brightest parts through first.
  return light * smoothstep(0.0, 1.0, (uIntro * 1.6 - (1.0 - light)) / 0.6);
}

// Background to faint to bright, mixed in linear light so no step looks muddy.
vec3 tint(float light) {
  vec3 c = mix(uColors[0], uColors[1], smoothstep(0.0, 0.40, light));
  c = mix(c, uColors[2], smoothstep(0.28, 0.70, light));
  return mix(c, uColors[3], smoothstep(0.66, 1.0, light));
}

// How scrambled a cell is, 0 to 1.
float scrambleAt(vec2 p) {
  float s = 0.0;
  if (uScramble > 0.0) {
    for (int i = 0; i < ${MAX_MARKS}; i++) {
      vec2 d = p - uMarks[i].xy;
      s = max(s, uMarks[i].z * exp(-dot(d, d) / (uScramble * uScramble)));
    }
  }
  for (int i = 0; i < ${MAX_CLICKS}; i++) {
    float age = uClicks[i].z;
    if (age < 0.0) continue;
    float d = length(p - uClicks[i].xy);
    float fade = 1.0 - smoothstep(0.5, 1.0, age / ${CLICK_SECONDS.toFixed(2)});
    if (uClickEffect == 1) {
      float ring = (d - 0.8 * age) / 0.07;
      s = max(s, fade * exp(-ring * ring));
    } else if (uClickEffect == 2) {
      s = max(s, fade * (1.0 - smoothstep(0.6, 1.0, d / (0.05 + 0.25 * (1.0 - exp(-6.0 * age))))));
    }
  }
  return s;
}

void main() {
  // The grid is centred, so resizing adds cells evenly on both sides.
  vec2 fromMiddle = gl_FragCoord.xy - floor(0.5 * uResolution);
  vec2 cell = floor(fromMiddle / uCell);
  vec2 inCell = fromMiddle - cell * uCell;
  vec2 cellPlace = (cell + 0.5) * uCell / uResolution.y;

  vec3 color = mix(uColors[0], tint(lightAt(fromMiddle / uResolution.y)), uGradient);

  // One light level per cell picks its character.
  float light = lightAt(cellPlace);
  vec2 id = cell + 700.0;
  float own = hash12(id * 1.71 + 3.1);
  float beat = mod(floor(uTime * (2.0 + 5.0 * own) + own * 40.0), 512.0);
  float wander = (hash12(id + beat * 7.3) - 0.5) * uFlicker * 0.6;
  float index = floor(clamp(light + wander * smoothstep(0.0, 0.2, light), 0.0, 1.0) * (uCount - 1.0) + 0.5);

  float scrambled = max(scrambleAt(cellPlace), uIntro < 1.0 ? 1.0 - smoothstep(0.5, 1.0, uIntro) : 0.0);
  float shuffle = mod(floor(uClock * 18.0), 512.0);
  float hit = step(hash12(id * 2.9 + shuffle * 3.7), scrambled * 1.2 - 0.05);
  index = mix(index, min(floor(hash12(id * 1.3 + shuffle * 5.1) * uCount), uCount - 1.0), hit);

  float here = step(hash12(id * 0.83 + 11.0), uDensity * mix(0.75, 1.0, light) + 0.5 * hit * step(0.001, uDensity));
  here *= smoothstep(0.03, 0.16, light) * mix(0.55, 1.0, own);

  // Read the texture pixel for pixel, so characters stay sharp.
  ivec2 texel = ivec2(int(index) * int(uCell.x) + int(inCell.x), int(uCell.y) - 1 - int(inCell.y));
  float shape = texelFetch(uAtlas, texel, 0).a * uGlyphs * here;
  float halo = texelFetch(uAtlas, texel + ivec2(0, int(uCell.y)), 0).a * uGlow * here;

  vec3 lit = tint(min(light + 0.12 + 0.15 * hit, 1.0));
  vec3 ink = mix(lit * 0.32, min(lit * 1.55 + 0.05, 1.0), uDark);
  color = mix(color, ink, halo * 0.6);
  color = mix(color, ink, shape);

  color = sqrt(max(color, 0.0));
  // At least enough noise to hide banding in the gradient.
  float n = hash12(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 5.7) - 0.5;
  color += n * (0.12 * uGrain * mix(0.25, 1.0, light) + 0.006);
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

/* ------------------------------------------------------------------ */
/* WebGL2 plumbing                                                     */
/* ------------------------------------------------------------------ */

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error("Shader compile error: " + info);
  }
  return sh;
}

function link(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string) {
  const prog = gl.createProgram()!;
  const vs = compile(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragSrc);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error("Program link error: " + gl.getProgramInfoLog(prog));
  }
  return prog;
}

const UNIFORMS = [
  "uResolution",
  "uTime",
  "uClock",
  "uShape",
  "uColors",
  "uDark",
  "uAtlas",
  "uCell",
  "uCount",
  "uDensity",
  "uGlyphs",
  "uGlow",
  "uGradient",
  "uFlicker",
  "uSoftness",
  "uScale",
  "uDrift",
  "uScramble",
  "uIntro",
  "uGrain",
  "uClickEffect",
  "uMarks",
  "uClicks",
] as const;

class AsciiEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private quad: WebGLBuffer;
  private prog: WebGLProgram;
  private loc = new Map<string, WebGLUniformLocation | null>();
  private w = 0;
  private h = 0;
  private cssW = 0;
  private cssH = 0;
  private maxPixelRatio: number;
  private colors = new Float32Array(12);
  private dark = 1;
  private atlas: WebGLTexture;
  private atlasKey = "";
  private cell: [number, number] = [1, 1];
  private count = 1;
  /** Written by the pointer tracking, read on every frame. */
  marks = new Float32Array(MAX_MARKS * 3);
  clicks = new Float32Array(MAX_CLICKS * 3).fill(-1);
  props: ResolvedProps;

  constructor(canvas: HTMLCanvasElement, props: ResolvedProps) {
    this.canvas = canvas;
    this.props = props;
    this.maxPixelRatio = props.maxPixelRatio;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
    });
    if (!gl) throw new Error("WebGL2 not supported");
    this.gl = gl;

    // One fullscreen triangle.
    this.quad = gl.createBuffer()!;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.prog = link(gl, VERT, FRAG);
    for (const name of UNIFORMS) this.loc.set(name, gl.getUniformLocation(this.prog, name));
    this.atlas = gl.createTexture()!;
    this.setProps(props);
  }

  setProps(p: ResolvedProps) {
    this.props = p;
    COLOR_KEYS.forEach((k, i) => {
      const rgb = parseHexColor(p[k], GRADIENT_ASCII_DEFAULTS[k]);
      if (i === 0) this.dark = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] < 0.55 ? 1 : 0;
      // Squared is close enough to linear light; the shader takes the root.
      this.colors.set(rgb.map((v) => v * v), i * 3);
    });
    if (p.maxPixelRatio !== this.maxPixelRatio) {
      this.maxPixelRatio = p.maxPixelRatio;
      this.refreshSize();
    }
  }

  resize(cssW: number, cssH: number) {
    this.cssW = cssW;
    this.cssH = cssH;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
  }

  refreshSize() {
    if (this.cssW > 0 && this.cssH > 0) this.resize(this.cssW, this.cssH);
  }

  /** Draws the characters into the texture again, e.g. once a web font has loaded. */
  redrawCharacters() {
    this.atlasKey = "";
  }

  private updateAtlas() {
    const p = this.props;
    const dpr = this.h / Math.max(1, this.cssH);
    const ch = Math.max(4, Math.round(clamp(p.cellSize, 6, 64) * dpr));
    const cw = Math.max(3, Math.round(ch * 0.6));
    // The canvas element carries the font, so CSS variables are resolved here.
    const font = getComputedStyle(this.canvas).fontFamily;
    const key = [p.characters, cw, ch, font].join("|");
    if (key === this.atlasKey) return;
    this.atlasKey = key;

    const list = [...new Set(p.characters.replace(/[\n\r\t]/g, ""))].slice(0, MAX_CHARACTERS);
    if (!list.length) list.push(" ");
    this.cell = [cw, ch];
    this.count = list.length;

    const sheet = document.createElement("canvas");
    sheet.width = cw * list.length;
    sheet.height = ch * 2;
    const ctx = sheet.getContext("2d")!;
    ctx.font = `${Math.round(ch * 0.8)}px ${font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.shadowColor = "#fff";
    list.forEach((char, i) => {
      for (const row of [0, 1]) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(i * cw, row * ch, cw, ch);
        ctx.clip();
        // For the halo, draw the character out of sight and keep its shadow.
        const away = row ? sheet.width + cw : 0;
        ctx.shadowBlur = row ? ch * 0.35 : 0;
        ctx.shadowOffsetX = away;
        ctx.fillText(char, (i + 0.5) * cw - away, (row + 0.53) * ch, cw * 1.05);
        ctx.restore();
      }
    });

    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  renderFrame(time: number, clock: number, intro: number) {
    const gl = this.gl;
    if (this.w === 0 || this.h === 0) return;
    this.updateAtlas();
    const p = this.props;
    const l = (n: (typeof UNIFORMS)[number]) => this.loc.get(n) ?? null;

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.uniform1i(l("uAtlas"), 0);
    gl.uniform2f(l("uResolution"), this.w, this.h);
    gl.uniform2f(l("uCell"), this.cell[0], this.cell[1]);
    gl.uniform1f(l("uCount"), this.count);
    gl.uniform1f(l("uTime"), time);
    gl.uniform1f(l("uClock"), clock);
    gl.uniform1f(l("uIntro"), intro);
    gl.uniform1i(l("uShape"), Math.max(0, SHAPES.indexOf(p.shape)));
    gl.uniform1i(l("uClickEffect"), Math.max(0, CLICK_EFFECTS.indexOf(p.clickEffect)));
    gl.uniform1f(l("uDark"), this.dark);
    gl.uniform1f(l("uDensity"), clamp(p.density, 0, 1));
    gl.uniform1f(l("uGlyphs"), clamp(p.glyphs, 0, 1));
    gl.uniform1f(l("uGlow"), clamp(p.glow, 0, 1));
    gl.uniform1f(l("uGradient"), clamp(p.gradient, 0, 1));
    gl.uniform1f(l("uFlicker"), clamp(p.flicker, 0, 1));
    gl.uniform1f(l("uSoftness"), clamp(p.softness, 0, 1));
    gl.uniform1f(l("uScale"), clamp(p.scale, 0.4, 2.5));
    gl.uniform1f(l("uDrift"), clamp(p.drift, 0, 2));
    gl.uniform1f(l("uScramble"), clamp(p.scramble, 0, 1));
    gl.uniform1f(l("uGrain"), p.grain);
    gl.uniform3fv(l("uColors"), this.colors);
    gl.uniform3fv(l("uMarks"), this.marks);
    gl.uniform3fv(l("uClicks"), this.clicks);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    const gl = this.gl;
    gl.deleteProgram(this.prog);
    gl.deleteTexture(this.atlas);
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.quad);
  }
}

/* ------------------------------------------------------------------ */
/* Pointer                                                             */
/* ------------------------------------------------------------------ */

/** Remembers where the pointer has just been and where it clicked. */
class Disturbance {
  private marks: { x: number; y: number; age: number }[] = [];
  private clicks: { x: number; y: number; age: number }[] = [];

  /** Section heights from the middle, y up, as in the shader. Null when outside. */
  private place(canvas: HTMLCanvasElement, e: MouseEvent) {
    const r = canvas.getBoundingClientRect();
    if (!r.height || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return null;
    return { x: (e.clientX - r.left - r.width / 2) / r.height, y: (r.top + r.height / 2 - e.clientY) / r.height };
  }

  move(canvas: HTMLCanvasElement, e: PointerEvent) {
    const at = e.pointerType === "touch" ? null : this.place(canvas, e);
    if (!at) return;
    // Small movements refresh the latest mark; further along leaves a new one.
    const latest = this.marks[this.marks.length - 1];
    if (latest && Math.hypot(latest.x - at.x, latest.y - at.y) < 0.03) {
      latest.age = 0;
      return;
    }
    this.marks = [...this.marks.slice(1 - MAX_MARKS), { ...at, age: 0 }];
  }

  click(canvas: HTMLCanvasElement, e: MouseEvent) {
    const at = this.place(canvas, e);
    if (at) this.clicks = [...this.clicks.slice(1 - MAX_CLICKS), { ...at, age: 0 }];
  }

  /** Moves everything on by `dt` seconds and writes it for the shader. */
  step(dt: number, marks: Float32Array, clicks: Float32Array) {
    marks.fill(0);
    this.marks.forEach((m) => (m.age += dt));
    this.marks = this.marks.filter((m) => m.age < MARK_SECONDS);
    this.marks.forEach((m, i) => marks.set([m.x, m.y, 1 - m.age / MARK_SECONDS], i * 3));
    clicks.fill(-1);
    this.clicks.forEach((c) => (c.age += dt));
    this.clicks = this.clicks.filter((c) => c.age < CLICK_SECONDS);
    this.clicks.forEach((c, i) => clicks.set([c.x, c.y, c.age], i * 3));
  }
}

/* ------------------------------------------------------------------ */
/* Context lifecycle                                                   */
/*                                                                     */
/* Browsers cap live WebGL contexts, so a real unmount releases its    */
/* context, deferred one macrotask so a StrictMode remount on the same */
/* canvas can cancel it.                                               */
/* ------------------------------------------------------------------ */

const pendingContextRelease = new Map<HTMLCanvasElement, ReturnType<typeof setTimeout>>();

function scheduleContextRelease(canvas: HTMLCanvasElement) {
  pendingContextRelease.set(
    canvas,
    setTimeout(() => {
      pendingContextRelease.delete(canvas);
      canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    }, 0),
  );
}

function cancelContextRelease(canvas: HTMLCanvasElement) {
  const timer = pendingContextRelease.get(canvas);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingContextRelease.delete(canvas);
  }
}

/* ------------------------------------------------------------------ */
/* React component                                                     */
/* ------------------------------------------------------------------ */

export function GradientAscii({ className, style, ...rest }: GradientAsciiProps) {
  const resolved = { ...GRADIENT_ASCII_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<AsciiEngine | null>(null);
  // Latest resolved props, read by the render loop; prop changes never
  // tear down the WebGL context or the loop.
  const propsRef = useRef<ResolvedProps>(resolved);
  const dirtyRef = useRef(true);
  const reducedMotionRef = useRef(false);
  const kickRef = useRef<(() => void) | null>(null);

  // Every render: hand the latest props to the engine and repaint once.
  // Declared before the mount effect so propsRef is current on mount.
  useEffect(() => {
    propsRef.current = resolved;
    const engine = engineRef.current;
    if (engine) {
      engine.setProps(resolved);
      dirtyRef.current = true;
      kickRef.current?.();
    }
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    cancelContextRelease(canvas);

    let rafId = 0;
    let running = false;
    let last: number | null = null;
    // Start a few seconds in so the first frame is already a settled image.
    let time = 8;
    let clock = 0;
    let intro = propsRef.current.intro ? 0 : 1;
    let hadIntro = propsRef.current.intro;
    let onScreen = true;
    let lost = false;
    let engine: AsciiEngine;
    const disturbance = new Disturbance();

    const paint = () => {
      // Held still, there is no intro to wait for.
      const held = propsRef.current.paused || reducedMotionRef.current;
      engine.renderFrame(time, clock, held ? 1 : 1 - (1 - intro) ** 2);
    };

    const frame = (now: number) => {
      const p = propsRef.current;
      const idle = p.paused || reducedMotionRef.current || !onScreen;
      if (last === null) last = now;
      const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
      last = now;

      if (!idle) {
        time += dt * p.speed;
        clock += dt;
        intro = Math.min(1, intro + dt / INTRO_SECONDS);
        disturbance.step(dt, engine.marks, engine.clicks);
      }
      // Switching the intro on plays it again.
      if (p.intro !== hadIntro) {
        hadIntro = p.intro;
        intro = p.intro ? 0 : 1;
      }

      if (!idle || dirtyRef.current) {
        paint();
        dirtyRef.current = false;
      }

      if (idle) {
        running = false;
        last = null;
        return;
      }
      rafId = requestAnimationFrame(frame);
    };

    const kick = () => {
      if (!running && !lost) {
        running = true;
        last = null;
        rafId = requestAnimationFrame(frame);
      }
    };

    const createEngine = () => {
      const next = new AsciiEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("GradientAscii: WebGL2 unavailable, rendering nothing.", e);
      return;
    }
    kickRef.current = kick;

    const paintNow = () => {
      if (lost) return;
      paint();
      dirtyRef.current = false;
    };

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = motionQuery.matches;
    const onMotionChange = () => {
      reducedMotionRef.current = motionQuery.matches;
      dirtyRef.current = true;
      kick();
    };
    motionQuery.addEventListener("change", onMotionChange);

    // On the window, since the canvas sits behind the section's content.
    const still = () => propsRef.current.paused || reducedMotionRef.current || !onScreen;
    const onPointerMove = (e: PointerEvent) => {
      if (!still() && propsRef.current.scramble > 0) disturbance.move(canvas, e);
    };
    const onClick = (e: MouseEvent) => {
      // A click from the keyboard has no place on the grid.
      if (!still() && e.detail > 0 && propsRef.current.clickEffect !== "none") disturbance.click(canvas, e);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("click", onClick);

    // A web font may arrive after the characters were first drawn.
    let mounted = true;
    void document.fonts?.ready.then(() => {
      if (!mounted) return;
      engine.redrawCharacters();
      dirtyRef.current = true;
      kick();
    });

    const visibility = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry.isIntersecting;
        if (onScreen) kick();
      },
      { rootMargin: "100px" },
    );
    visibility.observe(canvas);

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      engine.resize(rect.width, rect.height);
      paintNow();
      kick();
    });
    observer.observe(canvas);
    engine.resize(canvas.clientWidth, canvas.clientHeight);
    paintNow();
    kick();

    let dprQuery: MediaQueryList | null = null;
    const onDprChange = () => {
      engine.refreshSize();
      paintNow();
      kick();
      armDprListener();
    };
    const armDprListener = () => {
      dprQuery?.removeEventListener("change", onDprChange);
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprQuery.addEventListener("change", onDprChange);
    };
    armDprListener();

    const onContextLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      cancelAnimationFrame(rafId);
      running = false;
    };
    const onContextRestored = () => {
      try {
        engine = createEngine();
      } catch (e) {
        console.warn("GradientAscii: could not restore the WebGL context.", e);
        return;
      }
      lost = false;
      engine.resize(canvas.clientWidth, canvas.clientHeight);
      paintNow();
      kick();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    return () => {
      mounted = false;
      cancelAnimationFrame(rafId);
      kickRef.current = null;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("click", onClick);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      motionQuery.removeEventListener("change", onMotionChange);
      visibility.disconnect();
      observer.disconnect();
      dprQuery?.removeEventListener("change", onDprChange);
      engine.dispose();
      engineRef.current = null;
      scheduleContextRelease(canvas);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={className}
      style={{ display: "block", width: "100%", height: "100%", fontFamily: resolved.fontFamily, ...style }}
    />
  );
}
