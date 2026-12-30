"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * CombedLight: an animated WebGL2 hero background of hundreds of hair-thin
 * lines sweeping in arcs around one bright corner, like light on brushed metal.
 *
 * Inspired by the look of Blue Combed Light Streaks, a Pro shader on shaders.com
 * (https://shaders.com/pro/blue-combed-light-streaks). The shader and the code
 * are our own.
 *
 * How it works: every pixel measures its distance to a centre point, and slow
 * noise pushes that distance in and out, so circles become loose, flowing arcs.
 * The distance is cut into thin rings three times, from fine and faint to wide
 * and bright. Every ring gets its own random brightness and position, and light
 * travels along it. Everything fades with distance from the centre, and the
 * lines bend around the pointer.
 *
 * One fullscreen pass. Props change live without recreating the WebGL
 * context. The loop idles off screen, `prefers-reduced-motion` holds a still
 * frame, and a lost context is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#0C0805]">
 *     <CombedLight className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface CombedLightProps {
  /** Colour behind the lines. Hex. */
  background?: string;
  /** Main colour of the lines. Hex. */
  lineColor?: string;
  /** Colour of the soft light under the lines near the centre. Hex. */
  glowColor?: string;
  /** Colour of the brightest lines. Hex. */
  highlightColor?: string;
  /** Where the arcs are centred across the section: 0 is the left edge, 1 the right. Default 0.98. */
  originX?: number;
  /** Where the arcs are centred down the section: 0 is the top edge, 1 the bottom. Default -0.04. */
  originY?: number;
  /** Distance between the finest lines in px (2-20). Default 4. */
  spacing?: number;
  /** Thickness of the lines in px (0.5-4). Default 1. */
  thickness?: number;
  /** How far the light carries from the centre (0.2-3). Default 1. */
  reach?: number;
  /** Brightness of the lines and the glow (0-2). Default 1. */
  intensity?: number;
  /** How far the arcs are pushed out of round (0-3). 0 gives perfect circles. Default 1. */
  bend?: number;
  /** How much the light comes and goes along each line (0-1). Default 0.7. */
  shimmer?: number;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How far the lines bend around the pointer (0-2). 0 turns it off. Default 0.6. */
  comb?: number;
  /** How wide the lines bend around the pointer, in px. Default 200. */
  combRadius?: number;
  /** Cap on devicePixelRatio. Default 2, which keeps the thin lines crisp. */
  maxPixelRatio?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const COMBED_LIGHT_DEFAULTS = {
  background: "#0C0805",
  lineColor: "#C98A3C",
  glowColor: "#7A3512",
  highlightColor: "#FFF0D2",
  originX: 0.98,
  originY: -0.04,
  spacing: 4,
  thickness: 1,
  reach: 1,
  intensity: 1,
  bend: 1,
  shimmer: 0.7,
  speed: 1,
  comb: 0.6,
  combRadius: 200,
  maxPixelRatio: 2,
  paused: false,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof COMBED_LIGHT_DEFAULTS]: (typeof COMBED_LIGHT_DEFAULTS)[K] extends string
    ? string
    : (typeof COMBED_LIGHT_DEFAULTS)[K] extends boolean
      ? boolean
      : number;
};

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["background", "lineColor", "glowColor", "highlightColor"] as const;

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
      console.warn(`CombedLight: invalid color "${input}" — falling back to "${fallback}".`);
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

uniform vec2  uResolution;
uniform float uTime;
uniform vec3  uColors[4];  // background, line, glow, highlight
uniform vec2  uOrigin;
uniform vec2  uLine;       // spacing and thickness
uniform float uReach;
uniform float uIntensity;
uniform float uBend;
uniform float uShimmer;
uniform vec4  uComb;       // xy: place, z: radius, w: strength now

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 slope(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx) * 2.0 - 1.0;
}

// Smooth gradient noise, about -1 to 1. The third axis is time.
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n = 0.0;
  for (int c = 0; c < 8; c++) {
    vec3 o = vec3(float(c & 1), float((c >> 1) & 1), float((c >> 2) & 1));
    vec3 w = mix(1.0 - u, u, o);
    n += w.x * w.y * w.z * dot(slope(i + o + 100.0), f - o);
  }
  return n * 1.4;
}

// One set of rings. r: distance, gap: ring spacing, dir: direction from the centre.
float rings(float r, float gap, float seed, vec2 dir, float t) {
  float s = r / gap;
  float id = floor(s);
  float a = hash12(vec2(id, seed));
  float b = hash12(vec2(id, seed + 17.0));
  float px = fwidth(r) + 1e-6;
  // Each line sits somewhere else in its ring, clear of the ring's edges.
  float from = abs(s - id - mix(0.3, 0.7, b)) * gap;
  float line = 1.0 - smoothstep(0.5 * uLine.y - 0.5 * px, 0.5 * uLine.y + 0.8 * px, from);
  // Few bright lines, many faint ones.
  float light = 0.15 + 0.85 * a * a * a;
  float run = noise(vec3(dir * 1.5 + vec2(a, b) * 40.0, t * (0.7 + 0.8 * b)));
  light *= mix(1.0, smoothstep(-0.45, 0.5, run) * 1.5, uShimmer);
  // Where the arcs are squeezed together, lines thinner than a pixel would flicker.
  return line * light * clamp(0.55 * gap / px, 0.0, 1.0);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
  float t = uTime * 0.10;

  // The lines bend around the pointer.
  vec2 off = p - uComb.xy;
  float push = uComb.w * exp(-2.0 * dot(off, off) / max(uComb.z * uComb.z, 1e-4));
  vec2 q = p - off * min(push * 0.45, 0.7);

  vec2 from = (q - uOrigin) * vec2(0.86, 1.0);
  float round_ = length(from);
  vec2 dir = from / max(round_, 1e-4);
  // Less bend close to the centre, so the arcs stay whole there.
  float loose = uBend * smoothstep(0.0, 0.9, round_);
  float r = round_ + loose * (0.17 * noise(vec3(q * 0.95 + 5.0, t)) + 0.045 * noise(vec3(q * 2.3 + 31.0, 1.3 * t)));
  r = max(r, 0.0);

  // Narrow sections have less room, so the light stays closer to the centre.
  float carry = uReach * clamp(uResolution.x / uResolution.y, 0.7, 1.0);
  float fall = exp(-2.3 * r / carry);
  float near = exp(-3.4 * r / carry);

  float fine = rings(r, uLine.x, 3.0, dir, t);
  float mid = rings(r + 0.31, uLine.x * 2.9, 11.0, dir, t);
  float wide = rings(r + 0.77, uLine.x * 7.3, 29.0, dir, t);

  float lit = (0.75 * fine + 1.1 * mid + 1.7 * wide) * (0.07 + 3.0 * fall) * (1.0 + 0.7 * push);
  // Far from the centre no line gets bright, also where several cross.
  lit = min(lit, 0.3 + 2.4 * fall) * uIntensity;

  vec3 col = uColors[0] + uColors[2] * near * 0.85 * uIntensity;
  col += uColors[1] * min(lit, 1.3) * 0.95;
  col = mix(col, uColors[3], smoothstep(0.75, 2.3, lit * (0.6 + near)));

  col += (hash12(gl_FragCoord.xy) - 0.5) * 0.012;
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
  "uColors",
  "uOrigin",
  "uLine",
  "uReach",
  "uIntensity",
  "uBend",
  "uShimmer",
  "uComb",
] as const;

class CombEngine {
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
  /** The pointer in section heights from the middle, and how present it is (0-1). */
  pull = { x: 0, y: 0, presence: 0 };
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
    this.setProps(props);
  }

  setProps(p: ResolvedProps) {
    this.props = p;
    const key = COLOR_KEYS.map((k) => p[k]).join("|");
    if (key !== this.colorKey) {
      this.colorKey = key;
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], COMBED_LIGHT_DEFAULTS[k]));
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
    gl.uniform3fv(l("uColors"), this.palette);
    const cssH = Math.max(1, this.cssH);
    gl.uniform2f(l("uOrigin"), ((p.originX - 0.5) * this.cssW) / cssH, 0.5 - p.originY);
    gl.uniform2f(l("uLine"), Math.max(1, p.spacing) / cssH, Math.max(0.1, p.thickness) / cssH);
    gl.uniform1f(l("uReach"), Math.max(0.05, p.reach));
    gl.uniform1f(l("uIntensity"), p.intensity);
    gl.uniform1f(l("uBend"), p.bend);
    gl.uniform1f(l("uShimmer"), Math.min(1, Math.max(0, p.shimmer)));
    gl.uniform4f(l("uComb"), this.pull.x, this.pull.y, p.combRadius / cssH, p.comb * this.pull.presence);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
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

export function CombedLight({ className, style, ...rest }: CombedLightProps) {
  const resolved = { ...COMBED_LIGHT_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CombEngine | null>(null);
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
    let engine: CombEngine;
    // Where the pointer is, in section heights from the middle, y up. Null when outside.
    let pointer: { x: number; y: number } | null = null;

    /** The bend trails behind the pointer, and relaxes when it leaves. */
    const movePull = (dt: number) => {
      const { pull } = engine;
      if (pointer) {
        const follow = pull.presence < 0.01 ? 1 : 1 - Math.exp(-dt / 0.35);
        pull.x += (pointer.x - pull.x) * follow;
        pull.y += (pointer.y - pull.y) * follow;
      }
      pull.presence += ((pointer ? 1 : 0) - pull.presence) * (1 - Math.exp(-dt / 0.6));
    };

    const frame = (now: number) => {
      const p = propsRef.current;
      const idle = p.paused || reducedMotionRef.current || !onScreen;
      if (last === null) last = now;
      const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
      last = now;

      if (!idle) {
        time += dt * p.speed;
        movePull(dt);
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
      const next = new CombEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("CombedLight: WebGL2 unavailable, rendering nothing.", e);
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
        console.warn("CombedLight: could not restore the WebGL context.", e);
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
