"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * SilkVeils: an animated WebGL2 background of thin, overlapping silk that
 * billows slowly and fades into the page at the top.
 *
 * Inspired by the look of Electric Blue Silk Veils, a Pro shader on shaders.com
 * (https://shaders.com/pro/electric-blue-silk-veils). The shader and the code
 * are our own.
 *
 * How it works: smooth noise first bends the picture, so everything after it
 * hangs and flows together. Then five sheets are laid over each other. Each one
 * is another slice of noise: where it rises above zero there's silk, crisp at
 * that edge and thinning out further in, which reads as a fold. Two more slices
 * draw thin, bright creases. The pointer pushes the silk aside like a breeze.
 *
 * One fullscreen pass. Props change live without recreating the WebGL
 * context. The loop idles off screen, `prefers-reduced-motion` holds a still
 * frame, and a lost context is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#FBF8F1]">
 *     <SilkVeils className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface SilkVeilsProps {
  /** Main colour of the silk. Hex. */
  silkColor?: string;
  /** Colour of the darker layers. Hex. */
  deepColor?: string;
  /** Colour where light comes through. Hex. */
  lightColor?: string;
  /** Colour of the bright creases. Hex. */
  creaseColor?: string;
  /** Colour of the page the silk fades into. Hex. */
  pageColor?: string;
  /** How far down the silk has faded in (0-1). 0 covers the whole section. Default 0.58. */
  fade?: number;
  /** Size of the folds (0.3-3). Default 1. */
  scale?: number;
  /** Direction the folds hang in, in degrees. 0 is straight down. Default 12. */
  angle?: number;
  /** How much the folds bend (0-2.5). Default 1. */
  flow?: number;
  /** Difference between the layers (0-2). Default 1. */
  contrast?: number;
  /** 0 gives crisp folds, 1 a blur of colour. Default 0.4. */
  softness?: number;
  /** Strength of the bright creases (0-2). Default 0.8. */
  crease?: number;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How far the silk billows away from the pointer (0-2). 0 turns it off. Default 0.6. */
  breeze?: number;
  /** Reach of the breeze in px. Default 240. */
  breezeRadius?: number;
  /** Film grain (0-2). Default 0.2. */
  grain?: number;
  /** Cap on devicePixelRatio. The image is soft, so 1 is plenty. Default 1. */
  maxPixelRatio?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const SILK_VEILS_DEFAULTS = {
  silkColor: "#12A48E",
  deepColor: "#056B66",
  lightColor: "#93E0CB",
  creaseColor: "#FFE2AE",
  pageColor: "#FBF8F1",
  fade: 0.58,
  scale: 1,
  angle: 12,
  flow: 1,
  contrast: 1,
  softness: 0.4,
  crease: 0.8,
  speed: 1,
  breeze: 0.6,
  breezeRadius: 240,
  grain: 0.2,
  maxPixelRatio: 1,
  paused: false,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof SILK_VEILS_DEFAULTS]: (typeof SILK_VEILS_DEFAULTS)[K] extends string
    ? string
    : (typeof SILK_VEILS_DEFAULTS)[K] extends boolean
      ? boolean
      : number;
};

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["pageColor", "deepColor", "silkColor", "lightColor", "creaseColor"] as const;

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
      console.warn(`SilkVeils: invalid color "${input}" — falling back to "${fallback}".`);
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
uniform vec3  uColors[5];  // page, deep, silk, light, crease
uniform float uFade;
uniform float uScale;
uniform float uAngle;
uniform float uFlow;
uniform float uContrast;
uniform float uSoftness;
uniform float uCrease;
uniform vec4  uBreeze;     // xy: place, z: reach, w: strength now
uniform float uGrain;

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

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
  float down = 0.5 - p.y;
  float t = uTime * 0.07;

  // The breeze: look closer to the pointer, which pushes the silk outwards.
  vec2 off = p - uBreeze.xy;
  float push = uBreeze.w * exp(-2.0 * dot(off, off) / max(uBreeze.z * uBreeze.z, 1e-4));
  p -= off * min(push * 0.5, 0.8);

  float ca = cos(uAngle), sa = sin(uAngle);
  p = mat2(ca, sa, -sa, ca) * p / uScale;

  // Folds hang: longer along the fall of the silk than across it.
  vec2 q = p * vec2(1.35, 0.72);
  vec2 bend = vec2(noise(vec3(q * 0.9 + 3.0, t)), noise(vec3(q * 0.9 + 19.0, t + 4.0)));
  q += bend * vec2(0.75, 0.45) * uFlow;
  q.x += 0.16 * uFlow * noise(vec3(q * 2.1 + 41.0, 1.3 * t));

  vec3 col = mix(uColors[2], uColors[3], 0.15);
  float blur = mix(0.006, 0.34, uSoftness * uSoftness);
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    // Each sheet drifts on its own, and hangs a little differently.
    vec2 s = q * (1.0 + 0.16 * fi) + vec2(7.3, 3.1) * fi + vec2(0.35 * t * (mod(fi, 2.0) * 2.0 - 1.0), -0.25 * t);
    float n = noise(vec3(s * 1.25, 0.8 * t + fi * 5.0));
    // Crisp at the fold in some places, soft in others.
    float edge = blur * (0.4 + 1.6 * smoothstep(-0.4, 0.5, bend.x + 0.4 * sin(fi * 2.4 + q.y * 2.0)));
    float sheet = smoothstep(0.0, edge + 0.008, n) * (0.25 + 0.75 * exp(-3.2 * max(n, 0.0)));
    vec3 tint = i == 1 || i == 4 ? uColors[3] : (i == 2 ? uColors[2] : uColors[1]);
    float weight = i == 1 || i == 4 ? 0.6 : 0.85;
    col = mix(col, tint, clamp(sheet * weight * uContrast, 0.0, 1.0));
  }

  // Creases: the zero line of two more slices, only here and there.
  float lit = 0.0;
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    float c = noise(vec3(q * vec2(1.7, 0.6) + 57.0 + 11.0 * fi, 0.9 * t + 3.0 * fi));
    float where = smoothstep(0.02, 0.45, noise(vec3(q * 1.1 + 83.0 + 17.0 * fi, 0.8 * t)));
    float side = c > 0.0 ? 9.0 : 34.0;  // thin on one side, soft on the other
    lit += where * exp(-abs(c) * side);
  }
  col = mix(col, uColors[4], clamp(lit * uCrease, 0.0, 1.0));

  // Fade into the page, lower where the silk dips.
  float line = down + 0.05 * bend.x;
  float shown = uFade > 0.0 ? smoothstep(uFade * 0.62, uFade * 1.45, line) : 1.0;
  col = mix(uColors[0], col, shown);

  col += (hash12(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 5.7) - 0.5) * (0.10 * uGrain * shown + 0.008);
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
  "uFade",
  "uScale",
  "uAngle",
  "uFlow",
  "uContrast",
  "uSoftness",
  "uCrease",
  "uBreeze",
  "uGrain",
] as const;

class SilkEngine {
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
  private palette = new Float32Array(15);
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
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], SILK_VEILS_DEFAULTS[k]));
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
    gl.uniform1f(l("uFade"), Math.max(0, p.fade));
    gl.uniform1f(l("uScale"), Math.max(0.05, p.scale));
    gl.uniform1f(l("uAngle"), (p.angle * Math.PI) / 180);
    gl.uniform1f(l("uFlow"), p.flow);
    gl.uniform1f(l("uContrast"), p.contrast);
    gl.uniform1f(l("uSoftness"), Math.min(1, Math.max(0, p.softness)));
    gl.uniform1f(l("uCrease"), p.crease);
    gl.uniform4f(l("uBreeze"), this.pull.x, this.pull.y, p.breezeRadius / cssH, p.breeze * this.pull.presence);
    gl.uniform1f(l("uGrain"), p.grain);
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

export function SilkVeils({ className, style, ...rest }: SilkVeilsProps) {
  const resolved = { ...SILK_VEILS_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SilkEngine | null>(null);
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
    let engine: SilkEngine;
    // Where the pointer is, in section heights from the middle, y up. Null when outside.
    let pointer: { x: number; y: number } | null = null;

    /** The breeze trails behind the pointer, and dies down when it leaves. */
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
      const next = new SilkEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("SilkVeils: WebGL2 unavailable, rendering nothing.", e);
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
        console.warn("SilkVeils: could not restore the WebGL context.", e);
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
