"use client";
import Image from "next/image";
import { useState } from "react";

export interface BlogImageProps {
  src: string;
  alt: string;
  width?: number | string;
  height?: number | string;
  caption?: string;
  selectNone?: boolean;
  hideShadow?: boolean;
  priority?: boolean;
  loading?: "lazy" | "eager";
  // Set at build time (scripts/reaction-blocks.mjs) so that reactions can be attached to this block.
  "data-block-key"?: string;
}

const DEFAULT_IMAGE_WIDTH = 3020;
const DEFAULT_IMAGE_HEIGHT = 4030;

function normalizeDimension(
  value: number | string | undefined,
  fallback: number,
  label: "width" | "height",
  src: string,
) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }

  if (typeof value === "string" && /^[0-9]+$/.test(value)) {
    return Number.parseInt(value, 10);
  }

  console.warn(`BlogImage: invalid ${label} for "${src}". Falling back to ${fallback}.`, { value });
  return fallback;
}

export function BlogImage(props: BlogImageProps) {
  const { src, alt, width, height, caption, selectNone, hideShadow, priority = false, loading } = props;
  const [loaded, setLoaded] = useState(false);
  const normalizedWidth = normalizeDimension(width, DEFAULT_IMAGE_WIDTH, "width", src);
  const normalizedHeight = normalizeDimension(height, DEFAULT_IMAGE_HEIGHT, "height", src);

  return (
    <figure className="mx-auto my-6 w-fit" data-block-key={props["data-block-key"]}>
      <div
        className={
          "relative rounded-xl border border-neutral-200 bg-white p-3  dark:border-neutral-800 dark:bg-neutral-900 " +
          (hideShadow ? "" : "shadow-lg  shadow-neutral-200/60 dark:shadow-black/30")
        }
      >
        {!loaded && (
          <div className="absolute inset-3 flex items-center justify-center" aria-label="Loading image">
            <div className="h-full w-full animate-pulse rounded-lg bg-neutral-100 dark:bg-neutral-800" />
          </div>
        )}
        <div className="overflow-hidden rounded-lg">
          <Image
            src={src}
            alt={alt}
            width={normalizedWidth}
            height={normalizedHeight}
            className={
              "rounded-lg object-cover w-auto max-h-[600px] transition-opacity duration-300 " +
              (loaded ? "opacity-100 " : "opacity-0 ") +
              (selectNone ? "prohibit-dragging" : "")
            }
            onLoad={() => setLoaded(true)}
            priority={priority}
            loading={priority ? undefined : loading}
          />
        </div>
      </div>
      {caption ? (
        <figcaption className="mt-2 text-center text-sm text-neutral-600 dark:text-neutral-400">{caption}</figcaption>
      ) : null}
    </figure>
  );
}
