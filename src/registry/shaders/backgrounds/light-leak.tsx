"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * LightLeak: an animated WebGL2 hero background with coloured light seeping in
 * from the edges of a dark section, like light leaking into a film camera.
 *
 * Inspired by the look of Midnight Blue Light Leak, a Pro shader on shaders.com
 * (https://shaders.com/pro/midnight-blue-light-leak). The shader and the code
 * are our own.
 *
 * How it works: every pixel measures how far it is from each edge, and the
 * light falls off with that distance, so the middle stays dark at any size.
 * Slow noise makes the light deeper in some places and closes it in others,
 * and a second noise moves the three colours around the frame. A faint streak
 * drifts across now and then, and the light reaches in towards the pointer.
 *
 * One fullscreen pass. Props change live without recreating the WebGL
 * context. The loop idles off screen, `prefers-reduced-motion` holds a still
 * frame, and a lost context is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#050918]">
 *     <LightLeak className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface LightLeakProps {
  /** First colour of the light. Hex. */
  color1?: string;
  /** Second colour of the light. Hex. */
  color2?: string;
  /** Third colour of the light. Hex. */
  color3?: string;
  /** Colour of the dark middle. Hex. */
  background?: string;
  /** How far the light reaches in from the edges (0.2-3). Default 1. */
  depth?: number;
  /** Brightness of the light (0-2). Default 1. */
  intensity?: number;
  /** 0 lights every edge equally, 1 leaves long dark gaps. Default 0.8. */
  variation?: number;
  /** Size of the patches of colour along the edges (0.3-3). Default 1. */
  patches?: number;
  /** Strength of the light from the left and right (0-2). Default 1. */
  sides?: number;
  /** Strength of the light from the top and bottom (0-2). Default 0.8. */
  ends?: number;
  /** Strength of the faint streak that drifts across now and then (0-1). 0 turns it off. Default 0.35. */
  flare?: number;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How far the light reaches in towards the pointer (0-2). 0 turns it off. Default 0.7. */
  reach?: number;
  /** How wide the light opens around the pointer, in px. Default 320. */
  reachRadius?: number;
  /** Film grain (0-2). Default 0.7. */
  grain?: number;
  /** Cap on devicePixelRatio. The image is soft, so 1 is plenty. Default 1. */
  maxPixelRatio?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const LIGHT_LEAK_DEFAULTS = {
  color1: "#FF4A32",
  color2: "#FFA35C",
  color3: "#178FC2",
  background: "#050918",
  depth: 1,
  intensity: 1,
  variation: 0.8,
  patches: 1,
  sides: 1,
  ends: 0.8,
  flare: 0.35,
  speed: 1,
  reach: 0.7,
  reachRadius: 320,
  grain: 0.7,
  maxPixelRatio: 1,
  paused: false,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof LIGHT_LEAK_DEFAULTS]: (typeof LIGHT_LEAK_DEFAULTS)[K] extends string
    ? string
    : (typeof LIGHT_LEAK_DEFAULTS)[K] extends boolean
      ? boolean
      : number;
};

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["background", "color1", "color2", "color3"] as const;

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
      console.warn(`LightLeak: invalid color "${input}" — falling back to "${fallback}".`);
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
uniform vec3  uColors[4];  // background, then the three lights
uniform float uDepth;
uniform float uIntensity;
uniform float uVariation;
uniform float uPatches;
uniform vec2  uEdges;      // strength of the sides, and of the top and bottom
uniform float uFlare;
uniform vec4  uReach;      // xy: place, z: radius, w: strength now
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
  vec2 half_ = vec2(0.5 * uResolution.x / uResolution.y, 0.5);
  float t = uTime * 0.07;

  // Slow swells: where the light gets in, and how deep.
  vec2 q = p * 1.15 / uPatches;
  float swell = noise(vec3(q + 7.0, t));
  float open = mix(1.0, smoothstep(-0.32, 0.45, swell), uVariation);

  vec2 off = p - uReach.xy;
  float pull = uReach.w * exp(-1.6 * dot(off, off) / max(uReach.z * uReach.z, 1e-4));
  float depth = uDepth * (0.55 + 0.75 * open + 0.55 * pull);

  // Distance to the edges. Wide sections get deeper sides, narrow ones shallower.
  vec2 wide = depth * vec2(0.16 * clamp(pow(half_.x / 0.5, 1.6), 0.2, 1.7), 0.135);
  vec2 gap = max(half_ - abs(p), 0.0) / max(wide, 1e-3);
  vec2 side = exp(-pow(gap, vec2(1.35))) * uEdges;
  float leak = side.x + side.y - 0.6 * side.x * side.y;
  leak *= mix(0.16, 1.0, open) * (1.0 + 0.5 * pull);

  // The colours wander around the frame.
  float a = 0.5 + 0.95 * noise(vec3(q * 0.72 + 31.0, 0.8 * t));
  float b = 0.5 + 0.95 * noise(vec3(q * 0.85 + 63.0, 0.7 * t + 9.0));
  vec3 tint = mix(uColors[1], uColors[2], smoothstep(0.35, 0.80, b));
  tint = mix(tint, uColors[3], smoothstep(0.44, 0.62, a));

  // A soft, slanted streak that crosses slowly, then stays away for a while.
  float span = half_.x + 0.9;
  float x = p.x + 0.38 * p.y - mix(-span, span, fract(t * 0.42 + 0.30));
  float streak = exp(-pow(abs(x) / 0.20, 1.6)) + 0.5 * exp(-pow(abs(x - 0.24) / 0.05, 2.0));
  streak *= uFlare * 0.22 * (0.45 + 0.55 * abs(p.y) * 2.0);

  // Bright light pushes every colour towards white, so start from deeper tints.
  vec3 light = pow(tint, vec3(1.7)) * leak * 2.0 + pow(uColors[1], vec3(1.7)) * streak;
  // Screen blending keeps the edges from clipping.
  vec3 col = 1.0 - (1.0 - uColors[0]) * exp(-light * uIntensity);

  col += (hash12(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 5.7) - 0.5) * (0.09 * uGrain + 0.01);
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
  "uDepth",
  "uIntensity",
  "uVariation",
  "uPatches",
  "uEdges",
  "uFlare",
  "uReach",
  "uGrain",
] as const;

class LeakEngine {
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
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], LIGHT_LEAK_DEFAULTS[k]));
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
    gl.uniform1f(l("uDepth"), Math.max(0.05, p.depth));
    gl.uniform1f(l("uIntensity"), p.intensity);
    gl.uniform1f(l("uVariation"), Math.min(1, Math.max(0, p.variation)));
    gl.uniform1f(l("uPatches"), Math.max(0.1, p.patches));
    gl.uniform2f(l("uEdges"), p.sides, p.ends);
    gl.uniform1f(l("uFlare"), p.flare);
    gl.uniform4f(l("uReach"), this.pull.x, this.pull.y, p.reachRadius / cssH, p.reach * this.pull.presence);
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

export function LightLeak({ className, style, ...rest }: LightLeakProps) {
  const resolved = { ...LIGHT_LEAK_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<LeakEngine | null>(null);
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
    let engine: LeakEngine;
    // Where the pointer is, in section heights from the middle, y up. Null when outside.
    let pointer: { x: number; y: number } | null = null;

    /** The light follows the pointer slowly, and draws back when it leaves. */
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
      const next = new LeakEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("LightLeak: WebGL2 unavailable, rendering nothing.", e);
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
        console.warn("LightLeak: could not restore the WebGL context.", e);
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
