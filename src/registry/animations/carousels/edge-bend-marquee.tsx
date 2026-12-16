"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export type EdgeBendItem = {
  /** Image URL. From another domain, that domain must allow CORS or the row shows flat. */
  src: string;
  alt: string;
  /** Makes the card a link. */
  href?: string;
};

type EdgeBendMarqueeProps = Omit<React.ComponentProps<"section">, "children"> & {
  /** The images, in order. Each card takes its image's own proportions. */
  items: EdgeBendItem[];
  /** Drift speed, in px per second. */
  speed?: number;
  direction?: "left" | "right";
  /** Glide to a stop while a mouse is over the row. */
  pauseOnHover?: boolean;
  /** How long the row takes to change speed (pausing, resuming, starting), in ms. 0 is instant. */
  smoothing?: number;
  /** How much taller a card gets past the edge, as a fraction. 0 is flat, negative pinches. */
  bend?: number;
  /** How far inside each edge the bend starts, in px, from 768px of width. */
  bendWidth?: number;
  /** Same, below 768px. */
  mobileBendWidth?: number;
  /** Red/blue split inside the bend, in px. */
  colorSplit?: number;
  /** Slide the cards in the first time the row is seen. */
  entrance?: boolean;
  /** Entrance time per card, in ms. */
  entranceDuration?: number;
  /** Delay between cards, in ms. */
  entranceStagger?: number;
  /** Entrance easing: a CSS keyword or cubic-bezier(). */
  entranceEase?: string;
  /** Card height in px, from 768px of width. */
  height?: number;
  /** Card height in px, below 768px. */
  mobileHeight?: number;
  /** Space between cards in px, from 768px of width. */
  gap?: number;
  /** Space between cards in px, below 768px. */
  mobileGap?: number;
  /** Corner radius, in px. */
  radius?: number;
  /** Accessible name for the row. */
  label?: string;
};

/**
 * loading: waiting for the images. gl: drawn bent on the canvas, with the real
 * (invisible) cards on top for links and alt text. flat: the cards themselves
 * move, unbent, because WebGL or an image wasn't available.
 */
type Mode = "loading" | "gl" | "flat";

const COMPACT = 768;
/** Extra canvas above and below the row, so the entrance rise isn't clipped. */
const BLEED = 48;
/** How far below its place a card starts, in px. */
const RISE = 36;
/** Columns per card. Enough that the curve looks smooth. */
const SEGMENTS = 128;

/**
 * Edge bend marquee: an endless row of images that drifts sideways and
 * stretches vertically as it crosses the left and right edges, as if it
 * rolled over them. Recreated from the twohands.studio hero.
 *
 * How it works: a normal row of cards is laid out in the DOM, and one
 * animation loop moves it. A transparent WebGL canvas draws the same cards in
 * the same places, each as 128 thin columns so it can curve near the edges.
 * The real cards stay on top, invisible, so links, focus and alt text work.
 *
 * Reduced motion: no drift, entrance or bend; the row is a still, scrollable
 * strip with one copy of the cards.
 */
export function EdgeBendMarquee({
  items,
  speed = 90,
  direction = "left",
  pauseOnHover = true,
  smoothing = 600,
  bend = 0.11,
  bendWidth = 60,
  mobileBendWidth = 20,
  colorSplit = 0,
  entrance = true,
  entranceDuration = 1800,
  entranceStagger = 90,
  entranceEase = "cubic-bezier(0.215, 0.61, 0.355, 1)",
  height = 463,
  mobileHeight = 299,
  gap = 40,
  mobileGap = 20,
  radius = 4,
  label = "Selected work",
  className,
  style,
  ...props
}: EdgeBendMarqueeProps) {
  const rootRef = React.useRef<HTMLElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const trackRef = React.useRef<HTMLUListElement>(null);
  const reduced = useReducedMotion();
  const [mode, setMode] = React.useState<Mode>("loading");
  // Images load with CORS so WebGL can read them; if one is refused, all reload without it.
  const [cors, setCors] = React.useState(true);
  const [aspects, setAspects] = React.useState<number[]>([]);
  const [copies, setCopies] = React.useState(1);

  // The loop reads the latest props from here, so changing one never restarts it.
  const options = {
    speed: direction === "right" ? -speed : speed,
    pauseOnHover,
    smoothing,
    bend,
    bendWidth,
    mobileBendWidth,
    colorSplit,
    entrance,
    entranceDuration,
    entranceStagger,
    entranceEase,
    height,
    mobileHeight,
    gap,
    mobileGap,
    radius,
  };
  const optionsRef = React.useRef(options);
  React.useEffect(() => {
    optionsRef.current = options;
  });

  const sources = items.map((item) => item.src).join("\n");

  React.useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const track = trackRef.current;
    if (!root || !canvas || !track || !sources || reduced) return;

    const count = sources.split("\n").length;
    const images = Array.from(track.querySelectorAll("img")).slice(0, count);
    let disposed = false;
    let stop: (() => void) | undefined;

    Promise.all(images.map(loadImage)).then((loaded) => {
      if (disposed) return;
      if (cors && loaded.includes(false)) {
        setCors(false);
        return;
      }
      const ratios = images.map((img) => (img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1.5));
      let renderer: Renderer | null = null;
      if (cors) {
        try {
          renderer = createRenderer(canvas, images);
        } catch {
          renderer = null; // No WebGL2, or an image it can't use: stay flat.
        }
      }
      setAspects(ratios);
      setMode(renderer ? "gl" : "flat");
      stop = run({
        root,
        canvas,
        track,
        ratios,
        renderer,
        options: optionsRef,
        onCopies: setCopies,
        onLost: () => setMode("flat"),
      });
    });

    return () => {
      disposed = true;
      stop?.();
    };
  }, [sources, cors, reduced]);

  if (items.length === 0) return null;

  const total = reduced ? 1 : copies;
  // The still row never uses WebGL, so it doesn't need CORS either.
  const crossOrigin = cors && !reduced;
  return (
    <section
      ref={rootRef}
      aria-label={label}
      data-ebm={reduced ? "still" : mode}
      // A scroll area needs a tab stop so the keyboard can scroll it.
      tabIndex={reduced ? 0 : undefined}
      className={cn(
        "@container relative w-full min-w-0 overflow-x-clip motion-reduce:overflow-x-auto",
        className
      )}
      style={
        {
          "--ebm-h-lg": `${height}px`,
          "--ebm-h-sm": `${mobileHeight}px`,
          "--ebm-gap-lg": `${gap}px`,
          "--ebm-gap-sm": `${mobileGap}px`,
          "--ebm-radius": `${radius}px`,
          "--ebm-bend": Math.max(bend, 0) / 2,
          ...style,
        } as React.CSSProperties
      }
      {...props}
    >
      {/* React hoists and dedupes this, so many rows share one copy. */}
      <style href="edge-bend-marquee" precedence="default">
        {`[data-ebm=loading] [data-ebm-img],[data-ebm=gl] [data-ebm-img]{opacity:0}
@media (scripting:none),(prefers-reduced-motion:reduce){[data-ebm] [data-ebm-img]{opacity:1}}
[data-ebm-card][data-focused]{outline:2px solid #fff;outline-offset:-2px;box-shadow:inset 0 0 0 4px #000}`}
      </style>
      <canvas
        ref={canvasRef}
        aria-hidden
        className="pointer-events-none absolute left-0 w-full motion-reduce:hidden"
        style={{ top: -BLEED, height: `calc(100% + ${BLEED * 2}px)` }}
      />
      <ul
        ref={trackRef}
        className={cn(
          "relative m-0 flex w-max list-none p-0",
          "[--ebm-gap:var(--ebm-gap-sm)] [--ebm-h:var(--ebm-h-sm)] @min-[768px]:[--ebm-gap:var(--ebm-gap-lg)] @min-[768px]:[--ebm-h:var(--ebm-h-lg)]",
          // Room for the stretched edges, so they don't overlap what's above or below.
          "py-[calc(var(--ebm-h)*var(--ebm-bend))]"
        )}
      >
        {Array.from({ length: total }, (_, copy) =>
          items.map((item, i) => {
            // A plain <img> keeps the file portable and is also the WebGL texture.
            const image = (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={crossOrigin ? "cors" : "plain"}
                src={item.src}
                alt={copy > 0 ? "" : item.alt}
                crossOrigin={crossOrigin ? "anonymous" : undefined}
                decoding="async"
                draggable={false}
                data-ebm-img
                className={cn(
                  "block h-full max-w-none rounded-[inherit] object-cover select-none",
                  aspects[i] ? "w-full" : "w-auto"
                )}
              />
            );
            return (
              <li
                key={`${copy}-${i}`}
                data-ebm-card
                aria-hidden={copy > 0 || undefined}
                className="relative mr-(--ebm-gap) h-(--ebm-h) shrink-0 rounded-(--ebm-radius)"
                style={{ width: aspects[i] ? `calc(var(--ebm-h) * ${aspects[i]})` : undefined }}
              >
                {item.href ? (
                  <a
                    href={item.href}
                    tabIndex={copy > 0 ? -1 : undefined}
                    draggable={false}
                    className="block h-full rounded-[inherit] outline-none"
                  >
                    {image}
                  </a>
                ) : (
                  image
                )}
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function useReducedMotion() {
  return React.useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(REDUCED_QUERY);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(REDUCED_QUERY).matches,
    () => false
  );
}

/** Resolves true once the image is ready to draw, false if it failed. */
async function loadImage(img: HTMLImageElement) {
  if (!img.complete) {
    await new Promise<void>((resolve) => {
      img.addEventListener("load", () => resolve(), { once: true });
      img.addEventListener("error", () => resolve(), { once: true });
    });
  }
  if (!img.naturalWidth) return false;
  // Decode off the main thread first, so uploading it doesn't cause a hitch.
  await img.decode().catch(() => {});
  return true;
}

/* ------------------------------------------------------------------ */
/* Animation loop: moves the cards, then draws them                    */
/* ------------------------------------------------------------------ */

type Options = {
  /** Signed: positive drifts left. */
  speed: number;
  pauseOnHover: boolean;
  smoothing: number;
  bend: number;
  bendWidth: number;
  mobileBendWidth: number;
  colorSplit: number;
  entrance: boolean;
  entranceDuration: number;
  entranceStagger: number;
  entranceEase: string;
  height: number;
  mobileHeight: number;
  gap: number;
  mobileGap: number;
  radius: number;
};

type RunConfig = {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  track: HTMLUListElement;
  ratios: number[];
  renderer: Renderer | null;
  options: React.RefObject<Options>;
  onCopies: (copies: number) => void;
  onLost: () => void;
};

const mod = (n: number, m: number) => ((n % m) + m) % m;

function run({ root, canvas, track, ratios, renderer, options, onCopies, onLost }: RunConfig) {
  const count = ratios.length;
  let viewWidth = root.clientWidth;
  let frame = 0;
  let last = 0;
  let visible = false;
  let started = false;
  let elapsed = 0; // ms since the entrance began
  let offset = Number.NaN; // px the row has travelled
  let setWidth = 0;
  let copies = 0;
  let hovered = false;
  let focused = -1;
  let glide = 0; // px left to travel to bring a focused card into view
  // Speed passes through two low-pass steps, so it eases both in and out.
  let drive = 0;
  let velocity = 0;
  let moved = false; // cards carry entrance styles that need clearing
  let easeKey = "";
  let ease = (t: number) => t;

  function layout() {
    const o = options.current;
    const compact = viewWidth < COMPACT;
    const height = compact ? o.mobileHeight : o.height;
    const gap = compact ? o.mobileGap : o.gap;
    const widths = ratios.map((ratio) => ratio * height);
    const starts: number[] = [];
    let x = 0;
    for (const width of widths) {
      starts.push(x);
      x += width + gap;
    }
    // Keep the same card in view when a resize changes the row's length.
    if (setWidth && x !== setWidth) offset *= x / setWidth;
    setWidth = x;
    // The first card starts a little outside the left edge.
    if (Number.isNaN(offset)) offset = viewWidth * 0.14;
    const needed = Math.ceil(viewWidth / setWidth) + 1;
    if (needed !== copies) {
      copies = needed;
      onCopies(needed);
    }
    return { height, gap, widths, starts, bendWidth: compact ? o.mobileBendWidth : o.bendWidth };
  }

  function draw() {
    const o = options.current;
    const { height, gap, widths, starts, bendWidth } = layout();
    const shift = mod(offset, setWidth);
    track.style.transform = `translate3d(${-shift}px,0,0)`;

    if (o.entranceEase !== easeKey) {
      easeKey = o.entranceEase;
      ease = parseEase(easeKey);
    }
    const slots = copies * count;
    const entering = o.entrance && elapsed < o.entranceDuration + o.entranceStagger * slots;
    // Cards arrive from the side the row drifts away from, nearest the far edge first.
    const fromRight = o.speed >= 0;
    const firstSlot = Math.floor(offset / setWidth) * count;
    let lastVisible = 0;
    for (let slot = 0; slot < slots; slot++) {
      if (starts[slot % count] + Math.floor(slot / count) * setWidth - shift < viewWidth) lastVisible = slot;
    }

    const cards: DrawCard[] = [];
    for (let slot = 0; slot < slots; slot++) {
      const index = slot % count;
      let x = starts[index] + Math.floor(slot / count) * setWidth - shift;
      let y = 0;
      let alpha = 1;
      if (entering) {
        const rank = fromRight ? firstSlot + slot : lastVisible - slot;
        const time = (elapsed - Math.max(rank, 0) * o.entranceStagger) / Math.max(o.entranceDuration, 1);
        const progress = rank < 0 ? 1 : Math.min(Math.max(time, 0), 1);
        const left = 1 - ease(progress);
        const dx = left * (viewWidth * 0.72 + Math.max(rank, 0) * gap) * (fromRight ? 1 : -1);
        x += dx;
        y = left * RISE;
        alpha = Math.min(progress / 0.3, 1);
        const card = track.children[slot] as HTMLElement | undefined;
        if (card) {
          card.style.transform = `translate3d(${dx}px,${y}px,0)`;
          card.style.opacity = String(alpha);
        }
      }
      if (alpha > 0 && x < viewWidth && x + widths[index] > 0) {
        cards.push({ index, x, y, width: widths[index], alpha });
      }
    }
    if (moved && !entering) {
      for (const card of Array.from(track.children) as HTMLElement[]) {
        card.style.transform = "";
        card.style.opacity = "";
      }
    }
    moved = entering;

    renderer?.draw(cards, {
      width: viewWidth,
      canvasHeight: canvas.clientHeight,
      height,
      bend: o.bend,
      bendWidth,
      colorSplit: o.colorSplit,
      radius: o.radius,
    });
  }

  function tick(now: number) {
    frame = 0;
    if (!visible) return;
    const o = options.current;
    // Real elapsed time, so the pace is the same at 60 and 120 fps. Capped so a stall doesn't jump.
    const ms = last ? Math.min(now - last, 100) : 0;
    last = now;
    elapsed += ms;

    const paused = focused >= 0 || (hovered && o.pauseOnHover);
    const target = paused ? 0 : o.speed;
    // Two steps at this rate cover about 95% of the change in `smoothing` ms.
    const follow = o.smoothing > 0 ? 1 - Math.exp((-4.7 * ms) / o.smoothing) : 1;
    drive += (target - drive) * follow;
    velocity += (drive - velocity) * follow;
    // During the entrance the drift builds up with the cards.
    const ramp = o.entrance ? Math.min(elapsed / Math.max(o.entranceDuration * 0.85, 1), 1) : 1;
    offset += (velocity * ramp * ms) / 1000;

    if (glide) {
      const step = Math.abs(glide) < 0.5 ? glide : glide * follow;
      offset += step;
      glide -= step;
    }

    draw();
    frame = requestAnimationFrame(tick);
  }

  function play() {
    if (!visible || frame) return;
    if (!started) {
      started = true;
      elapsed = 0;
    }
    last = 0;
    frame = requestAnimationFrame(tick);
  }

  function resize() {
    viewWidth = root.clientWidth;
    if (!viewWidth) return;
    renderer?.resize(canvas.clientWidth, canvas.clientHeight);
    draw(); // Resizing clears the canvas, so redraw before the next paint.
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(root);
  // The canvas only draws while the row is on screen.
  const viewObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) play();
    else {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  });
  viewObserver.observe(root);

  const events = new AbortController();
  const { signal } = events;
  // Mouse only: a tap would leave the row paused on a touch screen.
  root.addEventListener("pointerenter", (e) => void (hovered = e.pointerType === "mouse"), { signal });
  root.addEventListener("pointerleave", () => void (hovered = false), { signal });

  // The focused link may be off screen, so mark every copy of its card and glide the nearest one in.
  function setFocus(index: number) {
    focused = index;
    glide = 0;
    (Array.from(track.children) as HTMLElement[]).forEach((card, slot) => {
      card.toggleAttribute("data-focused", index >= 0 && slot % count === index);
    });
    if (index < 0) return;
    const { widths, starts } = layout();
    const centre = starts[index] + widths[index] / 2 - offset - viewWidth / 2;
    const nearest = mod(centre + setWidth / 2, setWidth) - setWidth / 2;
    if (Math.abs(nearest) + widths[index] / 2 > viewWidth / 2) glide = nearest;
  }
  root.addEventListener(
    "focusin",
    (e) => {
      const link = e.target as HTMLElement;
      const card = link.closest("[data-ebm-card]");
      if (!card || !link.matches(":focus-visible")) return;
      setFocus(Array.from(track.children).indexOf(card) % count);
    },
    { signal }
  );
  root.addEventListener("focusout", () => setFocus(-1), { signal });

  canvas.addEventListener(
    "webglcontextlost",
    () => {
      renderer = null;
      onLost();
    },
    { signal }
  );

  return () => {
    cancelAnimationFrame(frame);
    resizeObserver.disconnect();
    viewObserver.disconnect();
    events.abort();
    renderer?.dispose();
    track.style.transform = "";
    for (const card of Array.from(track.children) as HTMLElement[]) {
      card.style.transform = "";
      card.style.opacity = "";
      card.removeAttribute("data-focused");
    }
  };
}

/** Turns a CSS easing into a function. Unknown values fall back to linear. */
function parseEase(value: string): (t: number) => number {
  const keywords: Record<string, number[]> = {
    ease: [0.25, 0.1, 0.25, 1],
    "ease-in": [0.42, 0, 1, 1],
    "ease-out": [0, 0, 0.58, 1],
    "ease-in-out": [0.42, 0, 0.58, 1],
  };
  const points = keywords[value.trim()] ?? value.match(/cubic-bezier\(([^)]+)\)/)?.[1].split(",").map(Number);
  if (!points || points.length !== 4 || points.some(Number.isNaN)) return (t) => t;
  const [x1, y1, x2, y2] = points;
  const curve = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (t) => {
    if (t <= 0 || t >= 1) return t <= 0 ? 0 : 1;
    // Bisect for the curve position whose x is t; 24 halvings is well below a pixel.
    let low = 0;
    let high = 1;
    for (let i = 0; i < 24; i++) {
      const s = (low + high) / 2;
      if (curve(x1, x2, s) < t) low = s;
      else high = s;
    }
    return curve(y1, y2, (low + high) / 2);
  };
}

/* ------------------------------------------------------------------ */
/* WebGL: one strip of columns, drawn once per visible card            */
/* ------------------------------------------------------------------ */

type DrawCard = { index: number; x: number; y: number; width: number; alpha: number };

type DrawSettings = {
  width: number;
  canvasHeight: number;
  height: number;
  bend: number;
  bendWidth: number;
  colorSplit: number;
  radius: number;
};

type Renderer = {
  resize: (width: number, height: number) => void;
  draw: (cards: DrawCard[], settings: DrawSettings) => void;
  dispose: () => void;
};

const VERT = `#version 300 es
layout(location = 0) in vec2 corner; // 0..1 across and down the card
uniform vec2 uView;   // canvas size, px
uniform vec4 uCard;   // left, centre y, width, height, px
uniform float uBend;
uniform float uBendWidth;
out vec2 vUv;
out float vEdge;
void main() {
  vUv = corner;
  float x = uCard.x + corner.x * uCard.z;
  // 0 at bendWidth inside the edge, 0.5 on the edge, 1 at bendWidth outside it.
  float inside = min(x, uView.x - x);
  float t = clamp((uBendWidth - inside) / max(uBendWidth * 2.0, 1.0), 0.0, 1.0);
  vEdge = t * t * (3.0 - 2.0 * t);
  // Stretch about the card's middle, so top and bottom curve equally.
  float y = uCard.y + (corner.y - 0.5) * uCard.w * (1.0 + uBend * vEdge);
  gl_Position = vec4(x / uView.x * 2.0 - 1.0, 1.0 - y / uView.y * 2.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform vec2 uSize;   // card size, px
uniform float uRadius;
uniform float uSplit; // px
uniform float uAlpha;
in vec2 vUv;
in float vEdge;
out vec4 color;
void main() {
  // The small negative bias keeps screenshots' text crisp.
  vec4 c = texture(uImage, vUv, -0.5);
  if (uSplit > 0.0) {
    vec2 d = vec2(0.0, uSplit * vEdge / uSize.y);
    c.r = texture(uImage, vUv + d, -0.5).r;
    c.b = texture(uImage, vUv - d, -0.5).b;
  }
  // Distance to the rounded corner's edge, negative inside.
  vec2 q = abs(vUv - 0.5) * uSize - (uSize * 0.5 - uRadius);
  float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
  float aa = max(fwidth(dist), 0.0001);
  float mask = 1.0 - smoothstep(-aa, 0.0, dist);
  // A faint 1px outline, so a white screenshot holds its edge on a light page.
  c.rgb *= 1.0 - 0.05 * smoothstep(-1.5, -0.5, dist);
  color = c * mask * uAlpha;
}`;

const UNIFORMS = ["uView", "uCard", "uBend", "uBendWidth", "uSize", "uRadius", "uSplit", "uAlpha"] as const;

/** Throws if WebGL2 is missing or the browser won't let it read an image. */
function createRenderer(canvas: HTMLCanvasElement, images: HTMLImageElement[]): Renderer {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, depth: false });
  if (!gl) throw new Error("WebGL2 not supported");

  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERT],
    [gl.FRAGMENT_SHADER, FRAG],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Shader error: ${gl.getProgramInfoLog(program)}`);
  }
  gl.useProgram(program);
  const at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])) as Record<
    (typeof UNIFORMS)[number],
    WebGLUniformLocation | null
  >;

  const corners = new Float32Array((SEGMENTS + 1) * 4);
  for (let i = 0; i <= SEGMENTS; i++) corners.set([i / SEGMENTS, 0, i / SEGMENTS, 1], i * 4);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  const textures: WebGLTexture[] = [];
  const dispose = () => {
    textures.forEach((texture) => gl.deleteTexture(texture));
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  };
  try {
    for (const image of images) {
      const texture = gl.createTexture();
      textures.push(texture);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    if (gl.getError() !== gl.NO_ERROR) throw new Error("Couldn't upload the images");
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    resize(width, height) {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    draw(cards, s) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(at.uView, s.width, s.canvasHeight);
      gl.uniform1f(at.uBend, s.bend);
      gl.uniform1f(at.uBendWidth, s.bendWidth);
      gl.uniform1f(at.uSplit, s.colorSplit);
      for (const card of cards) {
        gl.bindTexture(gl.TEXTURE_2D, textures[card.index]);
        gl.uniform4f(at.uCard, card.x, s.canvasHeight / 2 + card.y, card.width, s.height);
        gl.uniform2f(at.uSize, card.width, s.height);
        gl.uniform1f(at.uRadius, Math.min(s.radius, card.width / 2, s.height / 2));
        gl.uniform1f(at.uAlpha, card.alpha);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, (SEGMENTS + 1) * 2);
      }
    },
    dispose,
  };
}
