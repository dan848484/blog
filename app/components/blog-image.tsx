import Image from "next/image";

export interface BlogImageProps {
  src: string;
  alt: string;
  width: number;
  height: number;
  caption?: string;
}

export function BlogImage(props: BlogImageProps) {
  const { src, alt, width, height, caption } = props;
  return (
    <figure className="mx-auto my-6 w-fit">
      <div className="rounded-xl border border-neutral-200 bg-white p-3 shadow-lg shadow-neutral-200/60 dark:border-neutral-800 dark:bg-neutral-900 dark:shadow-black/30">
        <div className="overflow-hidden rounded-lg">
          <Image
            src={src}
            alt={alt}
            width={width}
            height={height}
            className="rounded-lg object-cover  w-auto max-h-[600px]"
            sizes="(min-width: 768px) 700px, 100vw"
          />
        </div>
      </div>
      {caption ? (
        <figcaption className="mt-2 text-center text-sm text-neutral-600 dark:text-neutral-400">{caption}</figcaption>
      ) : null}
    </figure>
  );
}
