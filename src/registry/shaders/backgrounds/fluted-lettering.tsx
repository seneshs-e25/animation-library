"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * FlutedLettering: a word and a drifting landscape of colour behind fluted
 * glass, as an animated WebGL2 background.
 *
 * Inspired by the look of Ribbed Glass Orange Navy, a Pro shader on
 * shaders.com (https://shaders.com/pro/ribbed-glass-orange-navy). The shader
 * and the code are our own.
 *
 * How it works: each flute is a small lens. For every pixel we work out where
 * it sits across its flute, bend the lookup sideways by the slope of the glass
 * there, and read the scene (a horizon between two colours, a glow along it,
 * the word on top) from that shifted place. Neighbouring flutes start over at
 * the seam, which is what slices the word into steps. The flutes themselves
 * sway a little, and the pointer carries a light behind the glass.
 *
 * The word is drawn once to a 2D canvas and uploaded as a texture. Props
 * change live without recreating the WebGL context. The loop idles off screen,
 * `prefers-reduced-motion` holds a still frame, and a lost context is rebuilt
 * when the browser restores it.
 *
 * The canvas is hidden from screen readers, so put the word in real text too:
 *
 *   <section className="relative isolate overflow-hidden bg-[#DB0F62]">
 *     <FlutedLettering text="Ember" className="absolute inset-0 -z-10" />
 *     <h1 className="sr-only">Ember</h1>
 *     ...content...
 *   </section>
 */
export interface FlutedLetteringProps {
  /** The word behind the glass. "\n" starts a new line; empty shows only the glass. */
  text?: string;
  /** Colour of the word. Hex. */
  textColor?: string;
  /** Colour above the horizon. Hex. */
  lightColor?: string;
  /** Colour below the horizon. Hex. */
  deepColor?: string;
  /** Glow along the horizon, and the light at the pointer. Hex. */
  glowColor?: string;
  /** Widest the word gets, as a share of the section's width (0.2-1). Default 0.86. */
  textWidth?: number;
  /** Middle of the word, from the top of the section (0-1). Default 0.36. */
  textY?: number;
  /** Font of the word. Empty uses the font of the page around it. */
  fontFamily?: string;
  /** Font weight of the word. Default 600. */
  fontWeight?: number;
  /** Width of one flute in px, in a section 800px wide or more. Narrower sections scale it down, to 45% at most. Default 30. */
  fluteWidth?: number;
  /** How far the glass bends what's behind it (0-2). Default 0.45. */
  refraction?: number;
  /** How much the flutes sway from side to side (0-2). 0 is straight glass. Default 0.6. */
  sway?: number;
  /** Direction of the flutes, in degrees. 0 is upright, positive leans the tops to the left. Default 18. */
  angle?: number;
  /** Softness of what's behind the glass (0-2). Default 0.35. */
  frost?: number;
  /** Colour fringes on the word's edges (0-2). Default 0.4. */
  fringe?: number;
  /** Shine and shadow on each flute (0-2). Default 1. */
  shine?: number;
  /** Height of the horizon, from the top of the section (0-1). Default 0.6. */
  horizon?: number;
  /** Strength of the glow along the horizon (0-2). Default 0.8. */
  glow?: number;
  /** Strength of the light at the pointer (0-2). 0 turns it off. Default 0.8. */
  light?: number;
  /** Reach of the pointer light in px. Default 220. */
  lightRadius?: number;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** Film grain (0-2). Default 0.4. */
  grain?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  /** Cap on devicePixelRatio. The word has crisp edges, so 2 looks best. Default 2. */
  maxPixelRatio?: number;
  className?: string;
  style?: CSSProperties;
}

export const FLUTED_LETTERING_DEFAULTS = {
  text: "Ember",
  textColor: "#7D0A42",
  lightColor: "#FFB09C",
  deepColor: "#DB0F62",
  glowColor: "#FF6D0A",
  textWidth: 0.86,
  textY: 0.36,
  fontFamily: "",
  fontWeight: 600,
  fluteWidth: 30,
  refraction: 0.45,
  sway: 0.6,
  angle: 18,
  frost: 0.35,
  fringe: 0.4,
  shine: 1,
  horizon: 0.6,
  glow: 0.8,
  light: 0.8,
  lightRadius: 220,
  speed: 1,
  grain: 0.4,
  paused: false,
  maxPixelRatio: 2,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof FLUTED_LETTERING_DEFAULTS]: (typeof FLUTED_LETTERING_DEFAULTS)[K] extends string
    ? string
    : (typeof FLUTED_LETTERING_DEFAULTS)[K] extends boolean
      ? boolean
      : number;
};

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["lightColor", "deepColor", "glowColor", "textColor"] as const;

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
      console.warn(`FlutedLettering: invalid color "${input}" — falling back to "${fallback}".`);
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

// Lengths are in section heights from the middle, y up.
const FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform sampler2D uWord;
uniform vec2  uResolution;
uniform float uTime;
uniform vec3  uColors[4];  // light, deep, glow, word
uniform float uFlute;      // width of a flute
uniform float uRefraction;
uniform float uSway;
uniform float uAngle;
uniform float uFrost;
uniform float uFringe;
uniform float uShine;
uniform float uHorizon;
uniform float uGlow;
uniform vec4  uLight;      // xy: place, z: reach, w: strength now
uniform float uGrain;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float word(vec2 p) {
  vec2 uv = vec2(p.x * uResolution.y / uResolution.x, p.y) + 0.5;
  return texture(uWord, uv).r;
}

// What lies behind the glass, without the word.
vec3 scene(vec2 p, float t) {
  // A slow swell, steeper to the right, so the flutes cut it into teeth.
  float edge = uHorizon + 0.10 * sin(p.x * 1.7 + 0.6 * t) + 0.05 * sin(p.x * 3.9 - 0.9 * t + 1.3);
  float d = p.y - edge;
  float soft = 0.13 + 0.05 * sin(p.x * 2.3 - 0.5 * t);
  vec3 col = mix(uColors[1], uColors[0], smoothstep(-soft, soft, d));

  // Shadows of the swell fall across the light part, like leaves on a wall.
  float fold = sin(p.x * 3.1 - p.y * 2.6 + 0.5 * t + 1.2 * sin(p.y * 2.2 + 0.4 * t));
  col = mix(col, uColors[1], 0.30 * smoothstep(0.55, 1.0, fold) * smoothstep(0.0, 0.5, d));

  // The glow sits just under the horizon and comes and goes along it.
  float patchy = 0.55 + 0.45 * sin(p.x * 2.1 + 0.8 * t + 2.0);
  float g = exp(-pow((d + 0.02) / 0.085, 2.0)) * patchy * uGlow;

  // The pointer light, dimmer in the deep part so it can't wash out light text there.
  vec2 o = p - uLight.xy;
  g += uLight.w * mix(0.3, 1.0, smoothstep(-0.2, 0.1, d)) * exp(-2.2 * dot(o, o) / max(uLight.z * uLight.z, 1e-4));
  return mix(col, uColors[2], clamp(g * 0.85, 0.0, 0.95));
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
  float t = uTime * 0.35;

  float ca = cos(uAngle), sa = sin(uAngle);
  vec2 across = vec2(ca, sa), along = vec2(-sa, ca);
  float a = dot(p, across), l = dot(p, along);

  // Which flute, and where across it: u runs from -1 to 1 between seams.
  float bend = uSway * uFlute * (0.9 * sin(l * 3.0 + a * 1.1 + 0.5 * t) + 0.3 * sin(l * 6.5 - 0.7 * t));
  float u = fract((a + bend) / uFlute) * 2.0 - 1.0;

  // The slope of a rounded flute: flat in the middle, steep at the seams.
  float slope = u / sqrt(1.35 - u * u);
  // Each flute takes in a wider view than its own width, so edges repeat at the seams.
  float shift = slope * uFlute * uRefraction;
  vec2 q = p + across * shift;

  vec3 col = scene(q, t);

  // The word, blurred along the bend. Red and blue bend a little less and more.
  float spread = uFrost * uFlute * 0.22 + 0.35 / uResolution.y;
  float split = uFringe * uFlute * 0.09 * (0.35 + abs(slope));
  float jitter = hash12(gl_FragCoord.xy) - 0.5;
  vec3 ink = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float k = (float(i) + 0.5 + jitter * 0.8) / 6.0 * 2.0 - 1.0;
    vec2 s = q + across * k * spread;
    ink += vec3(word(s - across * split), word(s), word(s + across * split));
  }
  col = mix(col, uColors[3], ink / 6.0);

  // Shading of the glass itself: a dark seam, and a thin shine beside it.
  float px = 2.0 / (uFlute * uResolution.y);
  float seam = smoothstep(1.0 - max(0.22, 2.0 * px), 1.0, abs(u));
  float shine = exp(-pow((u + 0.62) / 0.16, 2.0));
  col *= 1.0 - uShine * (0.20 * seam + 0.07 * (0.5 + 0.5 * u));
  col += uShine * shine * (0.05 + 0.13 * col);

  col += (hash12(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 5.7) - 0.5) * (0.11 * uGrain + 0.008);
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

/** Draws the word in white on black at the size of the section, as large as the space allows. */
function drawWord(target: HTMLCanvasElement, w: number, h: number, p: ResolvedProps, pageFont: string) {
  target.width = w;
  target.height = h;
  const ctx = target.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  const lines = p.text.split("\n").map((line) => line.trim());
  if (!lines.some(Boolean)) return;

  const setFont = (size: number) => {
    ctx.font = `${p.fontWeight} ${size}px ${p.fontFamily || pageFont || "sans-serif"}`;
    if ("letterSpacing" in ctx) ctx.letterSpacing = `${-0.045 * size}px`;
  };
  setFont(100);
  const widest = Math.max(1, ...lines.map((line) => ctx.measureText(line).width));
  const size = Math.min((100 * w * p.textWidth) / widest, (h * 0.62) / lines.length);
  setFont(size);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const leading = size * 0.92;
  lines.forEach((line, i) => {
    // 0.35 of the size puts the middle of the capitals on the line's centre.
    const y = h * p.textY + (i - (lines.length - 1) / 2) * leading + size * 0.35;
    ctx.fillText(line, w / 2 - size * 0.0225, y);
  });
}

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
  "uWord",
  "uResolution",
  "uTime",
  "uColors",
  "uFlute",
  "uRefraction",
  "uSway",
  "uAngle",
  "uFrost",
  "uFringe",
  "uShine",
  "uHorizon",
  "uGlow",
  "uLight",
  "uGrain",
] as const;

class GlassEngine {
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
  private colorKey = "";
  private colors = new Map<string, [number, number, number]>();
  private palette = new Float32Array(12);
  private wordCanvas = document.createElement("canvas");
  private wordTexture: WebGLTexture;
  private wordKey = "";
  /** Place of the light in section heights from the middle, and how present it is (0-1). */
  light = { x: 0, y: 0, presence: 0 };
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

    this.wordTexture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.wordTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.setProps(props);
  }

  setProps(p: ResolvedProps) {
    this.props = p;
    const key = COLOR_KEYS.map((k) => p[k]).join("|");
    if (key !== this.colorKey) {
      this.colorKey = key;
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], FLUTED_LETTERING_DEFAULTS[k]));
      COLOR_KEYS.forEach((k, i) => this.palette.set(this.colors.get(k)!, i * 3));
    }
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

  /** Redraw the word on the next frame, e.g. once its font has loaded. */
  invalidateWord() {
    this.wordKey = "";
  }

  private updateWord() {
    const p = this.props;
    const key = [p.text, p.textWidth, p.textY, p.fontFamily, p.fontWeight, this.w, this.h].join("|");
    if (key === this.wordKey) return;
    this.wordKey = key;
    drawWord(this.wordCanvas, this.w, this.h, p, getComputedStyle(this.canvas).fontFamily);
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, this.wordCanvas);
  }

  renderFrame(time: number) {
    const gl = this.gl;
    if (this.w === 0 || this.h === 0) return;
    const p = this.props;
    const l = (n: (typeof UNIFORMS)[number]) => this.loc.get(n) ?? null;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.wordTexture);
    this.updateWord();

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.prog);
    gl.uniform2f(l("uResolution"), this.w, this.h);
    gl.uniform1f(l("uTime"), time);
    gl.uniform3fv(l("uColors"), this.palette);
    gl.uniform1i(l("uWord"), 0);
    const cssH = Math.max(1, this.cssH);
    gl.uniform1f(l("uFlute"), Math.max(4, p.fluteWidth * Math.min(1, Math.max(0.45, this.cssW / 800))) / cssH);
    gl.uniform1f(l("uRefraction"), p.refraction);
    gl.uniform1f(l("uSway"), p.sway);
    gl.uniform1f(l("uAngle"), (p.angle * Math.PI) / 180);
    gl.uniform1f(l("uFrost"), p.frost);
    gl.uniform1f(l("uFringe"), p.fringe);
    gl.uniform1f(l("uShine"), p.shine);
    gl.uniform1f(l("uHorizon"), 0.5 - p.horizon);
    gl.uniform1f(l("uGlow"), p.glow);
    gl.uniform4f(l("uLight"), this.light.x, this.light.y, p.lightRadius / cssH, p.light * this.light.presence);
    gl.uniform1f(l("uGrain"), p.grain);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.wordTexture);
    gl.deleteProgram(this.prog);
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.quad);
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

export function FlutedLettering({ className, style, ...rest }: FlutedLetteringProps) {
  const resolved = { ...FLUTED_LETTERING_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GlassEngine | null>(null);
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
    let onScreen = true;
    let lost = false;
    let engine: GlassEngine;
    // Where the pointer is, in section heights from the middle, y up. Null when outside.
    let pointer: { x: number; y: number } | null = null;

    /** The light glides after the pointer, and fades in and out where it is. */
    const moveLight = (dt: number) => {
      const { light } = engine;
      if (pointer) {
        const follow = light.presence < 0.01 ? 1 : 1 - Math.exp(-dt / 0.12);
        light.x += (pointer.x - light.x) * follow;
        light.y += (pointer.y - light.y) * follow;
      }
      light.presence += ((pointer ? 1 : 0) - light.presence) * (1 - Math.exp(-dt / 0.35));
    };

    const frame = (now: number) => {
      const p = propsRef.current;
      const idle = p.paused || reducedMotionRef.current || !onScreen;
      if (last === null) last = now;
      const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
      last = now;

      if (!idle) {
        time += dt * p.speed;
        moveLight(dt);
      }

      if (!idle || dirtyRef.current) {
        engine.renderFrame(time);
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
      const next = new GlassEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("FlutedLettering: WebGL2 unavailable, rendering nothing.", e);
      return;
    }
    kickRef.current = kick;

    const paintNow = () => {
      if (lost) return;
      engine.renderFrame(time);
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
    const onPointerMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      pointer =
        inside && r.height > 0 && e.pointerType !== "touch"
          ? { x: (e.clientX - r.left - r.width / 2) / r.height, y: (r.top + r.height / 2 - e.clientY) / r.height }
          : null;
    };
    const onPointerGone = () => {
      pointer = null;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerGone);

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

    // A web font may arrive after the first frame.
    let unmounted = false;
    document.fonts?.ready.then(() => {
      if (unmounted || lost) return;
      engine.invalidateWord();
      paintNow();
    });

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
        console.warn("FlutedLettering: could not restore the WebGL context.", e);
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
      unmounted = true;
      cancelAnimationFrame(rafId);
      kickRef.current = null;
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerGone);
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
      style={{ display: "block", width: "100%", height: "100%", ...style }}
    />
  );
}
