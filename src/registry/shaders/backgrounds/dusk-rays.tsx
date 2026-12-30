"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * DuskRays: an animated WebGL2 background of soft rays fanning out from a
 * light in the corner, changing colour with their direction.
 *
 * Inspired by the look of Polar Night Green Rays, a Pro shader on shaders.com
 * (https://shaders.com/pro/polar-night-green-rays). The shader and the code
 * are our own.
 *
 * How it works: every pixel looks up smooth noise by its direction from the
 * light rather than by its place, so whatever the noise does is stretched into
 * a ray. Going round on a circle instead of along an angle leaves no seam.
 * Turning the direction a little further out curves the rays. A second, slower
 * noise picks the colour of each ray, and distance fades it into the dark.
 *
 * One fullscreen pass. Props change live without recreating the WebGL
 * context. The loop idles off screen, `prefers-reduced-motion` holds a still
 * frame, and a lost context is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#0A0612]">
 *     <DuskRays className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface DuskRaysProps {
  /** Colour of the brightest rays. Hex. */
  innerColor?: string;
  /** Colour of the rays in between. Hex. */
  middleColor?: string;
  /** Colour of the faintest rays, and of all rays far from the light. Hex. */
  outerColor?: string;
  /** Colour of the light the rays come from. Hex. */
  glowColor?: string;
  /** Colour where no light falls. Hex. */
  background?: string;
  /** Where the light sits, from the left (0-1; outside that is off the section). Default 1. */
  originX?: number;
  /** Where the light sits, from the top (0-1; outside that is off the section). Default 0. */
  originY?: number;
  /** Roughly how many rays fit in a quarter turn (2-40). Default 10. */
  rays?: number;
  /** How far the rays reach (0.2-3). Default 1. */
  length?: number;
  /** 0 gives narrow, defined rays, 1 a soft veil of light. Default 0.5. */
  softness?: number;
  /** How much the rays curve on their way out (-1.5 to 1.5). 0 is straight. Default 0.25. */
  twist?: number;
  /** Brightness of the rays (0-2). Default 1. */
  intensity?: number;
  /** Size of the light itself (0-3). 0 hides it. Default 1. */
  glowSize?: number;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How much the rays towards the pointer brighten (0-2). 0 turns it off. Default 0.7. */
  follow?: number;
  /** Film grain (0-2). Default 0.3. */
  grain?: number;
  /** Cap on devicePixelRatio. The image is soft, so 1 is plenty. Default 1. */
  maxPixelRatio?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const DUSK_RAYS_DEFAULTS = {
  innerColor: "#FF8A3C",
  middleColor: "#F0447E",
  outerColor: "#5B35E8",
  glowColor: "#FFF3DF",
  background: "#0A0612",
  originX: 1,
  originY: 0,
  rays: 10,
  length: 1,
  softness: 0.5,
  twist: 0.25,
  intensity: 1,
  glowSize: 1,
  speed: 1,
  follow: 0.7,
  grain: 0.3,
  maxPixelRatio: 1,
  paused: false,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof DUSK_RAYS_DEFAULTS]: (typeof DUSK_RAYS_DEFAULTS)[K] extends string
    ? string
    : (typeof DUSK_RAYS_DEFAULTS)[K] extends boolean
      ? boolean
      : number;
};

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["background", "outerColor", "middleColor", "innerColor", "glowColor"] as const;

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
      console.warn(`DuskRays: invalid color "${input}" — falling back to "${fallback}".`);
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
uniform vec3  uColors[5];  // background, faint, middle, bright, light
uniform vec2  uOrigin;
uniform float uRays;
uniform float uLength;
uniform float uSoftness;
uniform float uTwist;
uniform float uIntensity;
uniform float uGlowSize;
uniform vec3  uPull;       // xy: direction from the light to the pointer, z: strength now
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
  float t = uTime * 0.16;

  vec2 o = p - uOrigin;
  float r = length(o);
  vec2 aim = o / max(r, 1e-4);
  float k = uTwist * r * 0.6;
  vec2 dir = mat2(cos(k), sin(k), -sin(k), cos(k)) * aim;

  // Broad beams, and finer rays inside them. Distance only shifts them slightly.
  float beams = noise(vec3(dir * uRays * 0.42, t + r * 0.18));
  float fine = noise(vec3(dir * uRays * 1.05 + 23.0, 1.4 * t - r * 0.12));
  float v = 0.5 + 0.72 * beams + 0.30 * fine;
  float ray = smoothstep(mix(0.42, 0.0, uSoftness), mix(0.92, 1.12, uSoftness), v);
  ray *= mix(1.0, ray, 1.0 - uSoftness);

  // Rays towards the pointer light up and reach further.
  float near = uPull.z * exp((dot(aim, uPull.xy) - 1.0) * 26.0);
  float reach = uLength * (0.62 + 0.30 * noise(vec3(dir * uRays * 0.3 + 51.0, 0.7 * t)) + 0.35 * near);
  // Tall, narrow sections get shorter rays, so they end before the copy.
  reach *= clamp(uResolution.x / uResolution.y, 0.65, 1.0);
  float fade = exp(-pow(r / max(reach, 0.05), 1.5));
  float light = ray * fade * (1.0 + 1.1 * near);

  // Colour: by direction, and always towards the faint colour far out.
  float hue = 0.72 + 0.75 * noise(vec3(dir * uRays * 0.22 + 71.0, 0.6 * t)) + 0.25 * fine - 0.42 * r / max(uLength, 0.05);
  vec3 tint = mix(uColors[1], uColors[2], smoothstep(0.10, 0.50, hue));
  tint = mix(tint, uColors[3], smoothstep(0.50, 0.92, hue));

  // Bright light pushes every colour towards white, so start from a deeper tint.
  tint = pow(tint, vec3(1.8));
  vec3 add = tint * light * 3.0;
  add += uColors[1] * 0.10 * fade;
  // Screen blending keeps bright rays from clipping.
  vec3 col = 1.0 - (1.0 - uColors[0]) * exp(-add * uIntensity);

  // The light itself, slightly ragged where rays leave it.
  float size = 0.30 * uGlowSize * (0.9 + 0.35 * ray);
  col = mix(col, uColors[4], uGlowSize > 0.0 ? exp(-pow(r / max(size, 1e-3), 1.7)) : 0.0);

  col += (hash12(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 5.7) - 0.5) * (0.10 * uGrain + 0.01);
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
  "uRays",
  "uLength",
  "uSoftness",
  "uTwist",
  "uIntensity",
  "uGlowSize",
  "uPull",
  "uGrain",
] as const;

class RayEngine {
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
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], DUSK_RAYS_DEFAULTS[k]));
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
    const ox = ((p.originX - 0.5) * this.cssW) / cssH;
    const oy = 0.5 - p.originY;
    const dx = this.pull.x - ox;
    const dy = this.pull.y - oy;
    const away = Math.max(1e-3, Math.hypot(dx, dy));
    gl.uniform2f(l("uOrigin"), ox, oy);
    gl.uniform1f(l("uRays"), Math.max(0.5, p.rays));
    gl.uniform1f(l("uLength"), Math.max(0.05, p.length));
    gl.uniform1f(l("uSoftness"), Math.min(1, Math.max(0, p.softness)));
    gl.uniform1f(l("uTwist"), p.twist);
    gl.uniform1f(l("uIntensity"), p.intensity);
    gl.uniform1f(l("uGlowSize"), Math.max(0, p.glowSize));
    gl.uniform3f(l("uPull"), dx / away, dy / away, p.follow * this.pull.presence);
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

export function DuskRays({ className, style, ...rest }: DuskRaysProps) {
  const resolved = { ...DUSK_RAYS_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RayEngine | null>(null);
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
    let engine: RayEngine;
    // Where the pointer is, in section heights from the middle, y up. Null when outside.
    let pointer: { x: number; y: number } | null = null;

    /** The brightened rays follow the pointer slowly, and fade when it leaves. */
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
      const next = new RayEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("DuskRays: WebGL2 unavailable, rendering nothing.", e);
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
        console.warn("DuskRays: could not restore the WebGL context.", e);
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
