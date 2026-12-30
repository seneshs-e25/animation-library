"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * ChromaWaves: an animated WebGL2 background of soft waves of light.
 *
 * Broad, bent bands swell out of a dark background, tinted along their slopes
 * and bright at the crest, with a faint split into warm and cool at the edges.
 * The pointer works like a glass lens: it magnifies the waves under it and
 * splits their light further. Modelled on the look of React Bits Pro's Chroma
 * Waves; the shader and the code are our own.
 *
 * The bands are rings around a point outside the picture, bent by smooth
 * noise. Red, green and blue each read the wave at a slightly different place,
 * which is what draws the coloured fringes.
 *
 * One fullscreen pass. Props change live without recreating the WebGL
 * context. The loop idles off screen, `prefers-reduced-motion` holds a still
 * frame, and a lost context is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#08070C]">
 *     <ChromaWaves className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface ChromaWavesProps {
  /** Colour at the crest of a wave. Hex. */
  color?: string;
  /** Colour of the slopes, between the crest and the background. Hex. */
  glowColor?: string;
  /** Colour between the waves. Hex. */
  background?: string;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How many waves fit in the height of the section (0.2-8). Default 1.5. */
  waves?: number;
  /** How far the waves are bent out of shape (0-3). Default 1. */
  distortion?: number;
  /** Split into warm and cool along the edges (0-2). 0 turns it off. Default 0.3. */
  chroma?: number;
  /** Width of the crests (0 = pure sine, 10 = broad flat bands). Default 1. */
  flatness?: number;
  /** How much the waves differ in brightness (0 = all alike, 1 = some stay faint). Default 0.6. */
  variation?: number;
  /** Direction of the waves, in degrees. Default 0. */
  angle?: number;
  /** Strength of the lens at the pointer (0-2). 0 turns it off. Default 1. */
  lens?: number;
  /** Reach of the lens in px. Default 200. */
  lensRadius?: number;
  /** Film grain (0-2). Default 0.6. */
  grain?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  /** Cap on devicePixelRatio. The image is soft, so 1 is plenty. Default 1. */
  maxPixelRatio?: number;
  className?: string;
  style?: CSSProperties;
}

export const CHROMA_WAVES_DEFAULTS = {
  color: "#F5F2FF",
  glowColor: "#8055E6",
  background: "#08070C",
  speed: 1,
  waves: 1.5,
  distortion: 1,
  chroma: 0.3,
  flatness: 1,
  variation: 0.6,
  angle: 0,
  lens: 1,
  lensRadius: 200,
  grain: 0.6,
  paused: false,
  maxPixelRatio: 1,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof CHROMA_WAVES_DEFAULTS]: (typeof CHROMA_WAVES_DEFAULTS)[K] extends string
    ? string
    : (typeof CHROMA_WAVES_DEFAULTS)[K] extends boolean
      ? boolean
      : number;
};

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["background", "glowColor", "color"] as const;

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
      console.warn(`ChromaWaves: invalid color "${input}" — falling back to "${fallback}".`);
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
out vec4 fragColor;

uniform vec2  uResolution;
uniform float uTime;
uniform vec3  uColors[3];  // background, slope, crest
uniform float uWaves;
uniform float uDistortion;
uniform float uChroma;
uniform float uFlatness;
uniform float uVariation;
uniform float uAngle;
uniform vec4  uLens;       // xy: place, z: reach, in section heights from the middle; w: strength now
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
  float t = uTime * 0.09;

  // The lens: pull the lookup towards its middle, which magnifies.
  vec2 off = p - uLens.xy;
  float glass = uLens.w * exp(-2.2 * dot(off, off) / max(uLens.z * uLens.z, 1e-4));
  p -= off * min(glass * 0.42, 0.85);

  float ca = cos(uAngle), sa = sin(uAngle);
  p = mat2(ca, -sa, sa, ca) * p;

  // Two sizes of bend, then the distance to a point far below the picture.
  vec2 bend = vec2(noise(vec3(p * 0.95, t)), noise(vec3(p * 0.95 + 17.0, t + 5.0)));
  bend += 0.35 * vec2(noise(vec3(p * 2.1 + 31.0, 1.3 * t)), noise(vec3(p * 2.1 + 47.0, 1.3 * t)));
  vec2 q = p + bend * 0.62 * uDistortion;
  float phase = 6.2832 * uWaves * length(q - vec2(-0.5, -1.7)) - 2.4 * t * 2.0;

  // Each colour channel sees the wave a little earlier or later.
  float split = uChroma * (0.42 + 0.45 * noise(vec3(p * 1.1 + 71.0, t)) + 0.8 * glass);
  vec3 wave = sin(phase + vec3(-1.0, 0.0, 1.0) * split);
  // Flattens crests and troughs without moving their edges.
  float f2 = 0.3 * uFlatness * uFlatness;
  wave *= sqrt((1.0 + f2) / (1.0 + f2 * wave * wave));
  vec3 level = 0.5 + 0.5 * wave;

  // Some stretches of a wave glow only faintly.
  float dim = smoothstep(-0.35, 0.45, noise(vec3(p * 0.85 + 90.0, 0.8 * t)));
  level *= mix(1.0, mix(0.45, 1.06, dim), clamp(uVariation, 0.0, 1.0));

  // Background to slope to crest, channel by channel.
  vec3 col = mix(uColors[0], uColors[1], smoothstep(0.04, 0.66, level));
  col = mix(col, uColors[2], smoothstep(0.60, 1.0, level));

  // At least enough noise to hide banding in the dark parts.
  col += (hash12(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 5.7) - 0.5) * (0.13 * uGrain + 0.008);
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
  "uWaves",
  "uDistortion",
  "uChroma",
  "uFlatness",
  "uVariation",
  "uAngle",
  "uLens",
  "uGrain",
] as const;

class WaveEngine {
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
  private palette = new Float32Array(9);
  /** Place of the lens in section heights from the middle, and how present it is (0-1). */
  lens = { x: 0, y: 0, presence: 0 };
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
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], CHROMA_WAVES_DEFAULTS[k]));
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
    gl.uniform1f(l("uWaves"), p.waves);
    gl.uniform1f(l("uDistortion"), p.distortion);
    gl.uniform1f(l("uChroma"), p.chroma);
    gl.uniform1f(l("uFlatness"), p.flatness);
    gl.uniform1f(l("uVariation"), p.variation);
    gl.uniform1f(l("uAngle"), (p.angle * Math.PI) / 180);
    gl.uniform4f(l("uLens"), this.lens.x, this.lens.y, p.lensRadius / Math.max(1, this.cssH), p.lens * this.lens.presence);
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

export function ChromaWaves({ className, style, ...rest }: ChromaWavesProps) {
  const resolved = { ...CHROMA_WAVES_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<WaveEngine | null>(null);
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
    let engine: WaveEngine;
    // Where the pointer is, in section heights from the middle, y up. Null when outside.
    let pointer: { x: number; y: number } | null = null;

    /** The lens glides after the pointer, and fades in and out where it is. */
    const moveLens = (dt: number) => {
      const { lens } = engine;
      if (pointer) {
        const follow = lens.presence < 0.01 ? 1 : 1 - Math.exp(-dt / 0.12);
        lens.x += (pointer.x - lens.x) * follow;
        lens.y += (pointer.y - lens.y) * follow;
      }
      lens.presence += ((pointer ? 1 : 0) - lens.presence) * (1 - Math.exp(-dt / 0.35));
    };

    const frame = (now: number) => {
      const p = propsRef.current;
      const idle = p.paused || reducedMotionRef.current || !onScreen;
      if (last === null) last = now;
      const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
      last = now;

      if (!idle) {
        time += dt * p.speed;
        moveLens(dt);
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
      const next = new WaveEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("ChromaWaves: WebGL2 unavailable, rendering nothing.", e);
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
        console.warn("ChromaWaves: could not restore the WebGL context.", e);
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
