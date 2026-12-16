"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * Grain gradient: a WebGL2 background you compose yourself. Up to six colours
 * are placed anywhere on a solid base; they melt into each other, a slow
 * liquid warp bends them into soft bands, and film grain sits on top.
 *
 * How it works, in one fullscreen pass:
 * - Each colour is a soft, optionally stretched spot around its point. Where
 *   spots overlap they blend; where none reach, the base shows through.
 * - Two layers of noise bend the space the spots live in, which turns round
 *   blobs into flowing bands. `seed` picks a different bend.
 * - Distances are measured against the area of the section, so a composition
 *   holds together in a wide hero, a tall card or a phone screen.
 * - Motion is a slow drift of the points plus a slow change of the warp.
 *
 * Props change live without recreating the WebGL context. The loop idles off
 * screen, `prefers-reduced-motion` holds a still frame, and a lost context is
 * rebuilt. The canvas also has a CSS version of the gradient as its
 * background, which shows before the shader starts and where WebGL2 is missing.
 *
 *   <section className="relative isolate overflow-hidden bg-black">
 *     <GrainGradient className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface GrainGradientProps {
  /** How many of the six colours are used (1-6). Default 4. */
  count?: number;
  /** The base behind the colours. Hex. */
  colorBase?: string;
  /** The colours, each placed at the matching entry of `points`. Hex. */
  color1?: string;
  color2?: string;
  color3?: string;
  color4?: string;
  color5?: string;
  color6?: string;
  /** Where each colour sits, as [x, y] from the top left, 0-1. */
  points?: readonly (readonly [number, number])[];
  /** How far each colour reaches. Default 0.3. */
  size?: number;
  /** How far the colours are drawn out along `angle` (1 = round). Default 1.6. */
  stretch?: number;
  /** Direction the colours are drawn out in, in degrees. Default -20. */
  angle?: number;
  /** How strongly the colours bend into bands (0 = plain soft spots). Default 0.5. */
  warp?: number;
  /** Size of the bends (higher = smaller, busier). Default 1. */
  warpScale?: number;
  /** Picks a different set of bends. Any number. Default 8. */
  seed?: number;
  /** Film grain (0-2). Default 1. */
  grain?: number;
  /** Size of one grain, in CSS px. Default 1. */
  grainSize?: number;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How far the colours wander from their points (0-1). Default 0.4. */
  drift?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  /** Cap on devicePixelRatio. Lower it to save GPU; the grain gets coarser. Default 1.5. */
  maxPixelRatio?: number;
  /** Called with the animation time after each painted frame, e.g. to export that exact moment. */
  onFrame?: (time: number) => void;
  className?: string;
  style?: CSSProperties;
}

export const GRAIN_GRADIENT_DEFAULTS = {
  count: 4,
  colorBase: "#050304",
  color1: "#3B3FE0",
  color2: "#E8475A",
  color3: "#F0705C",
  color4: "#FFC970",
  color5: "#F29BF5",
  color6: "#1F3DF5",
  points: [
    [0.02, 0.02],
    [0.08, 0.34],
    [0.5, 0.04],
    [0.98, 0.08],
    [0.5, 0.5],
    [0.8, 0.6],
  ] as readonly (readonly [number, number])[],
  size: 0.3,
  stretch: 1.6,
  angle: -20,
  warp: 0.5,
  warpScale: 1,
  seed: 8,
  grain: 1,
  grainSize: 1,
  speed: 1,
  drift: 0.4,
  paused: false,
  maxPixelRatio: 1.5,
};

type ResolvedProps = typeof GRAIN_GRADIENT_DEFAULTS & { onFrame?: (time: number) => void };

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const MAX_COLORS = 6;
const SPOT_KEYS = ["color1", "color2", "color3", "color4", "color5", "color6"] as const;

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
      console.warn(`GrainGradient: invalid color "${input}" — falling back to "${fallback}".`);
    }
    hex = fallback.replace(/^#/, "");
  }
  const v = parseInt(hex, 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/** The props with every gap filled from the defaults. */
function resolveProps(props: Partial<GrainGradientProps>): ResolvedProps {
  const resolved = { ...GRAIN_GRADIENT_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(props)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }
  resolved.count = Math.max(1, Math.min(MAX_COLORS, Math.round(resolved.count)));
  return resolved;
}

/** Point `i`, falling back to its default when the list is shorter than `count`. */
const pointAt = (p: ResolvedProps, i: number) => p.points[i] ?? GRAIN_GRADIENT_DEFAULTS.points[i];

/** A plain CSS version of the gradient: no warp, no grain, no motion. */
export function grainGradientCss(props: Partial<GrainGradientProps>): string {
  const p = resolveProps(props);
  const reach = Math.round(p.size * 170);
  const spots = SPOT_KEYS.slice(0, p.count).map((key, i) => {
    const [x, y] = pointAt(p, i);
    const at = `${Math.round(x * 100)}% ${Math.round(y * 100)}%`;
    return `radial-gradient(ellipse ${reach}% ${reach}% at ${at}, ${p[key]}, transparent)`;
  });
  return [...spots, p.colorBase].join(", ");
}

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */

/** The warp, shared by both shaders so the points bend exactly as the picture does. */
const BEND = `
uniform vec2  uResolution;
uniform float uTime;
uniform float uWarp;
uniform float uWarpScale;
uniform float uSeed;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Quintic fade, so the bends have no visible creases.
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}

vec2 bend(vec2 p) {
  return vec2(vnoise(p), vnoise(p + vec2(37.2, 17.9))) - 0.5;
}

// Bends the space in two layers: broad first, then a finer one that follows it.
vec2 warped(vec2 p) {
  float t = uTime * 0.07;
  vec2 q = p * uWarpScale + uSeed * vec2(3.17, 1.73);
  vec2 b1 = bend(q * 1.6 + vec2(t, -0.7 * t));
  vec2 b2 = bend(q * 2.9 + b1 * 1.8 + vec2(-0.8 * t, t) + 9.4);
  return p + uWarp * (b1 * 0.9 + b2 * 0.4);
}

// Scaled so the section always has an area of 1, whatever its shape.
vec2 frameSize() {
  float aspect = sqrt(uResolution.x / uResolution.y);
  return vec2(aspect, 1.0 / aspect);
}`;

// Each colour's centre goes through the warp too, so it lands on its point.
const VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 position;
uniform vec2  uPoints[${MAX_COLORS}];
uniform float uDrift;
flat out vec2 vCenters[${MAX_COLORS}];
${BEND}

void main() {
  vec2 frame = frameSize();
  for (int i = 0; i < ${MAX_COLORS}; i++) {
    float k = float(i);
    vec2 wander = vec2(sin(uTime * (0.21 + k * 0.013)), sin(uTime * (0.17 + k * 0.011))) * (mod(k, 2.0) * 2.0 - 1.0);
    vCenters[i] = warped(uPoints[i] * frame + wander * 0.22 * uDrift);
  }
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;
flat in vec2 vCenters[${MAX_COLORS}];

uniform int   uCount;
uniform vec3  uBase;
uniform vec3  uColors[${MAX_COLORS}];
uniform float uSize;
uniform float uStretch;
uniform float uAngle;
uniform float uGrain;
uniform float uGrainCell;  // device px

${BEND}

void main() {
  // Top-left origin.
  vec2 uv = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) / uResolution;
  vec2 p = warped(uv * frameSize());

  float ca = cos(uAngle), sa = sin(uAngle);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  float open = 1.0;  // how much of the base is still uncovered
  for (int i = 0; i < uCount; i++) {
    vec2 d = p - vCenters[i];
    d = vec2(ca * d.x + sa * d.y, (-sa * d.x + ca * d.y) * uStretch) / sqrt(uStretch);
    float w = exp(-dot(d, d) / (uSize * uSize));
    sum += uColors[i] * w;
    total += w;
    open *= 1.0 - w;
  }
  vec3 col = mix(sum / max(total, 1e-6), uBase, open);

  // Film grain, stronger on colour than on the darks. The last term is a
  // sub-1-bit dither that keeps the soft ramps from banding at grain 0.
  vec2 cell = floor(gl_FragCoord.xy / uGrainCell);
  float n = hash12(cell) + hash12(cell + 71.3) - 1.0;
  float light = max(col.r, max(col.g, col.b));
  col += n * 0.13 * uGrain * (0.3 + 0.7 * light);
  col += (hash12(gl_FragCoord.xy + 13.7) - 0.5) / 255.0;
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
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
  "uCount",
  "uBase",
  "uColors",
  "uPoints",
  "uSize",
  "uStretch",
  "uAngle",
  "uWarp",
  "uWarpScale",
  "uSeed",
  "uGrain",
  "uGrainCell",
  "uDrift",
] as const;

/** Draws the gradient on a canvas. The component runs one; use your own to render an image. */
export class GrainGradientEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private quad: WebGLBuffer;
  private prog: WebGLProgram;
  private loc = new Map<string, WebGLUniformLocation | null>();
  private w = 0;
  private h = 0;
  private ratio = 1;
  private cssW = 0;
  private cssH = 0;
  private base: [number, number, number] = [0, 0, 0];
  private colors = new Float32Array(MAX_COLORS * 3);
  private points = new Float32Array(MAX_COLORS * 2);
  private props!: ResolvedProps;

  constructor(canvas: HTMLCanvasElement, props: Partial<GrainGradientProps>) {
    this.canvas = canvas;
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
    this.setProps(props);
  }

  setProps(props: Partial<GrainGradientProps>) {
    const p = resolveProps(props);
    const ratioChanged = this.props && p.maxPixelRatio !== this.props.maxPixelRatio;
    this.props = p;
    this.base = parseHexColor(p.colorBase, GRAIN_GRADIENT_DEFAULTS.colorBase);
    SPOT_KEYS.forEach((key, i) => {
      this.colors.set(parseHexColor(p[key], GRAIN_GRADIENT_DEFAULTS[key]), i * 3);
      this.points.set(pointAt(p, i), i * 2);
    });
    if (ratioChanged) this.refreshSize();
  }

  /** Size in CSS px; the canvas gets that times the device pixel ratio, up to `maxPixelRatio`. */
  resize(cssW: number, cssH: number) {
    this.cssW = cssW;
    this.cssH = cssH;
    const ratio = Math.min(window.devicePixelRatio || 1, this.props.maxPixelRatio);
    this.setSize(Math.round(cssW * ratio), Math.round(cssH * ratio), ratio);
  }

  /** Exact size in pixels. `ratio` only scales the grain. */
  setSize(width: number, height: number, ratio: number) {
    this.ratio = ratio;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
  }

  refreshSize() {
    if (this.cssW > 0 && this.cssH > 0) this.resize(this.cssW, this.cssH);
  }

  renderFrame(time: number) {
    const gl = this.gl;
    if (this.w === 0 || this.h === 0) return;
    const p = this.props;
    const l = (n: (typeof UNIFORMS)[number]) => this.loc.get(n) ?? null;

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.prog);
    gl.uniform2f(l("uResolution"), this.w, this.h);
    gl.uniform1f(l("uTime"), time);
    gl.uniform1i(l("uCount"), p.count);
    gl.uniform3fv(l("uBase"), this.base);
    gl.uniform3fv(l("uColors"), this.colors);
    gl.uniform2fv(l("uPoints"), this.points);
    gl.uniform1f(l("uSize"), Math.max(0.01, p.size));
    gl.uniform1f(l("uStretch"), Math.max(0.1, p.stretch));
    gl.uniform1f(l("uAngle"), (p.angle * Math.PI) / 180);
    gl.uniform1f(l("uWarp"), p.warp);
    gl.uniform1f(l("uWarpScale"), p.warpScale);
    gl.uniform1f(l("uSeed"), p.seed);
    gl.uniform1f(l("uGrain"), p.grain);
    gl.uniform1f(l("uGrainCell"), Math.max(1, Math.round(p.grainSize * this.ratio)));
    gl.uniform1f(l("uDrift"), p.drift);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    p.onFrame?.(time);
  }

  dispose() {
    const gl = this.gl;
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

export function GrainGradient({ className, style, ...rest }: GrainGradientProps) {
  const resolved = resolveProps(rest);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GrainGradientEngine | null>(null);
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
    let time = 0;
    let onScreen = true;
    let lost = false;
    let engine: GrainGradientEngine;

    const frame = (now: number) => {
      const p = propsRef.current;
      const idle = p.paused || p.speed === 0 || reducedMotionRef.current || !onScreen;
      if (last === null) last = now;
      const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
      last = now;

      if (!idle) time += dt * p.speed;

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
      const next = new GrainGradientEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("GrainGradient: WebGL2 unavailable, showing the CSS gradient instead.", e);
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
        console.warn("GrainGradient: could not restore the WebGL context.", e);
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
      cancelAnimationFrame(rafId);
      kickRef.current = null;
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
      style={{ display: "block", width: "100%", height: "100%", background: grainGradientCss(resolved), ...style }}
    />
  );
}
