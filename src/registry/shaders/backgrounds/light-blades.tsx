"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * LightBlades: an animated WebGL2 background of sharp, curved streaks of light
 * caught in a row of diagonal glass blades.
 *
 * Inspired by the look of Diagonal Chrome Streaks, a Pro shader on shaders.com
 * (https://shaders.com/pro/diagonal-chrome-streaks). The shader and the code
 * are our own.
 *
 * How it works: the picture is cut into parallel blades. Inside each one, a few
 * streaks start as a point on one edge and curve across to the other, with a
 * bright, thin front and soft colour behind it. Every blade shows nearly the
 * same streaks, a little earlier or later than its neighbour, and the edge of
 * the blade cuts them off. A pool of light decides which part is visible; it
 * leans towards the pointer.
 *
 * One fullscreen pass. Props change live without recreating the WebGL
 * context. The loop idles off screen, `prefers-reduced-motion` holds a still
 * frame, and a lost context is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#060D2B]">
 *     <LightBlades className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface LightBladesProps {
  /** Colour of the streaks. Hex. */
  streakColor?: string;
  /** Colour of the sharp edge of each streak. Hex. */
  coreColor?: string;
  /** Colour the streaks turn to as they fade. Hex. */
  tailColor?: string;
  /** Colour behind the streaks. Hex. */
  background?: string;
  /** Width of one blade in px, in a section 800px wide or more. Narrower sections scale it down, to 50% at most. Default 58. */
  bladeWidth?: number;
  /** Direction of the blades, in degrees. 0 is level, 90 upright. Default 42. */
  angle?: number;
  /** How much the blades bend into an arc (-1 to 1). 0 is straight. Default 0.12. */
  bow?: number;
  /** Length of the streaks (0.3-2.5). Default 1. */
  length?: number;
  /** How thin the bright edges are (0.2-3). Default 1. */
  sharpness?: number;
  /** Strength of the soft colour behind each edge (0-2). Default 1. */
  sheen?: number;
  /** How far the streaks turn to the tail colour (0-1). Default 0.85. */
  tail?: number;
  /** How unevenly the streaks line up from blade to blade (0-3). Default 1. */
  offset?: number;
  /** Middle of the lit area, from the left (0-1). Default 0.58. */
  lightX?: number;
  /** Middle of the lit area, from the top (0-1). Default 0.4. */
  lightY?: number;
  /** Size of the lit area (0.3-2.5). Default 1. */
  lightSize?: number;
  /** Soft haze around the light (0-2). Default 0.6. */
  glow?: number;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How far the light moves towards the pointer (0-1). 0 turns it off. Default 0.5. */
  follow?: number;
  /** Film grain (0-2). Default 0.4. */
  grain?: number;
  /** Cap on devicePixelRatio. Default 1.5. */
  maxPixelRatio?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const LIGHT_BLADES_DEFAULTS = {
  streakColor: "#2F62FF",
  coreColor: "#EAF1FF",
  tailColor: "#FF6B52",
  background: "#060D2B",
  bladeWidth: 58,
  angle: 42,
  bow: 0.12,
  length: 1,
  sharpness: 1,
  sheen: 1,
  tail: 0.85,
  offset: 1,
  lightX: 0.58,
  lightY: 0.4,
  lightSize: 1,
  glow: 0.6,
  speed: 1,
  follow: 0.5,
  grain: 0.4,
  maxPixelRatio: 1.5,
  paused: false,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof LIGHT_BLADES_DEFAULTS]: (typeof LIGHT_BLADES_DEFAULTS)[K] extends string
    ? string
    : (typeof LIGHT_BLADES_DEFAULTS)[K] extends boolean
      ? boolean
      : number;
};

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["background", "streakColor", "coreColor", "tailColor"] as const;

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
      console.warn(`LightBlades: invalid color "${input}" — falling back to "${fallback}".`);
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
uniform vec3  uColors[4];  // background, streak, core, tail
uniform float uBlade;      // width of a blade
uniform float uAngle;
uniform float uBow;
uniform float uLength;
uniform float uSharpness;
uniform float uSheen;
uniform float uTail;
uniform float uOffset;
uniform vec2  uLight;      // middle of the lit area
uniform float uLightSize;
uniform float uGlow;
uniform float uGrain;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
  float aspect = uResolution.x / uResolution.y;
  float t = uTime * 0.4;

  float ca = cos(uAngle), sa = sin(uAngle);
  float l = dot(p, vec2(ca, sa));
  float a = dot(p, vec2(-sa, ca)) + uBow * l * l;

  // Which blade, and where across it: u runs from 0 to 1 between its edges.
  float id = floor(a / uBlade);
  float u = a / uBlade - id;
  float px = 1.0 / (uBlade * uResolution.y);

  // Neighbouring blades are a little out of step; the wave runs through the row.
  float step = uOffset * (0.17 * sin(id * 0.42 + 0.7 * t) + 0.12 * sin(id * 0.95 - 0.5 * t + 1.0));

  vec3 body = vec3(0.0);
  vec3 core = vec3(0.0);
  for (int j = 0; j < 4; j++) {
    float fj = float(j);
    float start = -1.05 + fj * 0.46 + step + 0.10 * sin(0.9 * t + fj * 2.1 + id * 0.23);
    float x = (l - start) / (0.62 * uLength);
    if (x <= 0.0) continue;

    // The streak's path: from one edge of the blade, levelling off at the other.
    float path = 1.06 * (1.0 - exp(-1.9 * x));
    float d = u - path;
    float open = smoothstep(0.0, 0.25, x);
    float fade = open * exp(-0.95 * x) * (0.72 + 0.28 * sin(fj * 1.9 + id * 0.6 + 0.8 * t));

    float thin = max((0.016 + 0.045 * x) / uSharpness, 1.1 * px);
    float turn = uTail * smoothstep(0.35, 1.15, x);
    core += mix(uColors[2], uColors[3], 0.7 * turn) * fade * exp(-(d * d) / (thin * thin));

    // Soft colour behind the edge, none in front of it.
    float soft = 0.10 + 0.26 * x;
    float behind = d < 0.0 ? exp(d / soft) : exp(-(d * d) / (thin * thin));
    vec3 tint = mix(uColors[1], uColors[3], turn);
    body += tint * fade * behind;
  }
  // The blade's edges, one pixel wide.
  float cut = smoothstep(0.0, 1.5 * px, u) * smoothstep(0.0, 1.5 * px, 1.0 - u);

  // The lit area is wide and low, like the section.
  vec2 reach = uLightSize * vec2(0.42 * max(aspect, 0.8), 0.46);
  vec2 o = (p - uLight) / reach;
  float pool = exp(-1.5 * dot(o, o));
  float heart = exp(-3.2 * dot(o, o));

  vec3 light = uColors[1] * uGlow * (0.10 * pool + 0.22 * heart);
  light += cut * body * uSheen * (0.85 * pool + 0.35 * heart);
  light += cut * core * (0.75 * pool + 0.85 * heart);

  // Screen blending keeps bright spots from clipping.
  vec3 col = 1.0 - (1.0 - uColors[0]) * exp(-light * 1.9);

  col += (hash12(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 5.7) - 0.5) * (0.10 * uGrain + 0.008);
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
  "uBlade",
  "uAngle",
  "uBow",
  "uLength",
  "uSharpness",
  "uSheen",
  "uTail",
  "uOffset",
  "uLight",
  "uLightSize",
  "uGlow",
  "uGrain",
] as const;

class BladeEngine {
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
  /** Where the light leans to, in section heights from the middle, and how much (0-1). */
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
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], LIGHT_BLADES_DEFAULTS[k]));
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
    const scale = Math.min(1, Math.max(0.5, this.cssW / 800));
    gl.uniform1f(l("uBlade"), (Math.max(6, p.bladeWidth) * scale) / cssH);
    gl.uniform1f(l("uAngle"), (p.angle * Math.PI) / 180);
    gl.uniform1f(l("uBow"), p.bow);
    gl.uniform1f(l("uLength"), Math.max(0.05, p.length));
    gl.uniform1f(l("uSharpness"), Math.max(0.05, p.sharpness));
    gl.uniform1f(l("uSheen"), p.sheen);
    gl.uniform1f(l("uTail"), p.tail);
    gl.uniform1f(l("uOffset"), p.offset);
    const homeX = ((p.lightX - 0.5) * this.cssW) / cssH;
    const homeY = 0.5 - p.lightY;
    const lean = p.follow * this.pull.presence;
    gl.uniform2f(l("uLight"), homeX + (this.pull.x - homeX) * lean, homeY + (this.pull.y - homeY) * lean);
    gl.uniform1f(l("uLightSize"), Math.max(0.05, p.lightSize));
    gl.uniform1f(l("uGlow"), p.glow);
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

export function LightBlades({ className, style, ...rest }: LightBladesProps) {
  const resolved = { ...LIGHT_BLADES_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<BladeEngine | null>(null);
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
    let engine: BladeEngine;
    // Where the pointer is, in section heights from the middle, y up. Null when outside.
    let pointer: { x: number; y: number } | null = null;

    /** The light leans towards the pointer slowly, and drifts home when it leaves. */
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
      const next = new BladeEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("LightBlades: WebGL2 unavailable, rendering nothing.", e);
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
        console.warn("LightBlades: could not restore the WebGL context.", e);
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
