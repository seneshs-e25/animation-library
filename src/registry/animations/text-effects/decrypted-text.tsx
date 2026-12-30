"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

const CHARSETS = {
  letters: "ABCDEFGHJKLMNPQRSTUVXYZabcdeghknopqrsuvxyz#%&*+?",
  hex: "0123456789ABCDEF",
  binary: "01",
  blocks: "█▓▒░",
  symbols: "!<>-_/[]=+*^?#",
};

type DecryptedTextProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** The words, as a plain string. */
  children: string;
  /**
   * How letters decode. "scramble" swaps characters in place, "flip" rolls
   * each one in like a split-flap board, "fade" keeps them faint until they
   * resolve.
   */
  effect?: "scramble" | "flip" | "fade";
  /**
   * What plays it. All but "hover" start encrypted. "view-hover" decodes on
   * entering the screen and reacts to the pointer afterwards.
   */
  trigger?: "view" | "hover" | "view-hover" | "click";
  /** Order the letters resolve in, or "together" for all at the same moment. */
  order?: "left" | "right" | "center" | "random" | "together";
  /** Milliseconds between character changes, and between one letter resolving and the next. */
  step?: number;
  /** Milliseconds of scrambling with `order="together"`, and after the pointer moves off a letter. */
  linger?: number;
  /** On hover, scramble only letters within this many px of the pointer. 0 replays the whole line. */
  reach?: number;
  /** With `trigger="click"`, a second click encrypts the text again. */
  toggle?: boolean;
  /** Encrypt and decrypt again and again while on screen. */
  loop?: boolean;
  /** Milliseconds the readable text holds before a loop encrypts it. */
  loopDelay?: number;
  /** Colour of a letter while it's scrambled; it eases back to the text colour. Unset, the text colour. */
  scrambleColor?: string;
  /** A named set ("letters", "hex", "binary", "blocks", "symbols"), "original" for the text's own letters, or your own characters. */
  charset?: string;
};

type Cell = {
  char: string;
  face: HTMLElement;
  mask: HTMLElement;
  width: number;
  /** Decrypted, leaving the pointer aside. */
  open: boolean;
  /** When `open` flips to the run's target; Infinity when nothing is due. */
  due: number;
  /** When the heat left by the pointer runs out. */
  coolAt: number;
  showing: "face" | "cipher" | "landing";
};

/**
 * Decrypted text: a line that starts as cycling cipher characters and resolves
 * into readable text one letter at a time, then scrambles again around the
 * pointer. Modelled on the behaviour of React Bits' Decrypted Text; the code
 * is our own.
 *
 * How it works:
 * - Each letter keeps its real character in place and shows the cipher on top,
 *   squeezed to fit, so the line never shifts or re-wraps.
 * - One frame loop does work every `step` ms, writes straight to the DOM and
 *   stops when nothing is changing. React renders the letters once.
 * - Screen readers get the plain string; the letters are hidden from them.
 * - With `trigger="click"` it's a real button for the keyboard too.
 *
 * Reduced motion, or no JavaScript: the text is simply there, readable.
 */
export function DecryptedText({
  children,
  effect = "scramble",
  trigger = "view-hover",
  order = "left",
  step = 60,
  linger = 600,
  reach = 100,
  toggle = false,
  loop = false,
  loopDelay = 2000,
  scrambleColor,
  charset = "letters",
  className,
  style,
  onClick,
  onKeyDown,
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
  ...props
}: DecryptedTextProps) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const engine = React.useRef<ReturnType<typeof createEngine> | null>(null);

  // Read through a ref, so tuning a value never restarts a run half way.
  const options = { effect, order, step: Math.max(16, step), linger: Math.max(1, linger), reach, loop, loopDelay, scrambleColor, charset };
  const latest = React.useRef(options);
  React.useLayoutEffect(() => {
    latest.current = options;
  });

  const startsHidden = trigger !== "hover";
  React.useLayoutEffect(() => {
    const root = ref.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const e = createEngine(root, latest, trigger);
    engine.current = e;
    return () => {
      e.stop();
      engine.current = null;
    };
  }, [children, trigger]);

  const hovers = trigger === "hover" || trigger === "view-hover";
  const clicks = trigger === "click";
  const press = () => engine.current?.press(toggle);

  return (
    <span
      ref={ref}
      data-decrypt={startsHidden ? "hidden" : "shown"}
      role={clicks ? "button" : undefined}
      tabIndex={clicks ? 0 : undefined}
      className={cn(clicks && "cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current", className)}
      style={style}
      onClick={(e) => {
        onClick?.(e);
        if (clicks) press();
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (!clicks || e.repeat || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        press();
      }}
      onPointerEnter={(e) => {
        onPointerEnter?.(e);
        if (hovers && e.pointerType !== "touch") engine.current?.enter(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        onPointerMove?.(e);
        if (hovers && e.pointerType !== "touch") engine.current?.move(e.clientX, e.clientY);
      }}
      onPointerLeave={(e) => {
        onPointerLeave?.(e);
        engine.current?.leave();
      }}
      {...props}
    >
      {/* Hides text that starts encrypted until the script takes over, so it never flashes readable. */}
      <style href="decrypted-text" precedence="default">
        {`[data-decrypt] [data-mask]{position:absolute;left:50%;top:0;translate:-50% 0;white-space:pre;pointer-events:none;visibility:hidden}
@media (prefers-reduced-motion:no-preference) and (scripting:enabled){[data-decrypt=hidden]:not([data-ready]) [data-face]{opacity:0}}`}
      </style>
      <span className="sr-only">{children}</span>
      <span aria-hidden="true">
        {children.split(/(\s+)/).map((word, w) =>
          !word || /^\s+$/.test(word) ? (
            word
          ) : (
            <span key={w} className="inline-block whitespace-nowrap">
              {splitLetters(word).map((letter, i) => (
                <span key={i} data-cell="" className="relative inline-block">
                  <span data-face="">{letter}</span>
                  <span data-mask="" />
                </span>
              ))}
            </span>
          )
        )}
      </span>
    </span>
  );
}

type Options = Required<Pick<DecryptedTextProps, "effect" | "order" | "step" | "linger" | "reach" | "loop" | "loopDelay" | "charset">> & {
  scrambleColor?: string;
};

const LAND = 480;
const SETTLE = 650;

/** Everything that runs outside React: timing, glyphs, pointer and visibility. */
function createEngine(root: HTMLElement, latest: React.RefObject<Options>, trigger: string) {
  const startsHidden = trigger !== "hover";
  const cells: Cell[] = Array.from(root.querySelectorAll<HTMLElement>("[data-cell]"), (el) => ({
    char: el.firstElementChild!.textContent!,
    face: el.firstElementChild as HTMLElement,
    mask: el.lastElementChild as HTMLElement,
    width: 0,
    open: !startsHidden,
    due: Infinity,
    coolAt: 0,
    showing: "face",
  }));

  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastBucket = -1;
  let target = !startsHidden;
  let running = false;
  let looping = false;
  let visible = false;
  let played = !startsHidden || trigger === "click";
  let pointer: { x: number; y: number } | null = null;
  let centres: { x: number; y: number }[] | null = null;

  // Glyph widths come from a canvas, so fitting one never forces a layout.
  const ctx = document.createElement("canvas").getContext("2d");
  const widths = new Map<string, number>();
  let spacing = 0;
  const measure = () => {
    const cs = getComputedStyle(root);
    if (ctx) ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    spacing = parseFloat(cs.letterSpacing) || 0;
    widths.clear();
    cells.forEach((c) => (c.width = c.face.offsetWidth));
    centres = null;
  };
  const glyphWidth = (glyph: string) => {
    let w = widths.get(glyph);
    if (w === undefined) widths.set(glyph, (w = (ctx?.measureText(glyph).width ?? 0) + spacing));
    return w;
  };

  const pool = () => {
    const { charset } = latest.current;
    if (charset === "original") return cells.map((c) => c.char);
    return Array.from(CHARSETS[charset as keyof typeof CHARSETS] ?? (charset || CHARSETS.letters));
  };
  const flip = (from: number, scale: string): Keyframe[] => [
    { transform: `perspective(4em) rotateX(${from}deg) ${scale}`, opacity: 0.2 },
    { transform: `perspective(4em) rotateX(0deg) ${scale}`, opacity: 1 },
  ];
  const clear = (el: HTMLElement) => el.getAnimations().forEach((a) => a.cancel());

  const showFace = (c: Cell) => {
    c.showing = "face";
    c.mask.style.visibility = "hidden";
    c.face.style.opacity = "";
  };

  const showCipher = (c: Cell, glyph: string, now: number) => {
    const o = latest.current;
    if (c.showing !== "cipher") {
      clear(c.face);
      clear(c.mask);
      c.showing = "cipher";
      c.face.style.opacity = "0";
      c.mask.style.visibility = "visible";
      // Behind the letter, so it turns like the face of a block.
      c.mask.style.transformOrigin = "50% 50% -0.4em";
    }
    c.mask.style.color = o.scrambleColor ?? "";
    c.mask.textContent = glyph;
    const w = glyphWidth(glyph);
    const scale = `scaleX(${w > c.width && w > 0 ? Math.max(0.1, c.width / w).toFixed(3) : 1})`;
    c.mask.style.transform = scale;
    // Faint, then brighter over the last few steps before it resolves.
    const near = target ? Math.max(0, 1 - (c.due - now) / (o.step * 6)) : 0;
    c.mask.style.opacity = o.effect === "fade" ? String(0.15 + 0.45 * Math.min(1, near)) : "";
    if (o.effect === "flip") {
      c.mask.animate(flip(50 + Math.random() * 35, scale), { duration: Math.min(o.step * 0.9, 240), easing: "ease-out" });
    }
  };

  const resolve = (c: Cell) => {
    const o = latest.current;
    const color = o.scrambleColor;
    if (o.effect === "flip") {
      // The real letter lands on the mask, then hands over to the one underneath.
      c.showing = "landing";
      clear(c.mask);
      c.mask.textContent = c.char;
      c.mask.style.transform = "";
      c.mask.style.opacity = "";
      c.mask.style.color = "";
      if (color) c.mask.animate([{ color }, {}], LAND);
      const land = c.mask.animate(flip(90, "scaleX(1)"), { duration: LAND, easing: "cubic-bezier(0.34, 1.4, 0.64, 1)" });
      land.onfinish = () => c.showing === "landing" && showFace(c);
      return;
    }
    const from: Keyframe = {};
    if (color) from.color = color;
    if (o.effect === "fade") from.opacity = Number(c.mask.style.opacity) || 0.6;
    showFace(c);
    if (Object.keys(from).length) c.face.animate([from, {}], { duration: SETTLE, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  };

  /** 0-1: how close the pointer is to a letter, or was a moment ago. */
  const heat = (c: Cell, i: number, now: number) => {
    const { reach, linger } = latest.current;
    let near = 0;
    if (pointer && reach > 0) {
      centres ??= cells.map(({ face }) => {
        const r = face.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      const d = Math.hypot(centres[i].x - pointer.x, centres[i].y - pointer.y) / reach;
      near = d < 1 ? 1 - d * d : 0;
    }
    c.coolAt = Math.max(c.coolAt, now + near * linger);
    return Math.max(0, (c.coolAt - now) / linger);
  };

  const paint = (now: number) => {
    const glyphs = pool();
    let busy = false;
    cells.forEach((c, i) => {
      if (now >= c.due) {
        c.open = target;
        c.due = Infinity;
      }
      if (c.due !== Infinity) busy = true;
      const h = heat(c, i, now);
      if (h > 0) busy = true;
      // The cooler the letter, the more often its real character shows through.
      const scrambled = !c.open || (h > 0 && Math.random() < 1 - (1 - h) ** 3);
      if (scrambled) showCipher(c, glyphs[Math.floor(Math.random() * glyphs.length)], now);
      else if (c.showing === "cipher") resolve(c);
    });
    return busy;
  };

  const tick = (now: number) => {
    frame = 0;
    const bucket = Math.floor(now / latest.current.step);
    let busy = true;
    if (bucket !== lastBucket) {
      lastBucket = bucket;
      busy = paint(now);
      if (running && cells.every((c) => c.due === Infinity)) {
        running = false;
        next();
      }
    }
    if (busy || pointer) wake();
  };
  const wake = () => {
    if (!frame) frame = requestAnimationFrame(tick);
  };

  const ranks = () => {
    const { order } = latest.current;
    const index = cells.map((_, i) => i);
    if (order === "right") index.reverse();
    if (order === "center") index.sort((a, b) => Math.abs(a - (cells.length - 1) / 2) - Math.abs(b - (cells.length - 1) / 2));
    if (order === "random") {
      for (let i = index.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [index[i], index[j]] = [index[j], index[i]];
      }
    }
    return index;
  };

  /** Decrypts (true) or encrypts (false) whichever letters aren't there yet. */
  const run = (open: boolean) => {
    clearTimeout(timer);
    const { order, step, linger } = latest.current;
    const now = performance.now();
    target = open;
    running = true;
    const queue = (open ? ranks() : ranks().reverse()).filter((i) => cells[i].open !== open);
    cells.forEach((c) => (c.due = Infinity));
    queue.forEach((i, n) => {
      cells[i].due = now + (order !== "together" ? (n + 1) * step : open ? linger : Math.random() * linger);
    });
    lastBucket = -1;
    wake();
  };

  /** After a run: hold, then the other half of the loop. */
  const next = () => {
    const { loop, loopDelay } = latest.current;
    clearTimeout(timer);
    if (!loop || !visible || (!target && !looping)) return;
    timer = setTimeout(() => {
      looping = target;
      run(!target);
    }, target ? loopDelay : 320);
  };

  const observer = new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) clearTimeout(timer);
      else if (!played) {
        played = true;
        run(true);
      } else if (!running) next();
    },
    { threshold: 0.3 }
  );
  const resize = new ResizeObserver(measure);
  const moved = () => (centres = null);

  measure();
  document.fonts?.ready.then(measure);
  if (startsHidden) paint(performance.now());
  root.setAttribute("data-ready", "");
  observer.observe(root);
  if (root.parentElement) resize.observe(root.parentElement);
  window.addEventListener("scroll", moved, { passive: true, capture: true });

  return {
    press(toggle: boolean) {
      if (target && !toggle) return;
      looping = false;
      run(!target);
    },
    enter(x: number, y: number) {
      if (latest.current.reach > 0) return this.move(x, y);
      if (running || !played) return;
      looping = false;
      cells.forEach((c) => (c.open = false));
      run(true);
    },
    move(x: number, y: number) {
      if (latest.current.reach <= 0) return;
      pointer = { x, y };
      wake();
    },
    leave() {
      pointer = null;
    },
    stop() {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener("scroll", moved, { capture: true });
      root.removeAttribute("data-ready");
      cells.forEach((c) => {
        clear(c.face);
        clear(c.mask);
        c.mask.textContent = "";
        showFace(c);
      });
    },
  };
}

/** Splits into letters as a reader sees them, so emoji and combined scripts stay whole. */
function splitLetters(text: string): string[] {
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
}
