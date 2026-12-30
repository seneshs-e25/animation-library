"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";

/** Options every page transition shares. A Next.js App Router site needs none of them. */
export type RouteOptions = {
  children: React.ReactNode;
  /** The site's `basePath` from next.config, if it has one. */
  basePath?: string;
  /** Current pathname, for a router other than Next.js's. */
  path?: string;
  /** Changes the page, for a router other than Next.js's. */
  onNavigate?: (href: string) => void;
};

const NavigateContext = React.createContext<(href: string) => void>(() => {});

/** Changes page with the transition from code, e.g. after a form is sent. Links don't need it. */
export const usePageTransition = () => React.useContext(NavigateContext);

/** The link's destination if it leads to another page of this site in the same tab, otherwise null. */
function pageHref(event: React.MouseEvent, path?: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = (event.target as Element).closest?.<HTMLAnchorElement>("a[href]");
  if (!link || link.hasAttribute("download") || link.closest("[data-no-transition]")) return null;
  if (link.target && link.target !== "_self") return null;
  const url = new URL(link.href, location.href);
  // Same page (#section, ?filter=) isn't a page change.
  if (url.origin !== location.origin || url.pathname === (path ?? location.pathname)) return null;
  return url.pathname + url.search + url.hash;
}

/** Reports each new page in the same commit that puts it on screen. */
function Arrival({ path, onArrive }: { path: string; onArrive: () => void }) {
  const report = React.useRef(onArrive);
  React.useLayoutEffect(() => {
    report.current = onArrive;
  });
  React.useLayoutEffect(() => report.current(), [path]);
  return null;
}
function NextArrival({ onArrive }: { onArrive: () => void }) {
  return <Arrival path={usePathname()} onArrive={onArrive} />;
}

/**
 * The part every page transition needs: it picks up clicks on internal links,
 * hands them to `start`, and calls `onArrive` when the new page has rendered.
 */
export function PageTransitionCore({
  children,
  basePath = "",
  path,
  onNavigate,
  start,
  onArrive,
}: RouteOptions & {
  /** Runs the transition. It calls `go` at the moment the page should change. */
  start: (go: () => void) => void;
  onArrive: () => void;
}) {
  const router = useRouter();

  function navigate(href: string) {
    const go = () => {
      if (onNavigate) return onNavigate(href);
      // router.push adds the base path itself.
      const local = basePath && (href === basePath || href.startsWith(`${basePath}/`)) ? href.slice(basePath.length) || "/" : href;
      router.push(local);
    };
    const samePage = new URL(href, location.href).pathname === (path ?? location.pathname);
    if (samePage || matchMedia("(prefers-reduced-motion: reduce)").matches) return go();
    start(go);
  }

  const latest = React.useRef(navigate);
  React.useEffect(() => {
    latest.current = navigate;
  });
  const stableNavigate = React.useCallback((href: string) => latest.current(href), []);

  return (
    <NavigateContext.Provider value={stableNavigate}>
      <div
        className="contents"
        // Capture phase: runs before the link's own handler, and next/link leaves a prevented click alone.
        onClickCapture={(event) => {
          const href = pageHref(event, path);
          if (!href) return;
          event.preventDefault();
          navigate(href);
        }}
      >
        {children}
      </div>
      {path === undefined ? (
        // usePathname suspends on dynamic routes while prerendering. Kept here, it doesn't hold up the page.
        <React.Suspense fallback={null}>
          <NextArrival onArrive={onArrive} />
        </React.Suspense>
      ) : (
        <Arrival path={path} onArrive={onArrive} />
      )}
    </NavigateContext.Provider>
  );
}
