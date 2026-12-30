"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type MaskedHeadingProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** The words, as a plain string. */
  children: string;
  /** Image or video shown through the letters. */
  src: string;
  /** What `src` is. Videos play muted, on a loop, only while on screen. */
  media?: "image" | "video";
  /** Still shown while a video loads, and instead of it under reduced motion. */
  poster?: string;
  /**
   * Entrance. "scale" grows the letters in one by one, "rise" lifts the words
   * into place, "blur" pulls the line into focus, "wipe" sweeps across it.
   */
  reveal?: "scale" | "rise" | "blur" | "wipe" | "fade" | "none";
  /** Play the entrance on entering the screen, or start visible and replay on hover. */
  trigger?: "view" | "hover";
  /** Entrance length in ms: per letter or word for "scale" and "rise", the whole line otherwise. */
  duration?: number;
  /** Milliseconds between words. "scale" steps letter by letter at a third of it. */
  stagger?: number;
  /** Easing of the entrance, a CSS timing function. */
  ease?: string;
  /** How far the picture slides against the pointer, in px. */
  parallax?: number;
  /** How far the picture wanders on its own, in px. 0 holds it still. */
  drift?: number;
  /** Scale of the picture while the pointer is over the text. */
  hoverZoom?: number;
  /** Dim the picture except for a pool of light that follows the pointer, this wide in px (radius). 0 is off. */
  spotlight?: number;
  /** Outline around every letter, in px, there before the entrance. 0 is off. */
  outline?: number;
  /** Outline colour. Unset, the text colour. */
  outlineColor?: string;
  brightness?: number;
  /** 1 is unchanged, 0 is black and white. */
  saturation?: number;
  /** Recolours the picture in one colour, keeping its light and shadow. */
  tint?: string;
  /** Strength of `tint`, 0-1. */
  tintStrength?: number;
};

type Glyph = { char: string; word: number; x: number; y: number; w: number; line: number };

/**
 * Masked heading: a photo or video seen through the letters of a headline,
 * drifting slowly and sliding with the pointer. Modelled on the behaviour of
 * React Bits' Masked Heading; the code is our own.
 *
 * How it works:
 * - The real text stays in place with a transparent fill, so wrapping,
 *   selection, search engines and screen readers all work as usual.
 * - The browser reports where it put each letter, and an SVG clip path draws
 *   the same letters there, cut out of the picture. Moving a letter in the
 *   clip path moves the hole, not the picture.
 * - The picture is a little larger than the text on every side, by exactly as
 *   far as it can travel, so its edge never shows.
 * - Until the picture loads the letters are filled with the text colour.
 *
 * Reduced motion: a still picture in the letters. No JavaScript: plain text.
 */
export function MaskedHeading({
  children,
  src,
  media = "image",
  poster,
  reveal = "scale",
  trigger = "view",
  duration = 1100,
  stagger = 90,
  ease = "cubic-bezier(0.16, 1, 0.3, 1)",
  parallax = 26,
  drift = 18,
  hoverZoom = 1,
  spotlight = 0,
  outline = 0,
  outlineColor,
  brightness = 1,
  saturation = 1,
  tint = "#FF5A36",
  tintStrength = 0,
  className,
  style,
  ...props
}: MaskedHeadingProps) {
  const id = `mh-${React.useId().replace(/[^\w-]/g, "")}`;
  const ref = React.useRef<HTMLSpanElement>(null);
  const letters = React.useMemo(() => {
    let word = 0;
    return splitLetters(children).flatMap((char) => {
      if (/^\s+$/.test(char)) {
        word++;
        return [];
      }
      return [{ char, word }];
    });
  }, [children]);

  // --- Letter positions and the entrance ------------------------------------
  React.useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const find = (part: string) => root.querySelector<HTMLElement>(`[data-mh=${part}]`)!;
    const text = find("text").firstChild as Text;
    const layer = find("layer");
    const holes = Array.from(root.querySelectorAll<SVGTextElement>("clipPath text"));
    const slots = Array.from(root.querySelectorAll<SVGRectElement>("[data-mh=slot] rect"));
    const lines = Array.from(root.querySelectorAll<SVGTextElement>("[data-mh=outline] text"));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ctx = document.createElement("canvas").getContext("2d");

    let glyphs: Glyph[] = [];
    let em = 16;
    let above = 16; // from the baseline to the top and bottom of a line
    let below = 4;
    let clocks: Animation[] = [];
    let frame = 0;

    const measure = () => {
      const cs = getComputedStyle(root);
      em = parseFloat(cs.fontSize);
      if (ctx) ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const m = ctx?.measureText("x");
      above = m?.fontBoundingBoxAscent ?? em * 0.95;
      below = m?.fontBoundingBoxDescent ?? em * 0.25;
      const box = root.getBoundingClientRect();
      // Undo any scaling from an ancestor, since the clip path uses layout px.
      const k = root.offsetWidth ? box.width / root.offsetWidth || 1 : 1;
      const range = document.createRange();
      let at = 0;
      glyphs = letters.map(({ char, word }) => {
        at = text.data.indexOf(char, at);
        range.setStart(text, at);
        range.setEnd(text, (at += char.length));
        const r = range.getBoundingClientRect();
        const middle = (r.top + r.height / 2 - box.top) / k;
        return { char, word, x: (r.left - box.left) / k, w: r.width / k, y: middle + (above - below) / 2, line: 0 };
      });
      // The middle of each line, which "blur" draws its letters towards.
      const spans = new Map<number, [number, number]>();
      glyphs.forEach((g) => {
        const [a, b] = spans.get(Math.round(g.y)) ?? [Infinity, -Infinity];
        spans.set(Math.round(g.y), [Math.min(a, g.x), Math.max(b, g.x + g.w)]);
      });
      glyphs.forEach((g, i) => {
        const [a, b] = spans.get(Math.round(g.y))!;
        g.line = (a + b) / 2;
        for (const el of [holes[i], lines[i]]) {
          el?.setAttribute("x", g.x.toFixed(2));
          el?.setAttribute("y", g.y.toFixed(2));
        }
      });
      pose();
    };

    /** Places every letter for where its clock is now. */
    const pose = () => {
      glyphs.forEach((g, i) => {
        const clock = clocks[reveal === "scale" ? i : reveal === "rise" ? g.word : 0];
        const p = clock?.effect?.getComputedTiming().progress ?? 1;
        if (p === 1 || reveal === "wipe" || reveal === "fade") {
          holes[i].removeAttribute("transform");
          holes[i].removeAttribute("clip-path");
          return;
        }
        const away = 1 - p;
        if (reveal === "rise") {
          // Rises from behind the bottom edge of its own line. The slot is in
          // the letter's moving coordinates, so it shifts back by as much.
          const shift = away * (above + below);
          const slot = slots[g.word];
          slot.setAttribute("y", (g.y - above - shift).toFixed(2));
          slot.setAttribute("height", (above + below).toFixed(2));
          holes[i].setAttribute("clip-path", `url(#${id}-${g.word})`);
          holes[i].setAttribute("transform", `translate(0 ${shift.toFixed(2)})`);
          return;
        }
        if (reveal === "blur") return holes[i].setAttribute("transform", `translate(${((g.x + g.w / 2 - g.line) * 0.2 * away).toFixed(2)} 0)`);
        const s = Math.max(0.0001, p);
        const cx = g.x + g.w / 2;
        const cy = g.y - em * 0.36;
        holes[i].setAttribute("transform", `translate(${(cx * (1 - s)).toFixed(2)} ${(cy * (1 - s) + away * em * 0.1).toFixed(2)}) scale(${s.toFixed(4)})`);
      });
    };
    const follow = () => {
      pose();
      frame = clocks.some((c) => c.playState === "running") ? requestAnimationFrame(follow) : 0;
    };

    let layerMove: Animation | undefined;
    const play = () => {
      clocks.forEach((c) => c.cancel());
      layerMove?.cancel();
      cancelAnimationFrame(frame);
      const timing = { duration, easing: ease, fill: "both" as const };
      if (reveal === "scale" || reveal === "rise" || reveal === "blur") {
        // An animation with no target is just an eased clock to read from.
        const count = reveal === "scale" ? glyphs.length : reveal === "rise" ? (letters.at(-1)?.word ?? 0) + 1 : 1;
        const step = reveal === "scale" ? stagger / 3 : stagger;
        clocks = Array.from({ length: count }, (_, i) => {
          const clock = new Animation(new KeyframeEffect(null, null, { ...timing, delay: i * step }), document.timeline);
          clock.play();
          return clock;
        });
        follow();
      }
      const from: Keyframe | null =
        reveal === "blur"
          ? { opacity: 0, filter: `blur(${em * 0.3}px)` }
          : reveal === "wipe"
            ? { clipPath: "inset(-20% 100% -20% -2%)" }
            : reveal === "fade"
              ? { opacity: 0, transform: "scale(1.08)" }
              : null;
      const to: Keyframe = reveal === "wipe" ? { clipPath: "inset(-20% -2% -20% -2%)" } : { opacity: 1, filter: "blur(0px)", transform: "none" };
      // No forwards fill: when it ends, nothing is left on the layer.
      if (from) layerMove = layer.animate([from, reveal === "wipe" ? to : Object.fromEntries(Object.keys(from).map((k) => [k, to[k]]))], { duration, easing: ease });
      root.setAttribute("data-shown", "");
    };

    measure();
    let alive = true;
    document.fonts?.ready.then(() => alive && measure());
    const resize = new ResizeObserver(measure);
    resize.observe(root);
    root.setAttribute("data-ready", "");

    const animates = !still && reveal !== "none";
    const enter = (e: PointerEvent) => {
      if (e.pointerType !== "touch" && !clocks.some((c) => c.playState === "running") && layerMove?.playState !== "running") play();
    };
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        seen.disconnect();
        play();
      },
      { threshold: 0.3 }
    );
    if (animates && trigger === "view") seen.observe(root);
    else root.setAttribute("data-shown", "");
    if (animates && trigger === "hover") root.addEventListener("pointerenter", enter);

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      clocks.forEach((c) => c.cancel());
      layerMove?.cancel();
      resize.disconnect();
      seen.disconnect();
      root.removeEventListener("pointerenter", enter);
      root.removeAttribute("data-ready");
      root.removeAttribute("data-shown");
    };
  }, [letters, id, reveal, trigger, duration, stagger, ease, outline > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- The picture: pointer, spotlight and video ------------------------------
  React.useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const picture = root.querySelector<HTMLElement>("[data-mh=picture]")!;
    const shades = Array.from(root.querySelectorAll<HTMLElement>("[data-mh=shade]"));
    const video = root.querySelector("video");
    let pointer: { x: number; y: number } | null = null; // -1 to 1 from the middle
    let visible = false;
    let frame = 0;
    let last = 0;
    const light = { x: 0, y: 0 };

    // The light eases after the pointer; left alone, it wanders.
    const glide = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const goal = pointer ?? { x: 0.72 * Math.sin(now / 2700), y: 0.44 * Math.sin(now / 1650 + 0.9) };
      const pull = 1 - Math.exp(-dt / (pointer ? 0.12 : 0.6));
      light.x += (goal.x - light.x) * pull;
      light.y += (goal.y - light.y) * pull;
      const at = `${((light.x * root.offsetWidth) / 2).toFixed(1)}px ${((light.y * root.offsetHeight) / 2).toFixed(1)}px`;
      shades.forEach((s) => (s.style.translate = at));
      frame = visible ? requestAnimationFrame(glide) : 0;
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      picture.toggleAttribute("data-playing", visible);
      if (still) return;
      if (visible) video?.play().catch(() => {});
      else video?.pause();
      if (visible && shades.length && !frame) {
        last = performance.now();
        frame = requestAnimationFrame(glide);
      }
    });
    observer.observe(root);

    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const r = root.getBoundingClientRect();
      pointer = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: ((e.clientY - r.top) / r.height) * 2 - 1 };
      const limit = (n: number) => Math.max(-1, Math.min(1, n)) * -parallax;
      picture.style.translate = `${limit(pointer.x).toFixed(1)}px ${limit(pointer.y).toFixed(1)}px`;
      picture.style.scale = hoverZoom === 1 ? "" : String(Math.max(1, hoverZoom));
    };
    const leave = () => {
      pointer = null;
      picture.style.translate = "";
      picture.style.scale = "";
    };
    if (!still) {
      root.addEventListener("pointermove", move);
      root.addEventListener("pointerleave", leave);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      leave();
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", leave);
    };
  }, [parallax, hoverZoom, spotlight, media, src]);

  const filter = brightness === 1 && saturation === 1 ? undefined : `brightness(${brightness}) saturate(${saturation})`;
  return (
    <span
      ref={ref}
      data-masked-heading={trigger === "view" && reveal !== "none" ? "hidden" : "shown"}
      className={cn("relative block", className)}
      style={style}
      {...props}
    >
      <style href="masked-heading" precedence="default">
        {CSS}
      </style>
      <span data-mh="text">{children}</span>

      <svg aria-hidden="true" focusable="false" className="absolute size-0 overflow-hidden">
        <clipPath id={id} clipPathUnits="userSpaceOnUse">
          {letters.map(({ char }, i) => (
            <text key={i}>{char}</text>
          ))}
        </clipPath>
        {reveal === "rise" &&
          Array.from({ length: (letters.at(-1)?.word ?? 0) + 1 }, (_, i) => (
            <clipPath key={i} id={`${id}-${i}`} data-mh="slot" clipPathUnits="userSpaceOnUse">
              <rect x="-10000" width="20000" />
            </clipPath>
          ))}
      </svg>

      <span data-mh="layer" aria-hidden="true">
        <span className="absolute inset-0 block" style={{ clipPath: `url(#${id})` }}>
          <span data-mh="picture" style={{ inset: `calc(${-(Math.max(0, parallax) + Math.max(0, drift))}px - 0.3em)` }}>
            <span data-mh="drift" style={{ "--mh-drift": `${Math.max(0, drift)}px`, filter } as React.CSSProperties}>
              {media === "video" ? (
                <video key={src} src={src} poster={poster} muted loop playsInline preload="metadata" tabIndex={-1} />
              ) : (
                // A plain <img>, so the file works in any React project.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={src} alt="" draggable={false} />
              )}
            </span>
          </span>
          {tintStrength > 0 && <span className="absolute -inset-[0.5em] block mix-blend-color" style={{ background: tint, opacity: tintStrength }} />}
          {spotlight > 0 && (
            <>
              <span data-mh="shade" className="mix-blend-saturation" style={{ background: `radial-gradient(circle ${spotlight}px, transparent 10%, #808080)` }} />
              <span data-mh="shade" style={{ background: `radial-gradient(circle ${spotlight}px, transparent 10%, rgb(0 0 0 / 0.55))` }} />
            </>
          )}
        </span>
      </span>

      {outline > 0 && (
        <svg data-mh="outline" aria-hidden="true" focusable="false" style={{ stroke: outlineColor ?? "currentColor", strokeWidth: outline }}>
          {letters.map(({ char }, i) => (
            <text key={i}>{char}</text>
          ))}
        </svg>
      )}
    </span>
  );
}

const CSS = `
[data-masked-heading]{font-variant-ligatures:none}
[data-masked-heading] svg,[data-mh=layer]{user-select:none;-webkit-user-select:none}
[data-masked-heading][data-ready] [data-mh=text]{-webkit-text-fill-color:transparent}
[data-mh=layer]{position:absolute;inset:0;display:block;pointer-events:none;visibility:hidden}
[data-shown] [data-mh=layer]{visibility:visible}
[data-mh=picture]{position:absolute;display:block;transition:translate 600ms cubic-bezier(0.23,1,0.32,1),scale 900ms cubic-bezier(0.23,1,0.32,1)}
[data-mh=drift]{position:absolute;inset:0;display:block;background:currentColor;animation:mh-x 15s ease-in-out infinite alternate,mh-y 18.5s ease-in-out infinite alternate;animation-play-state:paused}
[data-playing] [data-mh=drift]{animation-play-state:running}
[data-mh=drift]>*{display:block;width:100%;height:100%;max-width:none;object-fit:cover;user-select:none}
[data-mh=shade]{position:absolute;inset:-100%;display:block}
[data-mh=outline]{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;fill:none;stroke-linejoin:round;-webkit-text-fill-color:initial;visibility:hidden}
[data-ready] [data-mh=outline]{visibility:visible}
@keyframes mh-x{from{translate:calc(var(--mh-drift)*-1)}to{translate:var(--mh-drift)}}
@keyframes mh-y{from{transform:translateY(calc(var(--mh-drift)*0.6))}to{transform:translateY(calc(var(--mh-drift)*-0.6))}}
@media (prefers-reduced-motion:reduce){[data-mh=drift]{animation:none}[data-mh=picture]{transition:none}}
@media (prefers-reduced-motion:no-preference) and (scripting:enabled){[data-masked-heading=hidden]:not([data-ready]) [data-mh=text]{-webkit-text-fill-color:transparent}}
`;

/** Splits into letters as a reader sees them, so emoji and combined scripts stay whole. */
function splitLetters(text: string): string[] {
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
}
