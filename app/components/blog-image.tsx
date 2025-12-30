"use client";
import Image from "next/image";
import { useState } from "react";

export interface BlogImageProps {
  src: string;
  alt: string;
  width: number;
  height: number;
  caption?: string;
  selectNone?: boolean;
  hideShadow?: boolean;
}

export function BlogImage(props: BlogImageProps) {
  const { src, alt, width, height, caption, selectNone, hideShadow } = props;
  const [loaded, setLoaded] = useState(false);
  return (
    <figure className="mx-auto my-6 w-fit">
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
            width={width}
            height={height}
            className={
              "rounded-lg object-cover w-auto max-h-[600px] transition-opacity duration-300 " +
              (loaded ? "opacity-100 " : "opacity-0 ") +
              (selectNone ? "prohibit-dragging" : "")
            }
            onLoadingComplete={() => setLoaded(true)}
            priority={true}
          />
        </div>
      </div>
      {caption ? (
        <figcaption className="mt-2 text-center text-sm text-neutral-600 dark:text-neutral-400">{caption}</figcaption>
      ) : null}
    </figure>
  );
}
