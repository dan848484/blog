"use client";
import { useEffect, useState } from "react";
import { BlogImage, BlogImageProps } from "./blog-image";

export interface BlogImageCarouselProps {
  images: BlogImageProps[];
  // Set at build time (scripts/reaction-blocks.mjs) so that reactions can be attached to this block.
  "data-block-key"?: string;
}

// Initially only the current slide and its neighbours (wrapping at the ends) are mounted, to keep the initial
// page load light. Once the page has finished loading, the remaining slides are mounted and fetched in the
// background, so they are ready by the time the user navigates. If the user interacts before that, every slide is
// mounted immediately so the slide animation never crosses an unmounted (blank) slide.
// Known trade-off: if the user jumps far away before the background load finishes, the loading placeholder of the
// slides crossed by the animation may be visible. This is accepted.
function shouldLoadSlide(index: number, currentIndex: number, length: number, mountAll: boolean) {
  return (
    mountAll ||
    index === currentIndex ||
    index === (currentIndex + 1) % length ||
    index === (currentIndex - 1 + length) % length
  );
}

function runWhenIdle(callback: () => void) {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(callback);
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(callback, 200);
  return () => window.clearTimeout(id);
}

export function BlogImageCarousel({ images, "data-block-key": blockKey }: BlogImageCarouselProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [interacted, setInteracted] = useState(false);
  const [backgroundLoadStarted, setBackgroundLoadStarted] = useState(false);
  const [touchStart, setTouchStart] = useState(0);
  const [touchEnd, setTouchEnd] = useState(0);
  const [mouseStart, setMouseStart] = useState(0);
  const [mouseEnd, setMouseEnd] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const minSwipeDistance = 50;
  const mountAll = interacted || backgroundLoadStarted;

  useEffect(() => {
    let cancelIdle = () => {};
    const start = () => {
      cancelIdle = runWhenIdle(() => setBackgroundLoadStarted(true));
    };
    if (document.readyState === "complete") {
      start();
    } else {
      window.addEventListener("load", start, { once: true });
    }
    return () => {
      window.removeEventListener("load", start);
      cancelIdle();
    };
  }, []);

  const goToPrevious = () => {
    setInteracted(true);
    setCurrentIndex((prevIndex) => (prevIndex === 0 ? images.length - 1 : prevIndex - 1));
  };

  const goToNext = () => {
    setInteracted(true);
    setCurrentIndex((prevIndex) => (prevIndex === images.length - 1 ? 0 : prevIndex + 1));
  };

  const goToSlide = (index: number) => {
    setInteracted(true);
    setCurrentIndex(index);
  };

  // Touch handlers
  const onTouchStart = (e: React.TouchEvent) => {
    setTouchEnd(0);
    setTouchStart(e.targetTouches[0].clientX);
  };

  const onTouchMove = (e: React.TouchEvent) => {
    setTouchEnd(e.targetTouches[0].clientX);
  };

  const onTouchEnd = () => {
    if (!touchStart || !touchEnd) return;

    const distance = touchStart - touchEnd;
    const isLeftSwipe = distance > minSwipeDistance;
    const isRightSwipe = distance < -minSwipeDistance;

    if (isLeftSwipe) {
      goToNext();
    } else if (isRightSwipe) {
      goToPrevious();
    }
  };

  // Mouse handlers
  const onMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    setMouseEnd(0);
    setMouseStart(e.clientX);
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setMouseEnd(e.clientX);
  };

  const onMouseUp = () => {
    if (!isDragging) return;
    setIsDragging(false);

    if (!mouseStart || !mouseEnd) return;

    const distance = mouseStart - mouseEnd;
    const isLeftSwipe = distance > minSwipeDistance;
    const isRightSwipe = distance < -minSwipeDistance;

    if (isLeftSwipe) {
      goToNext();
    } else if (isRightSwipe) {
      goToPrevious();
    }
  };

  const onMouseLeave = () => {
    if (isDragging) {
      setIsDragging(false);
    }
  };

  if (!images || images.length === 0) {
    return null;
  }

  return (
    <div className="relative mx-auto my-8 w-full max-w-4xl" data-block-key={blockKey}>
      {/* Main carousel container with liquid glass effect */}
      <div
        className="relative overflow-hidden rounded-2xl select-none"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseLeave}
        style={{ cursor: isDragging ? "grabbing" : "grab" }}
      >
        {/* Image container */}
        <div className="relative aspect-[4/3] w-full overflow-hidden h-[700px]">
          <div
            className="flex transition-transform duration-500 ease-in-out h-full"
            style={{ transform: `translateX(-${currentIndex * 100}%)` }}
          >
            {images.map((image, index) => (
              <div key={index} className="min-w-full flex items-center justify-center  max-h-[700px]">
                {shouldLoadSlide(index, currentIndex, images.length, mountAll) ? (
                  <BlogImage
                    {...image}
                    selectNone={true}
                    hideShadow={true}
                    loading={mountAll ? "eager" : undefined}
                  />
                ) : null}
              </div>
            ))}
          </div>
        </div>

        {/* Navigation buttons */}
        {images.length > 1 && (
          <>
            {/* Left button */}
            <button
              onClick={goToPrevious}
              className="absolute left-4 top-1/2 -translate-y-1/2 z-10 flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-xl bg-white/70 dark:bg-neutral-800/70 border border-neutral-200/50 dark:border-neutral-700/50 shadow-lg hover:bg-white/90 dark:hover:bg-neutral-800/90 hover:scale-115 transition-all duration-200 active:scale-95"
              aria-label="Previous image"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2.5}
                stroke="currentColor"
                className="w-5 h-5 text-neutral-800 dark:text-neutral-200"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
              </svg>
            </button>

            {/* Right button */}
            <button
              onClick={goToNext}
              className="absolute right-4 top-1/2 -translate-y-1/2 z-10 flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-xl bg-white/70 dark:bg-neutral-800/70 border border-neutral-200/50 dark:border-neutral-700/50 shadow-lg hover:bg-white/90 dark:hover:bg-neutral-800/90 hover:scale-115 transition-all duration-200 active:scale-95"
              aria-label="Next image"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2.5}
                stroke="currentColor"
                className="w-5 h-5 text-neutral-800 dark:text-neutral-200"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
            </button>
          </>
        )}
      </div>

      {/* Dots indicator */}
      {images.length > 1 && (
        <div className="mt-6 flex justify-center gap-2">
          {images.map((_, index) => (
            <button
              key={index}
              onClick={() => goToSlide(index)}
              className={`h-2 rounded-full transition-all duration-300 ${
                index === currentIndex
                  ? "w-8 bg-neutral-800 dark:bg-neutral-200"
                  : "w-2 bg-neutral-300 dark:bg-neutral-600 hover:bg-neutral-400 dark:hover:bg-neutral-500"
              }`}
              aria-label={`Go to image ${index + 1}`}
            />
          ))}
        </div>
      )}

      {/* Image counter */}
      {images.length > 1 && (
        <div className="mt-4 text-center">
          <span className="text-sm text-neutral-600 dark:text-neutral-400">
            {currentIndex + 1} / {images.length}
          </span>
        </div>
      )}
    </div>
  );
}
