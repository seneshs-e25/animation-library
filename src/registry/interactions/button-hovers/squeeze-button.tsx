import * as React from "react";
import { cn } from "@/lib/utils";

type SqueezeButtonProps = Omit<React.ComponentProps<"a">, "color"> & {
  /** Background colour. */
  color?: string;
  /** Label and arrow colour. */
  textColor?: string;
  /** Button size. */
  size?: "small" | "default" | "large";
  /** Arrow beside the label, and which side it sits on. */
  arrow?: "none" | "right" | "left";
  /** Scale on hover and keyboard focus. Below 1 it squeezes in. */
  hoverScale?: number;
  /** Squeeze duration in milliseconds. */
  duration?: number;
  /** Squeeze easing (any CSS timing function). */
  ease?: string;
  /** Release duration in milliseconds, when the pointer leaves. */
  exitDuration?: number;
  /** Release easing (any CSS timing function). */
  exitEase?: string;
  /** Scale while pressed. Keep it below `hoverScale` so a press goes further in. */
  pressScale?: number;
  /** Press duration in milliseconds. */
  pressDuration?: number;
  /** Press easing (any CSS timing function). */
  pressEase?: string;
};

const SIZES = {
  small: "px-[17px] py-[11px] text-[12px]",
  default: "px-[25px] py-[17px] text-[18px]",
  large: "px-[27px] py-[21px] text-[20px]",
} as const;

/**
 * Squeeze hover: a solid pill that shrinks slightly under the pointer, as if
 * it were soft, and goes a little further in when pressed.
 *
 * The link itself never changes size. The visible pill is a layer inside it
 * and only that layer scales, so the pointer can't fall off the edge of the
 * shrinking button and make it flicker between the two states.
 *
 * Reduced motion: no scaling; the pill dims slightly instead.
 */
export function SqueezeButton({
  color = "#020202",
  textColor = "#FFFFFF",
  size = "default",
  arrow = "right",
  hoverScale = 0.94,
  duration = 300,
  ease = "ease",
  exitDuration = 300,
  exitEase = "ease",
  pressScale = 0.9,
  pressDuration = 160,
  pressEase = "cubic-bezier(0.23, 1, 0.32, 1)",
  className,
  style,
  children,
  ...props
}: SqueezeButtonProps) {
  return (
    <a
      className={cn(
        "group/squeeze inline-block w-fit max-w-full rounded-[80px] no-underline",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--sq-color)",
        className
      )}
      style={
        {
          "--sq-color": color,
          "--sq-text": textColor,
          "--sq-hover": hoverScale,
          "--sq-in": `${duration}ms`,
          "--sq-in-ease": ease,
          "--sq-out": `${exitDuration}ms`,
          "--sq-out-ease": exitEase,
          "--sq-press": pressScale,
          "--sq-press-t": `${pressDuration}ms`,
          "--sq-press-ease": pressEase,
          ...style,
        } as React.CSSProperties
      }
      {...props}
    >
      <span
        className={cn(
          "flex items-center justify-center gap-[0.35em] rounded-[inherit] bg-(--sq-color) text-center text-(--sq-text)",
          "font-medium tracking-[-0.03em] shadow-[0_1px_4px_rgba(25,33,61,0.12)]",
          // After the size, which would otherwise reset the line height.
          SIZES[size],
          "leading-[1.1]",
          // Leaving uses the exit timing; arriving and pressing use their own
          // (a transition takes the timing of the state it's heading to).
          "[transition-property:scale] [transition-duration:var(--sq-out)] [transition-timing-function:var(--sq-out-ease)]",
          "group-hover/squeeze:scale-(--sq-hover) group-hover/squeeze:[transition-duration:var(--sq-in)] group-hover/squeeze:[transition-timing-function:var(--sq-in-ease)]",
          "group-focus-visible/squeeze:scale-(--sq-hover) group-focus-visible/squeeze:[transition-duration:var(--sq-in)] group-focus-visible/squeeze:[transition-timing-function:var(--sq-in-ease)]",
          "group-active/squeeze:scale-(--sq-press) group-active/squeeze:[transition-duration:var(--sq-press-t)] group-active/squeeze:[transition-timing-function:var(--sq-press-ease)]",
          "motion-reduce:scale-100! motion-reduce:transition-none!",
          "motion-reduce:group-hover/squeeze:opacity-85 motion-reduce:group-focus-visible/squeeze:opacity-85"
        )}
      >
        {arrow === "left" && <Arrow className="rotate-180" />}
        {children}
        {arrow === "right" && <Arrow />}
      </span>
    </a>
  );
}

function Arrow({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-[0.85em] shrink-0", className)}
    >
      <path d="M1.5 8h13M9 2.5 14.5 8 9 13.5" />
    </svg>
  );
}
