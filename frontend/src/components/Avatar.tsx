import { useState } from "react";
import { cn } from "../lib/utils";

interface AvatarProps {
  src?: string;
  alt: string;
  emoji: string;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
  rounded?: boolean;
}

const sizes = {
  sm: "h-9 w-9 text-lg",
  md: "h-12 w-12 text-2xl",
  lg: "h-16 w-16 text-3xl",
  xl: "h-24 w-24 text-5xl",
};

/** Renders the character avatar image, falling back to an emoji on error. */
export function Avatar({
  src,
  alt,
  emoji,
  size = "md",
  className,
  rounded = true,
}: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const showImage = src && !failed;

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden bg-secondary",
        rounded ? "rounded-full" : "rounded-2xl",
        sizes[size],
        className,
      )}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="leading-none">{emoji}</span>
      )}
    </div>
  );
}
