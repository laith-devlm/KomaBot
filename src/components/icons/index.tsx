import * as React from "react";
import { createLucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
export * from "lucide-react";

/**
 * @license ISC — Copyright (c) 2026 Lucide Icons and Contributors
 * https://github.com/lucide-icons/lucide/blob/1.91.0/icons/layout-grid-plus.svg
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
 * IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
export const LayoutGridPlus = createLucideIcon("layout-grid-plus", [
  ["path", { d: "M15 18h6", key: "horizontal" }],
  ["path", { d: "M18 15v6", key: "vertical" }],
  ["rect", { x: "14", y: "3", width: "7", height: "7", rx: "1", key: "top-end" }],
  ["rect", { x: "3", y: "14", width: "7", height: "7", rx: "1", key: "bottom-start" }],
  ["rect", { x: "3", y: "3", width: "7", height: "7", rx: "1", key: "top-start" }],
]);

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  strokeWidth?: number | string;
  color?: string;
  absoluteStrokeWidth?: boolean;
}

export type LucideIcon = React.ForwardRefExoticComponent<
  Omit<IconProps, "ref"> & React.RefAttributes<SVGSVGElement>
>;
export type LucideProps = IconProps;

const defaultProps = {
  xmlns: "http://www.w3.org/2000/svg",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.25,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function createIcon(displayName: string, kebabName: string, nodes: React.ReactNode) {
  const Component = React.forwardRef<SVGSVGElement, IconProps>(
    ({ size = 24, strokeWidth = 1.25, absoluteStrokeWidth, className, color, stroke, fill, children, ...props }, ref) => {
      const numericSize = Number(size);
      const computedStrokeWidth =
        absoluteStrokeWidth && !Number.isNaN(numericSize) && numericSize > 0
          ? (Number(strokeWidth) * 24) / numericSize
          : strokeWidth;
      return (
        <svg
          ref={ref}
          {...defaultProps}
          width={size}
          height={size}
          stroke={color ?? stroke ?? defaultProps.stroke}
          strokeWidth={computedStrokeWidth}
          fill={fill ?? defaultProps.fill}
          className={cn("lucide", `lucide-${kebabName}`, className)}
          {...props}
        >
          {nodes}
          {children}
        </svg>
      );
    }
  );
  Component.displayName = displayName;
  return Component;
}

export const Loader2 = createIcon(
  "Loader2",
  "loader-2",
  <><path d="M20.5 12a8.5 8.5 0 1 1-5.87-8.08" /></>
);

export const X = createIcon(
  "X",
  "x",
  <><path d="M17.5 6.5 6.5 17.5" /><path d="m6.5 6.5 11 11" /></>
);

export const Check = createIcon(
  "Check",
  "check",
  <><path d="M19.5 6.75 9.65 16.6a1.1 1.1 0 0 1-1.55 0L4.5 13" /></>
);

export const ChevronRight = createIcon(
  "ChevronRight",
  "chevron-right",
  <><path d="m9.5 17.5 4.85-4.85a.92.92 0 0 0 0-1.3L9.5 6.5" /></>
);

export const Plus = createIcon(
  "Plus",
  "plus",
  <><path d="M5.5 12h13" /><path d="M12 5.5v13" /></>
);

export const Trash2 = createIcon(
  "Trash2",
  "trash-2",
  <><path d="M10 11v5.5" /><path d="M14 11v5.5" /><path d="M18.75 6.25V18.5a2.5 2.5 0 0 1-2.5 2.5h-8.5a2.5 2.5 0 0 1-2.5-2.5V6.25" /><path d="M3.5 6.25h17" /><path d="M8.5 6.25V4.5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1.75" /></>
);

export const ChevronDown = createIcon(
  "ChevronDown",
  "chevron-down",
  <><path d="m6.5 9.5 4.85 4.85a.92.92 0 0 0 1.3 0L17.5 9.5" /></>
);

export const RefreshCw = createIcon(
  "RefreshCw",
  "refresh-cw",
  <><path d="M3.5 12a8.5 8.5 0 0 1 8.5-8.5 9.2 9.2 0 0 1 6.36 2.58L20.5 8.25" /><path d="M20.5 3.75v4.5h-4.5" /><path d="M20.5 12a8.5 8.5 0 0 1-8.5 8.5 9.2 9.2 0 0 1-6.36-2.58L3.5 15.75" /><path d="M8 15.75H3.5v4.5" /></>
);

export const Copy = createIcon(
  "Copy",
  "copy",
  <><rect x="8.25" y="7.75" width="11.5" height="12.5" rx="2.75" /><path d="M15.25 5.25H7.5C6.12 5.25 5 6.37 5 7.75V16.75C5 17.85 5.65 18.75 6.6 19.1" /></>
);
export const CopyRef = Copy;

export const Search = createIcon(
  "Search",
  "search",
  <><path d="m20.5 20.5-4.15-4.15" /><circle cx="11" cy="11" r="7.5" /></>
);

export const ExternalLink = createIcon(
  "ExternalLink",
  "external-link",
  <><path d="M15.5 3.5h4.25a.75.75 0 0 1 .75.75V8.5" /><path d="M10.5 13.5 20.25 3.75" /><path d="M18.25 13.25v4.75a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5V8.25A2.5 2.5 0 0 1 6 5.75h4.75" /></>
);

export const TriangleAlert = createIcon(
  "TriangleAlert",
  "triangle-alert",
  <><path d="M10.45 4.35a1.8 1.8 0 0 1 3.1 0l7.4 12.85A1.8 1.8 0 0 1 19.4 19.9H4.6a1.8 1.8 0 0 1-1.55-2.7L10.45 4.35Z" /><path d="M12 9.25v3.75" /><circle cx="12" cy="16.25" r="0.85" fill="currentColor" stroke="none" /></>
);

export const Download = createIcon(
  "Download",
  "download",
  <><path d="M12 14.75V3.5" /><path d="M20.5 15.25v2.75a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5v-2.75" /><path d="m7.5 10.5 3.85 3.85a.92.92 0 0 0 1.3 0L16.5 10.5" /></>
);

export const Users = createIcon(
  "Users",
  "users",
  <><path d="M15.75 20.5v-1.75a3.75 3.75 0 0 0-3.75-3.75H6.25a3.75 3.75 0 0 0-3.75 3.75v1.75" /><path d="M16 3.5a3.75 3.75 0 0 1 0 7.25" /><path d="M21.5 20.5v-1.75a3.75 3.75 0 0 0-2.75-3.62" /><circle cx="9.125" cy="7.25" r="3.75" /></>
);

export const Cloud = createIcon(
  "Cloud",
  "cloud",
  <><path d="M17.25 18.75H9.1a6.65 6.65 0 1 1 6.38-8.55h1.77a4.275 4.275 0 1 1 0 8.55Z" /></>
);

export const ArrowUpRight = createIcon(
  "ArrowUpRight",
  "arrow-up-right",
  <><path d="M7.5 7.25h8.5a.75.75 0 0 1 .75.75v8.5" /><path d="M7.25 16.75 16.5 7.5" /></>
);

export const Monitor = createIcon(
  "Monitor",
  "monitor",
  <><rect x="2.5" y="3.5" width="19" height="13.25" rx="2.75" /><path d="M8.5 20.5h7" /><path d="M12 16.75v3.75" /></>
);

export const Pin = createIcon(
  "Pin",
  "pin",
  <><path d="M12 16.75v4.5" /><path d="M9.15 10.65a2.1 2.1 0 0 1-1.15 1.88l-1.65.83a2 2 0 0 0-1.1 1.79v.35a1.25 1.25 0 0 0 1.25 1.25h11a1.25 1.25 0 0 0 1.25-1.25v-.35a2 2 0 0 0-1.1-1.79l-1.65-.83a2.1 2.1 0 0 1-1.15-1.88V7.2a1.1 1.1 0 0 1 1.05-1.1 1.925 1.925 0 0 0 0-3.85H8.1a1.925 1.925 0 0 0 0 3.85 1.1 1.1 0 0 1 1.05 1.1Z" /></>
);

export const RotateCcw = createIcon(
  "RotateCcw",
  "rotate-ccw",
  <><path d="M3.5 12a8.5 8.5 0 1 0 8.5-8.5 9.2 9.2 0 0 0-6.36 2.58L3.5 8.25" /><path d="M3.5 3.75v4.5H8" /></>
);

export const MoreHorizontal = createIcon(
  "MoreHorizontal",
  "more-horizontal",
  <><circle cx="6.25" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="17.75" cy="12" r="1.25" fill="currentColor" stroke="none" /></>
);
export const MoreHorizontalRef = MoreHorizontal;

export const FolderOpen = createIcon(
  "FolderOpen",
  "folder-open",
  <><path d="m6.25 14 1.4-2.7a2.25 2.25 0 0 1 2-1.2h9.95a2.1 2.1 0 0 1 2.04 2.62l-1.44 5.65a2.25 2.25 0 0 1-2.18 1.68H4.75a2.25 2.25 0 0 1-2.25-2.25V5.75A2.25 2.25 0 0 1 4.75 3.5h3.65a2.25 2.25 0 0 1 1.87 1l.68 1a2.25 2.25 0 0 0 1.87 1h4.93A2.25 2.25 0 0 1 20 8.75v1.35" /></>
);

export const Pencil = createIcon(
  "Pencil",
  "pencil",
  <><path d="M20.65 7.1a1.35 1.35 0 0 0-3.75-3.75L4.35 15.9a2.5 2.5 0 0 0-.62 1.04l-1.15 3.85a.65.65 0 0 0 .81.81l3.85-1.15a2.5 2.5 0 0 0 1.04-.62Z" /><path d="m14.85 5.4 3.75 3.75" /></>
);

export const Globe = createIcon(
  "Globe",
  "globe",
  <><circle cx="12" cy="12" r="9.25" /><path d="M12 2.75a13.5 13.5 0 0 0 0 18.5 13.5 13.5 0 0 0 0-18.5" /><path d="M2.75 12h18.5" /></>
);

export const Laptop = createIcon(
  "Laptop",
  "laptop",
  <><path d="M17.5 5.5a2.25 2.25 0 0 1 2.25 2.25v7.6a2.2 2.2 0 0 0 .23.98l.92 1.84a1.25 1.25 0 0 1-1.12 1.83H4.22a1.25 1.25 0 0 1-1.12-1.83l.92-1.84a2.2 2.2 0 0 0 .23-.98v-7.6A2.25 2.25 0 0 1 6.5 5.5Z" /><path d="M19.6 15.75H4.4" /></>
);

export const KeyRound = createIcon(
  "KeyRound",
  "key-round",
  <><path d="M3.15 17.25a2.25 2.25 0 0 0-.65 1.59v1.66a1.25 1.25 0 0 0 1.25 1.25h2.5a1.25 1.25 0 0 0 1.25-1.25v-.75a1 1 0 0 1 1-1h.75a1.25 1.25 0 0 0 1.25-1.25v-.75a1 1 0 0 1 1-1h.25a2.25 2.25 0 0 0 1.59-.66l.7-.7a6.15 6.15 0 1 0-3.85-3.85Z" /><circle cx="16.25" cy="7.75" r="0.85" fill="currentColor" stroke="none" /></>
);

export const FileText = createIcon(
  "FileText",
  "file-text",
  <><path d="M14.75 2.75H6.75A2.5 2.5 0 0 0 4.25 5.25v13.5a2.5 2.5 0 0 0 2.5 2.5h10.5a2.5 2.5 0 0 0 2.5-2.5V7.75Z" /><path d="M14.25 2.75v3.5a2 2 0 0 0 2 2h3.5" /><path d="M10.25 9.5H8.25" /><path d="M15.75 13.25H8.25" /><path d="M15.75 17H8.25" /></>
);

export const ChevronLeft = createIcon(
  "ChevronLeft",
  "chevron-left",
  <><path d="m14.5 17.5-4.85-4.85a.92.92 0 0 1 0-1.3L14.5 6.5" /></>
);

export const CircleAlert = createIcon(
  "CircleAlert",
  "circle-alert",
  <><circle cx="12" cy="12" r="9.25" /><path d="M12 8.25v4" /><circle cx="12" cy="15.75" r="0.85" fill="currentColor" stroke="none" /></>
);

export const Hand = createIcon(
  "Hand",
  "hand",
  <><path d="M17.75 11.25V6.5a1.85 1.85 0 0 0-3.7 0" /><path d="M14.05 10.25V4.75a1.85 1.85 0 0 0-3.7 0v2" /><path d="M10.35 10.75V6.5a1.85 1.85 0 0 0-3.7 0v7.5" /><path d="M17.75 8.5a1.85 1.85 0 1 1 3.7 0v5.5a7.5 7.5 0 0 1-7.5 7.5h-1.85c-2.6 0-4.2-.8-5.6-2.2l-3.35-3.35a1.85 1.85 0 0 1 2.62-2.62l1.68 1.67" /></>
);

export const Crown = createIcon(
  "Crown",
  "crown",
  <><path d="M11.35 4.2a.8.8 0 0 1 1.3 0l2.75 4.75a1.25 1.25 0 0 0 1.88.35l3.55-2.95a.8.8 0 0 1 1.28.82l-2.45 8.85a1.5 1.5 0 0 1-1.45 1.1H5.79a1.5 1.5 0 0 1-1.45-1.1L1.89 7.17a.8.8 0 0 1 1.28-.82l3.55 2.95a1.25 1.25 0 0 0 1.88-.35Z" /><path d="M5.5 20.5h13" /></>
);

export const LogIn = createIcon(
  "LogIn",
  "log-in",
  <><path d="m10.25 16.5 4.15-4.15a.5.5 0 0 0 0-.7L10.25 7.5" /><path d="M14.25 12H3.5" /><path d="M14.75 3.75h3.25a2.5 2.5 0 0 1 2.5 2.5v11.5a2.5 2.5 0 0 1-2.5 2.5h-3.25" /></>
);

export const Maximize2 = createIcon(
  "Maximize2",
  "maximize-2",
  <><path d="M15.25 3.5h4.5a.75.75 0 0 1 .75.75v4.5" /><path d="m20.25 3.75-6.5 6.5" /><path d="m3.75 20.25 6.5-6.5" /><path d="M8.75 20.5h-4.5a.75.75 0 0 1-.75-.75v-4.5" /></>
);

export const Eye = createIcon(
  "Eye",
  "eye",
  <><path d="M2.65 12.42a1.15 1.15 0 0 1 0-.84 10.1 10.1 0 0 1 18.7 0 1.15 1.15 0 0 1 0 .84 10.1 10.1 0 0 1-18.7 0Z" /><circle cx="12" cy="12" r="2.85" /></>
);

export const Square = createIcon(
  "Square",
  "square",
  <><rect x="3.75" y="3.75" width="16.5" height="16.5" rx="3.25" /></>
);

export const PinOff = createIcon(
  "PinOff",
  "pin-off",
  <><path d="M12 16.75v4.5" /><path d="M14.85 9.4V7.2a1.1 1.1 0 0 1 1.05-1.1 1.925 1.925 0 0 0 0-3.85H8.1" /><path d="m2.75 2.75 18.5 18.5" /><path d="M9.15 9.15v1.5a2.1 2.1 0 0 1-1.15 1.88l-1.65.83a2 2 0 0 0-1.1 1.79v.35a1.25 1.25 0 0 0 1.25 1.25h10.25" /></>
);

export const LockKeyhole = createIcon(
  "LockKeyhole",
  "lock-keyhole",
  <><circle cx="12" cy="15.75" r="0.95" fill="currentColor" stroke="none" /><rect x="3.75" y="10.25" width="16.5" height="10.75" rx="2.75" /><path d="M7.5 10.25V7.5a4.5 4.5 0 0 1 9 0v2.75" /></>
);

export const Sparkles = createIcon(
  "Sparkles",
  "sparkles",
  <><path d="M10.9 3.45a1.12 1.12 0 0 1 2.2 0l.95 4.95a2.25 2.25 0 0 0 1.75 1.75l4.95.95a1.12 1.12 0 0 1 0 2.2l-4.95.95a2.25 2.25 0 0 0-1.75 1.75l-.95 4.95a1.12 1.12 0 0 1-2.2 0l-.95-4.95a2.25 2.25 0 0 0-1.75-1.75l-4.95-.95a1.12 1.12 0 0 1 0-2.2l4.95-.95a2.25 2.25 0 0 0 1.75-1.75Z" /><path d="M19.75 2.5v3.5" /><path d="M21.5 4.25H18" /><circle cx="4.5" cy="19.5" r="1.75" /></>
);

export const ChevronUp = createIcon(
  "ChevronUp",
  "chevron-up",
  <><path d="m17.5 14.5-4.85-4.85a.92.92 0 0 0-1.3 0L6.5 14.5" /></>
);

export const SquarePen = createIcon(
  "SquarePen",
  "square-pen",
  <><path d="M11.75 3.5H6A2.5 2.5 0 0 0 3.5 6v12A2.5 2.5 0 0 0 6 20.5h12a2.5 2.5 0 0 0 2.5-2.5v-5.75" /><path d="M18.1 3.15a1.35 1.35 0 0 1 2.75 2.75l-8.4 8.4a2.25 2.25 0 0 1-.95.58l-2.65.78a.6.6 0 0 1-.75-.75l.78-2.65a2.25 2.25 0 0 1 .58-.95Z" /></>
);

export const Play = createIcon(
  "Play",
  "play",
  <><path d="M6.25 5.45a2.1 2.1 0 0 1 3.18-1.8l10.6 6.55a2.1 2.1 0 0 1 0 3.6l-10.6 6.55a2.1 2.1 0 0 1-3.18-1.8Z" /></>
);

export const Astroid = createIcon(
  "Astroid",
  "astroid",
  <><path d="M13.05 20.95a1.07 1.07 0 0 1-2.1 0 9.65 9.65 0 0 0-7.9-7.9 1.07 1.07 0 0 1 0-2.1 9.65 9.65 0 0 0 7.9-7.9 1.07 1.07 0 0 1 2.1 0 9.65 9.65 0 0 0 7.9 7.9 1.07 1.07 0 0 1 0 2.1 9.65 9.65 0 0 0-7.9 7.9Z" /></>
);

export const ClockZap = createIcon(
  "ClockZap",
  "clock-zap",
  <><path d="M3.25 11.5A8.75 8.75 0 1 1 12.25 20.75" /><path d="M12.25 7.25V12l3.1 1.65" /><path d="M6.9 14.35C7.15 13.85 7.85 14 7.85 14.55V16.75H9.65C10.1 16.75 10.35 17.25 10.05 17.6L6.8 21.35C6.45 21.75 5.8 21.5 5.85 20.95L6.1 18.75H4.35C3.9 18.75 3.65 18.25 3.95 17.9L6.9 14.35Z" /></>
);

export const ThumbsUp = createIcon(
  "ThumbsUp",
  "thumbs-up",
  <><path d="M13 2.5C14.35 2.5 14.95 4.25 14.4 6.35L13.9 9C13.75 9.75 14.3 10.1 15.35 10.15L18.85 10.3C20.75 10.45 21.45 11.85 21.1 13.45L20.3 17.85C20 19.75 18.85 21 16.95 21H6.25C4.35 21 3.25 19.85 3.25 18.25V15.75C3.25 14.15 4.25 13.3 5.45 13.3H6.55C7.55 13.3 8.25 12.6 8.75 11.35L10.95 4.45C11.45 3.05 12.15 2.5 13 2.5Z" /></>
);

export const ThumbsDown = createIcon(
  "ThumbsDown",
  "thumbs-down",
  <><path d="M11 21.5C9.65 21.5 9.05 19.75 9.6 17.65L10.1 15C10.25 14.25 9.7 13.9 8.65 13.85L5.15 13.7C3.25 13.55 2.55 12.15 2.9 10.55L3.7 6.15C4 4.25 5.15 3 7.05 3H17.75C19.65 3 20.75 4.15 20.75 5.75V8.25C20.75 9.85 19.75 10.7 18.55 10.7H17.45C16.45 10.7 15.75 11.4 15.25 12.65L13.05 19.55C12.55 20.95 11.85 21.5 11 21.5Z" /></>
);

export const Share = createIcon(
  "Share",
  "share",
  <><path d="M19.5 13.5V17.5C19.5 19.16 18.16 20.5 16.5 20.5H7.5C5.84 20.5 4.5 19.16 4.5 17.5V8.5C4.5 6.84 5.84 5.5 7.5 5.5H10.5" /><path d="M14.5 4.2C14.5 3.6 15.2 3.3 15.65 3.7L20.65 8.2C21.05 8.55 21.05 9.15 20.65 9.5L15.65 14C15.2 14.4 14.5 14.1 14.5 13.5V11.2C11.2 11.2 8.9 12.3 7.75 14.8C8.15 10.3 10.5 7.4 14.5 6.8V4.2Z" /></>
);

export const Ellipsis = MoreHorizontal;
export const AlertTriangle = TriangleAlert;
export const AlertCircle = CircleAlert;
export const LoaderCircle = Loader2;

export const Reply = createIcon(
  "Reply",
  "reply",
  <>
    <path d="M9 17 4.65 12.65a.92.92 0 0 1 0-1.3L9 7" />
    <path d="M20 18v-2a4 4 0 0 0-4-4H4.5" />
  </>
);

export const SmilePlus = createIcon(
  "SmilePlus",
  "smile-plus",
  <>
    <path d="M22 11v1a10 10 0 1 1-9-10" />
    <path d="M8 14s1.5 2 4 2 4-2 4-2" />
    <line x1="9" x2="9.01" y1="9" y2="9" />
    <line x1="15" x2="15.01" y1="9" y2="9" />
    <path d="M16 5h6" />
    <path d="M19 2v6" />
  </>
);

export const Code = createIcon(
  "Code",
  "code",
  <>
    <path d="m16 18 4.85-4.85a.92.92 0 0 0 0-1.3L16 6" />
    <path d="M8 6 3.15 10.85a.92.92 0 0 0 0 1.3L8 18" />
  </>
);

export const BookmarkPlus = createIcon(
  "BookmarkPlus",
  "bookmark-plus",
  <>
    <path d="m19 21-6.35-3.63a1.3 1.3 0 0 0-1.3 0L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
    <line x1="12" x2="12" y1="7" y2="13" />
    <line x1="9" x2="15" y1="10" y2="10" />
  </>
);

export const Volume2 = createIcon(
  "Volume2",
  "volume-2",
  <>
    <path d="M11 5 6 9H3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3l5 4a.8.8 0 0 0 1.25-.65V5.65A.8.8 0 0 0 11 5Z" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </>
);
