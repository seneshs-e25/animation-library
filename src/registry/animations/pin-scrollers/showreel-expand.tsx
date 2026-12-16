"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type ShowreelExpandProps = Omit<React.ComponentProps<"section">, "children"> & {
  /** The still that grows to fill the screen. */
  src: string;
  alt: string;
  /** Text left of the image, pushed off screen as it grows. */
  startLabel?: React.ReactNode;
  /** Text right of the image. */
  endLabel?: React.ReactNode;
  /** Small hint at the top of the section, before it pins. */
  note?: React.ReactNode;
  /** The film: a YouTube or Vimeo link, or a video file. Opens in a lightbox. */
  video?: string;
  /** Use the site's own player instead of the built-in lightbox. */
  onPlay?: () => void;
  /** Text beside the play icon. Shown only with `video` or `onPlay`. */
  playLabel?: string;
  /** Image size before it grows: % of the section's width. */
  startWidth?: number;
  /** Image size before it grows: % of the viewport's height. */
  startHeight?: number;
  /** How far the picture is zoomed in at the start. It settles to 1. */
  startZoom?: number;
  /** Corner radius at the start and once grown, in px. */
  startRadius?: number;
  endRadius?: number;
  /** Space around the grown image, in px. */
  endInset?: number;
  /** Scroll it takes to grow, in viewport heights. */
  growLength?: number;
  /** How long it then stays pinned at full size, in viewport heights. */
  holdLength?: number;
  /** How quickly it catches up with the scroll, per 60fps frame (0–1). 1 = no lag. */
  smoothing?: number;
  /** When the play label starts to appear, as a fraction of the growth. */
  playAt?: number;
  /** Size of the two labels, in px. */
  labelSize?: number;
  background?: string;
  /** Colour of the two labels. */
  color?: string;
  /** Distance from the top of the viewport where it pins, in px (a fixed header's height). */
  stickyTop?: number;
};

/** Space inside the starting box, in px. The labels sit this far from the picture. */
const START_INSET = 16;
const LABEL_GAP = 4;
/** The play label fades in over this fraction of the growth. */
const PLAY_SPAN = 0.14;
const PLAY_RISE = 24;

/**
 * Showreel expand: a small picture sits between two words, like part of the
 * headline. The section pins, and scrolling grows the picture until it fills
 * the screen, pushing the words off either side while a "Play showreel" button
 * fades in. Recreated from the Alture Webflow template.
 *
 * How it works: the picture always covers the whole stage and is cropped with
 * `clip-path`, so growing it never causes layout. Scroll progress is written
 * to CSS variables in one requestAnimationFrame loop that stops once settled;
 * React never re-renders on scroll. Works in any scroll container.
 *
 * Below 992px of its own width, and under reduced motion, nothing pins or
 * grows: it's a plain rounded picture with the play button on it.
 */
export function ShowreelExpand({
  src,
  alt,
  startLabel,
  endLabel,
  note,
  video,
  onPlay,
  playLabel = "Play showreel",
  startWidth = 12,
  startHeight = 10,
  startZoom = 1.4,
  startRadius = 16,
  endRadius = 32,
  endInset = 24,
  growLength = 2.2,
  holdLength = 0.4,
  smoothing = 0.1,
  playAt = 0.5,
  labelSize = 56,
  background = "#F8F7F3",
  color = "#000000",
  stickyTop = 0,
  className,
  style,
  ...props
}: ShowreelExpandProps) {
  const trackRef = React.useRef<HTMLDivElement>(null);
  const updateRef = React.useRef<() => void>(() => {});
  const [open, setOpen] = React.useState(false);
  const playable = Boolean(video || onPlay);

  // Latest settings, read inside the loop without restarting it.
  const latest = {
    startWidth, startHeight, startZoom, startRadius, endRadius, endInset, growLength, smoothing, playAt, stickyTop,
  };
  const settings = React.useRef(latest);
  React.useEffect(() => {
    settings.current = latest;
    updateRef.current();
  });

  React.useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const scroller = scrollParent(track);
    let frame = 0;
    let last = 0;
    let current = -1; // -1 = not placed yet, so the first frame doesn't animate
    let viewport = 0;

    const set = (name: string, value: string) => track.style.setProperty(name, value);

    const measure = () => {
      viewport = scroller ? scroller.clientHeight : window.innerHeight;
      set("--se-viewport", `${viewport}px`);
      request();
    };

    const tick = (now: number) => {
      frame = 0;
      const s = settings.current;
      const dt = last ? Math.min(now - last, 100) : 16.67;
      last = now;

      const width = track.clientWidth;
      const height = viewport - s.stickyTop;
      const viewportTop = scroller ? scroller.getBoundingClientRect().top : 0;
      const top = track.getBoundingClientRect().top - viewportTop;
      const target = clamp((s.stickyTop - top) / Math.max(height * s.growLength, 1));
      if (current < 0) current = target;
      current += (target - current) * (1 - Math.pow(1 - s.smoothing, dt / 16.67));
      const settled = Math.abs(target - current) < 0.0002;
      if (settled) current = target;

      const boxWidth = mix((width * s.startWidth) / 100, width, current);
      const boxHeight = mix((height * s.startHeight) / 100, height, current);
      const inset = mix(START_INSET, s.endInset, current);
      const play = clamp((current - s.playAt) / PLAY_SPAN);
      set("--se-x", `${((width - boxWidth) / 2 + inset).toFixed(2)}px`);
      set("--se-y", `${((height - boxHeight) / 2 + inset).toFixed(2)}px`);
      set("--se-half", `${(boxWidth / 2 + LABEL_GAP).toFixed(2)}px`);
      set("--se-radius", `${mix(s.startRadius, s.endRadius, current).toFixed(2)}px`);
      set("--se-zoom", mix(s.startZoom, 1, current).toFixed(4));
      set("--se-play", play.toFixed(3));
      set("--se-rise", `${((1 - play) * PLAY_RISE).toFixed(2)}px`);

      if (!settled) frame = requestAnimationFrame(tick);
      else last = 0;
    };

    function request() {
      if (!frame) frame = requestAnimationFrame(tick);
    }

    updateRef.current = request;
    const target = scroller ?? window;
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    if (scroller) observer.observe(scroller);
    target.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", measure);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      target.removeEventListener("scroll", request);
      window.removeEventListener("resize", measure);
      updateRef.current = () => {};
    };
  }, []);

  const label =
    "motion-safe:@min-[992px]:absolute motion-safe:@min-[992px]:top-1/2 whitespace-nowrap text-(length:--se-label) leading-[1.05] font-semibold tracking-[-0.02em]";

  return (
    <section
      className={cn("@container relative w-full bg-(--se-bg) text-(--se-color)", className)}
      style={
        {
          "--se-bg": background,
          "--se-color": color,
          "--se-label": `${labelSize}px`,
          "--se-top": `${stickyTop}px`,
          "--se-length": growLength + holdLength,
          ...style,
        } as React.CSSProperties
      }
      {...props}
    >
      <div
        ref={trackRef}
        className={cn(
          "relative p-3 motion-safe:@min-[992px]:p-0",
          "[--se-stage:calc(var(--se-viewport,100vh)-var(--se-top))]",
          "motion-safe:@min-[992px]:h-[calc(var(--se-stage)*(1+var(--se-length)))]"
        )}
        // First-paint values; the loop replaces them with measured ones.
        style={
          {
            "--se-x": `calc(${50 - startWidth / 2}% + ${START_INSET}px)`,
            "--se-y": `calc(${50 - startHeight / 2}% + ${START_INSET}px)`,
            "--se-half": `calc(${startWidth / 2}cqw + ${LABEL_GAP}px)`,
            "--se-radius": `${startRadius}px`,
            "--se-zoom": startZoom,
            "--se-play": 0,
            "--se-rise": `${PLAY_RISE}px`,
          } as React.CSSProperties
        }
      >
        {note != null && (
          <div className="absolute inset-x-0 top-16 z-10 hidden text-center text-sm font-medium tracking-[0.1em] text-[#707070] uppercase motion-safe:@min-[992px]:block">
            {note}
          </div>
        )}
        <div className="relative motion-safe:@min-[992px]:sticky motion-safe:@min-[992px]:top-(--se-top) motion-safe:@min-[992px]:h-(--se-stage) motion-safe:@min-[992px]:overflow-hidden">
          {(startLabel != null || endLabel != null) && (
            // One heading, so it reads as a single line; only the words are placed separately.
            <h2 className="sr-only motion-safe:@min-[992px]:not-sr-only">
              <span className={cn(label, "right-1/2 [transform:translate(calc(var(--se-half)*-1),-50%)]")}>{startLabel}</span>{" "}
              <span className={cn(label, "left-1/2 [transform:translate(var(--se-half),-50%)]")}>{endLabel}</span>
            </h2>
          )}
          <div
            className={cn(
              "relative aspect-square overflow-hidden rounded-[14px] @min-[480px]:aspect-[2/1] @min-[768px]:rounded-[28px]",
              "motion-safe:@min-[992px]:absolute motion-safe:@min-[992px]:inset-0 motion-safe:@min-[992px]:aspect-auto motion-safe:@min-[992px]:rounded-none",
              // Clicks outside the visible part are ignored too.
              "motion-safe:@min-[992px]:[clip-path:inset(var(--se-y)_var(--se-x)_round_var(--se-radius))]"
            )}
          >
            {/* A plain <img> keeps the file portable; swap in the site's Image component if it has one. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={alt}
              className="absolute inset-0 size-full object-cover motion-safe:@min-[992px]:[transform:scale(var(--se-zoom))] motion-safe:@min-[992px]:will-change-transform"
            />
            {playable && (
              <button
                type="button"
                aria-haspopup={onPlay ? undefined : "dialog"}
                onClick={() => (onPlay ? onPlay() : setOpen(true))}
                className="peer group absolute inset-0 flex size-full cursor-pointer items-center justify-center text-white outline-none"
              >
                <span className="flex items-center gap-4 px-4 motion-safe:@min-[992px]:[transform:translateY(var(--se-rise))] motion-safe:@min-[992px]:opacity-(--se-play)">
                  <span className="text-[28px] leading-[1.05] font-medium tracking-[-0.02em] @min-[480px]:text-[40px] @min-[992px]:text-[56px]">
                    {playLabel}
                  </span>
                  <span className="grid size-12 shrink-0 place-items-center rounded-full bg-black/60 transition-transform duration-200 ease-out group-active:scale-95 motion-safe:[@media(hover:hover)]:group-hover:scale-110 @min-[480px]:size-14 @min-[992px]:size-16">
                    <svg aria-hidden viewBox="0 0 16 16" fill="currentColor" className="size-3 @min-[992px]:size-4">
                      <path d="M3 1.9v12.2c0 .8.9 1.3 1.6.9l9.6-6.1a1.1 1.1 0 0 0 0-1.8L4.6 1C3.9.6 3 1.1 3 1.9Z" />
                    </svg>
                  </span>
                </span>
              </button>
            )}
            {/* Drawn inside the crop, so keyboard focus shows at any size. */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0 hidden rounded-[inherit] border-[3px] border-white outline-2 -outline-offset-[5px] outline-black peer-focus-visible:block motion-safe:@min-[992px]:inset-x-(--se-x) motion-safe:@min-[992px]:inset-y-(--se-y) motion-safe:@min-[992px]:rounded-(--se-radius)"
            />
          </div>
        </div>
      </div>
      {video && !onPlay && open && <Lightbox video={video} title={playLabel} onClose={() => setOpen(false)} />}
    </section>
  );
}

/** A native modal dialog: it traps focus, closes on Esc and returns focus to the play button. */
function Lightbox({ video, title, onClose }: { video: string; title: string; onClose: () => void }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const embed = embedUrl(video);

  React.useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      data-showreel
      aria-label={title}
      onClose={onClose}
      // The dialog fills the screen, so a click that lands on it missed the video.
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className="fixed inset-0 m-0 size-full max-h-none max-w-none place-items-center bg-black/90 p-4 text-white open:grid"
    >
      <style href="showreel-expand" precedence="default">
        {`html:has(dialog[data-showreel][open]){overflow:hidden}
dialog[data-showreel]{transition:opacity 200ms ease-out}
@starting-style{dialog[data-showreel][open]{opacity:0}}`}
      </style>
      {/* First in the dialog so it gets focus: inside an embedded player, Esc wouldn't reach the page. */}
      <button
        type="button"
        aria-label="Close video"
        onClick={() => ref.current?.close()}
        className="absolute top-4 right-4 grid size-11 cursor-pointer place-items-center rounded-full bg-white/15 outline-offset-2 transition-colors hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-white"
      >
        <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" className="size-4">
          <path d="m3 3 10 10M13 3 3 13" />
        </svg>
      </button>
      <div className="aspect-video w-[min(100%,1200px,calc((100dvh-8rem)*16/9))] overflow-hidden rounded-xl bg-black">
        {embed ? (
          <iframe
            src={embed}
            title={title}
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            className="size-full border-0"
          />
        ) : (
          <video src={video} controls autoPlay playsInline className="size-full" />
        )}
      </div>
    </dialog>
  );
}

/** Embed address for a YouTube or Vimeo link, or null for a plain video file. */
function embedUrl(url: string) {
  const youtube = url.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/);
  if (youtube) return `https://www.youtube-nocookie.com/embed/${youtube[1]}?autoplay=1&rel=0`;
  const vimeo = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}?autoplay=1`;
  return null;
}

const mix = (from: number, to: number, t: number) => from + (to - from) * t;

function clamp(v: number) {
  return Math.min(Math.max(v, 0), 1);
}

/** Nearest ancestor that scrolls vertically, or null for the window. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(overflowY)) return p;
  }
  return null;
}
