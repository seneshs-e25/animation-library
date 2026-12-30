"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * GradientBars: an animated WebGL2 hero background where one soft gradient is
 * cut into tall vertical bars that hang from the top at different lengths.
 *
 * Inspired by the look of Violet Gradient Bars Grain, a Pro shader on shaders.com
 * (https://shaders.com/pro/violet-gradient-bars-grain). The shader and the code
 * are our own.
 *
 * How it works: slow noise paints one large gradient. The section is split into
 * bars, and each bar looks at that gradient from a different height, so the
 * colours break at every edge while staying soft inside a bar. A little shading
 * across each bar makes it look folded. The bars fade out at their own lengths,
 * and those near the pointer slide and grow.
 *
 * One fullscreen pass. Props change live without recreating the WebGL
 * context. The loop idles off screen, `prefers-reduced-motion` holds a still
 * frame, and a lost context is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#03141A]">
 *     <GradientBars className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface GradientBarsProps {
  /** Darkest colour of the gradient. Hex. */
  color1?: string;
  /** Main colour of the gradient. Hex. */
  color2?: string;
  /** Accent that shows up here and there. Hex. */
  color3?: string;
  /** Colour of the dark patches, and of the plain part below the bars. Hex. */
  background?: string;
  /** Number of bars across a wide section (1-30). Narrow sections get fewer. Default 9. */
  bars?: number;
  /** How far the gradient jumps from one bar to the next (0-1.5). 0 gives one continuous gradient. Default 0.5. */
  offset?: number;
  /** Size of the gradient's patches of colour (0.3-3). Default 1. */
  scale?: number;
  /** How far down the bars reach before they fade out (0.2-1). 1 covers the whole section. Default 0.66. */
  length?: number;
  /** How much the bars differ in length (0-1). Default 0.5. */
  uneven?: number;
  /** Shading across each bar, which makes them look like folded panels (0-1). Default 0.45. */
  fold?: number;
  /** Brightness of the bars (0-2). Default 1. */
  intensity?: number;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How far the bars near the pointer slide and grow (0-1.5). 0 turns it off. Default 0.5. */
  lift?: number;
  /** How many px to each side of the pointer the bars react. Default 180. */
  liftRadius?: number;
  /** Film grain (0-2). Default 0.8. */
  grain?: number;
  /** Cap on devicePixelRatio. The image is soft, so 1 is plenty. Default 1. */
  maxPixelRatio?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const GRADIENT_BARS_DEFAULTS = {
  color1: "#0A5A6B",
  color2: "#17B8C6",
  color3: "#FF8A5C",
  background: "#03141A",
  bars: 9,
  offset: 0.5,
  scale: 1,
  length: 0.66,
  uneven: 0.5,
  fold: 0.45,
  intensity: 1,
  speed: 1,
  lift: 0.5,
  liftRadius: 180,
  grain: 0.8,
  maxPixelRatio: 1,
  paused: false,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof GRADIENT_BARS_DEFAULTS]: (typeof GRADIENT_BARS_DEFAULTS)[K] extends string
    ? string
    : (typeof GRADIENT_BARS_DEFAULTS)[K] extends boolean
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
      console.warn(`GradientBars: invalid color "${input}" — falling back to "${fallback}".`);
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
uniform vec3  uColors[4];  // background, then the gradient
uniform float uBars;       // how many bars fit in this section
uniform float uOffset;
uniform float uScale;
uniform float uLength;
uniform float uUneven;
uniform float uFold;
uniform float uIntensity;
uniform vec3  uLift;       // x: place, y: radius, z: strength now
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
  float aspect = uResolution.x / uResolution.y;
  float down = 0.5 - p.y;
  float t = uTime * 0.09;

  // Which bar this is, where its middle is, and how far across it we are (0-1).
  float along = gl_FragCoord.x / uResolution.x * uBars;
  float id = min(floor(along), uBars - 1.0);
  float u = along - id;
  float middle = ((id + 0.5) / uBars - 0.5) * aspect;
  float a = hash12(vec2(id, 4.0));
  float b = hash12(vec2(id, 21.0));

  // The whole bar reacts to the pointer as one piece.
  float away = (middle - uLift.x) / max(uLift.y, 1e-3);
  float lift = uLift.z * exp(-away * away);

  // Each bar looks at the same gradient from its own height, which drifts.
  // Neighbours alternate, so there is always a visible step between them.
  float jump = (mod(id, 2.0) * 2.0 - 1.0) * (0.35 + 0.65 * a);
  jump += 0.35 * noise(vec3(id * 3.7, 8.0, 1.6 * t));
  vec2 q = vec2(middle + (u - 0.5) * aspect / uBars, p.y + jump * uOffset + 0.45 * lift) / uScale;

  float tone = 0.5 + 0.85 * noise(vec3(q * vec2(1.0, 1.5) + 3.0, t));
  float warm = noise(vec3(q * vec2(0.9, 1.7) + 37.0, 0.8 * t));
  float dark = noise(vec3(q * vec2(1.1, 1.4) + 71.0, 0.9 * t));

  vec3 col = mix(uColors[1], uColors[2], smoothstep(0.28, 0.80, tone));
  float accent = smoothstep(0.10, 0.38, warm);
  col = mix(col, uColors[3], accent);
  // The dark patches stay off the accent, which would turn muddy.
  col = mix(col, uColors[0], smoothstep(0.02, 0.50, dark) * 0.95 * (1.0 - 0.8 * accent));

  // Light on one side of the bar, shade on the other.
  col = mix(col, uColors[0], uFold * 0.75 * u * u);
  col = uColors[0] + (col - uColors[0]) * uIntensity * (1.0 + 0.25 * lift);

  // The bars end at different heights. At full length nothing fades.
  float end = uLength + uUneven * 0.32 * (b - 0.5) + 0.03 * sin(t * 4.0 + b * 40.0) + 0.10 * lift;
  float shown = 1.0 - smoothstep(end - 0.42, end, down);
  shown = max(shown, smoothstep(0.94, 1.0, uLength));
  col = mix(uColors[0], col, shown);

  col += (hash12(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 5.7) - 0.5) * (0.09 * uGrain * shown + 0.008);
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
  "uBars",
  "uOffset",
  "uScale",
  "uLength",
  "uUneven",
  "uFold",
  "uIntensity",
  "uLift",
  "uGrain",
] as const;

class BarsEngine {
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
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], GRADIENT_BARS_DEFAULTS[k]));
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
    // Narrow sections get fewer bars, so they don't turn into thin stripes.
    const bars = Math.max(1, Math.round(p.bars));
    gl.uniform1f(l("uBars"), Math.max(Math.min(bars, 4), Math.round(bars * Math.min(1, this.cssW / 1000))));
    gl.uniform1f(l("uOffset"), p.offset);
    gl.uniform1f(l("uScale"), Math.max(0.05, p.scale));
    gl.uniform1f(l("uLength"), p.length);
    gl.uniform1f(l("uUneven"), p.uneven);
    gl.uniform1f(l("uFold"), Math.min(1, Math.max(0, p.fold)));
    gl.uniform1f(l("uIntensity"), p.intensity);
    gl.uniform3f(l("uLift"), this.pull.x, p.liftRadius / cssH, p.lift * this.pull.presence);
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

export function GradientBars({ className, style, ...rest }: GradientBarsProps) {
  const resolved = { ...GRADIENT_BARS_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<BarsEngine | null>(null);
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
    let engine: BarsEngine;
    // Where the pointer is, in section heights from the middle, y up. Null when outside.
    let pointer: { x: number; y: number } | null = null;

    /** The bars follow the pointer slowly, and settle back when it leaves. */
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
      const next = new BarsEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("GradientBars: WebGL2 unavailable, rendering nothing.", e);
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
        console.warn("GradientBars: could not restore the WebGL context.", e);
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
