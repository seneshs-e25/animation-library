"use client";

import * as React from "react";
import { Lock, Maximize2, Minimize2, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const photo = (id: string, w = 1600) => `https://images.unsplash.com/${id}?q=80&w=${w}&auto=format&fit=crop`;

/** `view-transition-name` of the demo site. */
export const DEMO_TARGET = "page-transition-demo";

const PAGES = [
  { path: "/", label: "Home" },
  { path: "/journal", label: "Journal" },
  { path: "/visit", label: "Visit" },
];
const nextOf = (path: string) => PAGES[(PAGES.findIndex((p) => p.path === path) + 1) % PAGES.length];

/**
 * Preview for page transitions: a small working website in a browser frame.
 * A button under it plays the transition to the next page, and the site's own
 * links play it too. It replays when a setting changes, and can fill the screen.
 */
export function PageTransitionDemo({
  settings,
  children,
}: {
  /** Anything that identifies the current settings. When it changes, the transition replays. */
  settings: string;
  /** Wraps the demo site in the transition being shown. */
  children: (site: {
    path: string;
    onNavigate: (href: string) => void;
    page: React.ReactNode;
  }) => React.ReactNode;
}) {
  const [path, setPath] = React.useState("/");
  const [played, setPlayed] = React.useState(false);
  const [full, setFull] = React.useState(false);
  const [canFill, setCanFill] = React.useState(false);
  const frame = React.useRef<HTMLDivElement>(null);
  const site = React.useRef<HTMLDivElement>(null);

  const play = () => site.current?.querySelector<HTMLAnchorElement>("[data-next]")?.click();

  // Replays after a settings change, once the slider has come to rest.
  const shown = React.useRef(settings);
  React.useEffect(() => {
    if (shown.current === settings) return;
    const t = setTimeout(() => {
      shown.current = settings;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) play();
    }, 500);
    return () => clearTimeout(t);
  }, [settings]);

  React.useEffect(() => {
    const sync = () => {
      setCanFill(document.fullscreenEnabled);
      setFull(document.fullscreenElement === frame.current);
    };
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  return (
    <div className="w-full min-w-0 p-4 md:p-8">
      <div ref={frame} className={cn("flex flex-col overflow-hidden bg-neutral-900", full ? "h-full" : "rounded-2xl ring-1 ring-white/10")}>
        <div className="flex h-11 shrink-0 items-center gap-3 px-3 text-xs text-neutral-400">
          <div aria-hidden className="flex w-16 gap-1.5 pl-1">
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-2.5 rounded-full bg-white/15" />
            ))}
          </div>
          <div className="mx-auto flex h-7 w-full max-w-xs items-center justify-center gap-1.5 rounded-full bg-white/[0.06] text-neutral-300">
            <Lock aria-hidden className="size-3" />
            <span>fernhouse.example{path === "/" ? "" : path}</span>
          </div>
          <div className="flex w-16 justify-end">
            {canFill && (
              <button
                type="button"
                aria-label={full ? "Exit full screen" : "View full screen"}
                title={full ? "Exit full screen" : "View full screen"}
                onClick={() => (full ? document.exitFullscreen() : frame.current?.requestFullscreen())}
                className="grid size-8 place-items-center rounded-full outline-none transition-colors duration-150 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </button>
            )}
          </div>
        </div>
        {/*
          `contain: paint` makes this box the viewport for a transition's fixed panel, and the name
          lets View Transitions animate this box alone. They draw it above the page, outside the
          frame's rounded corners, so those are repeated here.
        */}
        {!full && <style>{`::view-transition-group(${DEMO_TARGET}){border-radius:0 0 1rem 1rem}`}</style>}
        <div
          ref={site}
          className={cn("relative [contain:paint]", full ? "min-h-0 flex-1" : "h-[520px]")}
          style={{ viewTransitionName: DEMO_TARGET }}
        >
          {children({
            path,
            onNavigate: (href) => {
              setPath(new URL(href, location.href).pathname);
              setPlayed(true);
            },
            page: <DemoSite path={path} />,
          })}
        </div>
      </div>

      <div className="mt-4 flex justify-center md:mt-6">
        <Button size="lg" className="h-11 rounded-full px-6" onClick={play}>
          {played ? <RotateCcw /> : <Play className="fill-current" />}
          {played ? "Replay transition" : "Play transition"}
        </Button>
      </div>
    </div>
  );
}

function DemoSite({ path }: { path: string }) {
  const next = nextOf(path);
  const dark = path !== "/journal";
  return (
    <div className={cn("absolute inset-0 overflow-hidden", dark ? "text-white" : "bg-[#F3EFE6] text-[#22301F]", path === "/visit" && "bg-[#C4512D]")}>
      {path === "/" && (
        <>
          <img src={photo("photo-1441974231531-c6227db76b6e", 2000)} alt="" className="absolute inset-0 size-full object-cover" />
          <div className="absolute inset-0 bg-black/45" />
        </>
      )}
      <nav aria-label="Demo site" className="relative z-10 flex items-center justify-between p-5 text-sm md:px-8 md:py-6">
        <span className="font-semibold">Fernhouse</span>
        <div className="flex gap-4 md:gap-6">
          {PAGES.map((p) => (
            <a
              key={p.path}
              href={p.path}
              aria-current={p.path === path ? "page" : undefined}
              data-next={p === next ? "" : undefined}
              className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-current aria-[current=page]:underline"
            >
              {p.label}
            </a>
          ))}
        </div>
      </nav>

      {path === "/" && (
        <div className="absolute inset-x-5 bottom-6 md:inset-x-8 md:bottom-8">
          <h2 className="max-w-[12ch] text-5xl leading-[0.95] font-semibold tracking-[-0.04em] md:text-7xl">Cabins among the trees</h2>
          <DemoLink href="/journal">Read the journal</DemoLink>
        </div>
      )}
      {path === "/journal" && (
        <div className="grid h-[calc(100%-72px)] gap-6 px-5 pb-6 md:grid-cols-2 md:px-8 md:pb-8">
          <div className="flex flex-col justify-end">
            <h2 className="max-w-[11ch] text-4xl leading-none font-semibold tracking-[-0.03em] md:text-6xl">A week without signal</h2>
            <p className="mt-4 max-w-sm text-sm leading-relaxed">Seven days, one stove and a lake that never quite warms up.</p>
            <DemoLink href="/visit">Plan a visit</DemoLink>
          </div>
          <img src={photo("photo-1500673587002-1d2548cfba1b")} alt="" className="size-full min-h-0 rounded-xl object-cover" />
        </div>
      )}
      {path === "/visit" && (
        <div className="absolute inset-x-5 bottom-6 md:inset-x-8 md:bottom-8">
          <h2 className="max-w-[10ch] text-6xl leading-[0.9] font-semibold tracking-[-0.05em] md:text-8xl">Come and stay</h2>
          <DemoLink href="/">Back to the cabins</DemoLink>
        </div>
      )}
    </div>
  );
}

function DemoLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      className="mt-6 inline-flex w-fit rounded-full border border-current px-5 py-2.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-current focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
    >
      {children}
    </a>
  );
}
