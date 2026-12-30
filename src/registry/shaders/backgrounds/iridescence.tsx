"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * Iridescence: an animated WebGL2 background like a sheet of liquid film.
 *
 * Broad, soft folds slide over each other, smooth on one side and creased on
 * the other, and the colour shifts across every fold the way it does on a soap
 * bubble. Moving the pointer drags the surface along; a click twists it, and
 * it slowly unwinds. Modelled on the look of React Bits' Iridescence; the
 * shader and the code are our own.
 *
 * Each fold is a wave leaning to one side, so it rises slowly and drops
 * sharply. Three of them are stacked, each one bent by the one before. Their
 * sum picks a colour from a looping four-colour palette.
 *
 * One fullscreen pass. Props change live without recreating the WebGL
 * context. The loop idles off screen, `prefers-reduced-motion` holds a still
 * frame, and a lost context is rebuilt when the browser restores it.
 *
 *   <section className="relative isolate overflow-hidden bg-[#A9C8FC]">
 *     <Iridescence className="absolute inset-0 -z-10" />
 *     ...content...
 *   </section>
 */
export interface IridescenceProps {
  /** The four film colours, looped in order across the folds. Hex. */
  color1?: string;
  color2?: string;
  color3?: string;
  color4?: string;
  /** Overall animation speed. 0 freezes it. Default 1. */
  speed?: number;
  /** How fast the colours travel through the folds, in cycles per second at speed 1. Default 0.02. */
  cycle?: number;
  /** Size of the folds (higher = smaller, busier folds). Default 1. */
  scale?: number;
  /** How sharp the creases are (0 = soft waves, 1 = hard edges). Default 0.75. */
  crease?: number;
  /** How strongly the folds bend each other (0-2). Default 1. */
  bend?: number;
  /** Direction of the folds, in degrees. Default 0. */
  angle?: number;
  /** How many times the palette repeats across the folds. Default 1. */
  spread?: number;
  /** Strength of the pale light on the folds (0-1). Default 0.45. */
  sheen?: number;
  /** How far the pointer drags the surface along (0-1). 0 turns it off. Default 0.5. */
  stir?: number;
  /** Twist the surface where someone clicks. Default true. */
  swirl?: boolean;
  /** Film grain (0-2). Default 0. */
  grain?: number;
  /** Pause the animation. The last frame stays visible and the render loop goes idle. */
  paused?: boolean;
  /** Cap on devicePixelRatio. The image is soft, so 1 is plenty. Default 1. */
  maxPixelRatio?: number;
  className?: string;
  style?: CSSProperties;
}

export const IRIDESCENCE_DEFAULTS = {
  color1: "#9CC4FC",
  color2: "#7FE4FD",
  color3: "#A98BF9",
  color4: "#6C7CFA",
  speed: 1,
  cycle: 0.02,
  scale: 1,
  crease: 0.75,
  bend: 1,
  angle: 0,
  spread: 1,
  sheen: 0.45,
  stir: 0.5,
  swirl: true,
  grain: 0,
  paused: false,
  maxPixelRatio: 1,
} as const;

type ResolvedProps = {
  -readonly [K in keyof typeof IRIDESCENCE_DEFAULTS]: (typeof IRIDESCENCE_DEFAULTS)[K] extends string
    ? string
    : (typeof IRIDESCENCE_DEFAULTS)[K] extends boolean
      ? boolean
      : number;
};

// A single hidden tab frame after refocus would otherwise advance the
// animation by the whole hidden duration.
const MAX_FRAME_DT = 0.1;

const COLOR_KEYS = ["color1", "color2", "color3", "color4"] as const;

/** Pointer strokes and click twists the shader can hold at once. */
const MAX_STROKES = 14;
const MAX_TWISTS = 4;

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
      console.warn(`Iridescence: invalid color "${input}" — falling back to "${fallback}".`);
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
uniform float uCycle;      // palette phase, already × time
uniform float uScale;
uniform float uCrease;
uniform float uBend;
uniform float uAngle;
uniform float uSpread;
uniform float uSheen;
uniform float uGrain;
uniform vec3  uPalette[4];
uniform vec4  uStrokes[${MAX_STROKES}]; // xy: place, zw: pull. In section heights from the middle
uniform vec3  uTwists[${MAX_TWISTS}];   // xy: place, z: angle

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// A wave from -1 to 1 that leans: a plain sine at k = 0, and towards k = 1 a
// long slope ending in a sharp drop.
float fold(float x, float k) {
  return atan(k * sin(x), 1.0 - k * cos(x)) / asin(k);
}

// The four colours as a closed loop, x in any range.
vec3 palette(float x) {
  x = fract(x) * 4.0;
  int i = int(floor(x));
  return mix(uPalette[i], uPalette[(i + 1) % 4], smoothstep(0.0, 1.0, fract(x)));
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;

  // The pointer drags the surface: look up where this spot was pulled from.
  vec2 pull = vec2(0.0);
  for (int i = 0; i < ${MAX_STROKES}; i++) {
    vec2 d = p - uStrokes[i].xy;
    pull += uStrokes[i].zw * exp(-dot(d, d) / 0.035);
  }
  p -= pull;
  for (int i = 0; i < ${MAX_TWISTS}; i++) {
    vec2 d = p - uTwists[i].xy;
    float a = uTwists[i].z * exp(-dot(d, d) / 0.05);
    p = uTwists[i].xy + mat2(cos(a), -sin(a), sin(a), cos(a)) * d;
  }

  float ca = cos(uAngle), sa = sin(uAngle);
  p = mat2(ca, -sa, sa, ca) * p * uScale;
  float t = uTime * 0.22;

  // Slow, broad currents, so no fold runs in a straight line.
  p += uBend * 0.32 * vec2(sin(1.7 * p.y + t), cos(1.3 * p.x - 0.8 * t));
  p += uBend * 0.16 * vec2(sin(2.9 * p.y - 0.7 * t + p.x), sin(2.3 * p.x + 0.9 * t));

  // A crease is sharp in some places and melts away in others.
  float k = 1.0 - pow(1.0 - clamp(uCrease, 0.0, 1.0), 2.0);
  float k1 = clamp(k * (0.80 + 0.20 * sin(2.3 * p.x - 1.7 * p.y + 0.6 * t)), 0.02, 0.985);
  float k2 = clamp(k * (0.76 + 0.24 * sin(1.9 * p.y + 2.1 * p.x - 0.5 * t)), 0.02, 0.985);

  // Three folds, each bent by the one before. The drop of a fold runs through
  // most of the palette in a few pixels, which draws the thin bright ribbons.
  float a = fold(dot(p, vec2(3.4, 4.3)) + 0.8 * t, k1);
  float b = fold(dot(p, vec2(-2.7, 4.1)) + uBend * 1.1 * a - 0.6 * t + 2.0, k2);
  float c = fold(dot(p, vec2(4.6, -1.3)) + uBend * 1.2 * b + 0.5 * t + 4.0, k1);

  float film = 0.24 * a + 0.27 * b + 0.17 * c + 0.08 * sin(p.x - p.y + t);
  vec3 col = palette(film * uSpread - uCycle + 0.12);

  // Pale light where the folds face up.
  float light = smoothstep(-0.35, 1.0, 0.55 * b - 0.45 * a + 0.4 * c);
  col = mix(col, vec3(1.0), light * uSheen);

  // At least enough noise to hide banding in the gradients.
  col += (hash12(gl_FragCoord.xy) - 0.5) * (0.11 * uGrain + 0.006);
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
  "uCycle",
  "uScale",
  "uCrease",
  "uBend",
  "uAngle",
  "uSpread",
  "uSheen",
  "uGrain",
  "uPalette",
  "uStrokes",
  "uTwists",
] as const;

class FilmEngine {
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
  /** Written by the pointer tracking, read on every frame. */
  strokes = new Float32Array(MAX_STROKES * 4);
  twists = new Float32Array(MAX_TWISTS * 3);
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
      for (const k of COLOR_KEYS) this.colors.set(k, parseHexColor(p[k], IRIDESCENCE_DEFAULTS[k]));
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

  renderFrame(time: number, cycle: number) {
    const gl = this.gl;
    if (this.w === 0 || this.h === 0) return;
    const p = this.props;
    const l = (n: (typeof UNIFORMS)[number]) => this.loc.get(n) ?? null;

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.prog);
    gl.uniform2f(l("uResolution"), this.w, this.h);
    gl.uniform1f(l("uTime"), time);
    gl.uniform1f(l("uCycle"), cycle);
    gl.uniform1f(l("uScale"), p.scale);
    gl.uniform1f(l("uCrease"), p.crease);
    gl.uniform1f(l("uBend"), p.bend);
    gl.uniform1f(l("uAngle"), (p.angle * Math.PI) / 180);
    gl.uniform1f(l("uSpread"), p.spread);
    gl.uniform1f(l("uSheen"), p.sheen);
    gl.uniform1f(l("uGrain"), p.grain);
    gl.uniform3fv(l("uPalette"), this.palette);
    gl.uniform4fv(l("uStrokes"), this.strokes);
    gl.uniform3fv(l("uTwists"), this.twists);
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
/* Pointer                                                             */
/* ------------------------------------------------------------------ */

type Stroke = { x: number; y: number; goalX: number; goalY: number; dx: number; dy: number };

/** Remembers where the surface was dragged and twisted, and lets it relax. */
class Stirring {
  private strokes: Stroke[] = [];
  private twists: { x: number; y: number; age: number }[] = [];
  private from: { x: number; y: number } | null = null;

  /** Section heights from the middle, y up, as in the shader. Null when outside. */
  private place(canvas: HTMLCanvasElement, e: MouseEvent) {
    const r = canvas.getBoundingClientRect();
    if (!r.height || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return null;
    return { x: (e.clientX - r.left - r.width / 2) / r.height, y: (r.top + r.height / 2 - e.clientY) / r.height };
  }

  move(canvas: HTMLCanvasElement, e: PointerEvent, strength: number) {
    const at = e.pointerType === "touch" ? null : this.place(canvas, e);
    const from = this.from;
    this.from = at;
    if (!at || !from || strength <= 0) return;
    // Nearby movement adds to the same stroke; further along starts a new one.
    let stroke = this.strokes.find((s) => Math.hypot(s.x - at.x, s.y - at.y) < 0.1);
    if (!stroke) {
      stroke = { ...at, goalX: 0, goalY: 0, dx: 0, dy: 0 };
      if (this.strokes.length >= MAX_STROKES) {
        // Drop the faintest, so nothing visible jumps.
        const size = (s: Stroke) => Math.hypot(s.dx, s.dy) + Math.hypot(s.goalX, s.goalY);
        this.strokes.sort((a, b) => size(b) - size(a)).pop();
      }
      this.strokes.push(stroke);
    }
    const x = stroke.goalX + (at.x - from.x) * strength;
    const y = stroke.goalY + (at.y - from.y) * strength;
    const soft = 1 / (1 + Math.hypot(x, y) / 0.18); // never tears, however fast the pointer
    stroke.goalX = x * soft;
    stroke.goalY = y * soft;
  }

  twist(canvas: HTMLCanvasElement, e: MouseEvent) {
    const at = this.place(canvas, e);
    if (at) this.twists = [...this.twists.slice(1 - MAX_TWISTS), { ...at, age: 0 }];
  }

  /** Moves everything on by `dt` seconds and writes it for the shader. */
  step(dt: number, strokes: Float32Array, twists: Float32Array) {
    const follow = 1 - Math.exp(-dt / 0.12);
    const relax = Math.exp(-dt / 0.9);
    strokes.fill(0);
    this.strokes = this.strokes.filter((s, i) => {
      s.goalX *= relax;
      s.goalY *= relax;
      s.dx += (s.goalX - s.dx) * follow;
      s.dy += (s.goalY - s.dy) * follow;
      strokes.set([s.x, s.y, s.dx, s.dy], i * 4);
      return Math.hypot(s.dx, s.dy) + Math.hypot(s.goalX, s.goalY) > 0.0005;
    });
    twists.fill(0);
    this.twists = this.twists.filter((w, i) => {
      w.age += dt;
      twists.set([w.x, w.y, 2.6 * (1 - Math.exp(-w.age / 0.25)) * Math.exp(-w.age / 1.1)], i * 3);
      return w.age < 8;
    });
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

export function Iridescence({ className, style, ...rest }: IridescenceProps) {
  const resolved = { ...IRIDESCENCE_DEFAULTS } as ResolvedProps;
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) (resolved as Record<string, unknown>)[k] = v;
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<FilmEngine | null>(null);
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
    let cycle = 0;
    let onScreen = true;
    let lost = false;
    let engine: FilmEngine;
    const stirring = new Stirring();

    const frame = (now: number) => {
      const p = propsRef.current;
      const idle = p.paused || reducedMotionRef.current || !onScreen;
      if (last === null) last = now;
      const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
      last = now;

      if (!idle) {
        time += dt * p.speed;
        cycle += dt * p.speed * p.cycle;
        stirring.step(dt, engine.strokes, engine.twists);
      }

      if (!idle || dirtyRef.current) {
        engine.renderFrame(time, cycle);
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
      const next = new FilmEngine(canvas, propsRef.current);
      engineRef.current = next;
      return next;
    };

    try {
      engine = createEngine();
    } catch (e) {
      console.warn("Iridescence: WebGL2 unavailable, rendering nothing.", e);
      return;
    }
    kickRef.current = kick;

    const paintNow = () => {
      if (lost) return;
      engine.renderFrame(time, cycle);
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
      if (!still()) stirring.move(canvas, e, propsRef.current.stir);
    };
    const onClick = (e: MouseEvent) => {
      // A click from the keyboard has no place on the surface.
      if (!still() && e.detail > 0 && propsRef.current.swirl) stirring.twist(canvas, e);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("click", onClick);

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
        console.warn("Iridescence: could not restore the WebGL context.", e);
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
      style={{ display: "block", width: "100%", height: "100%", ...style }}
    />
  );
}
