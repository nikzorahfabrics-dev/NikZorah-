import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';

interface SafeImageProps {
  src?: string;
  srcSet?: string;
  sizes?: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  showSkeleton?: boolean;
  eager?: boolean;
  fetchPriority?: 'high' | 'low' | 'auto';
  width?: number;
  height?: number;
}

function cleanImageUrl(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('/public/assets/')) {
    return trimmed.replace('/public/assets/', '/assets/');
  }
  if (trimmed.startsWith('public/assets/')) {
    return '/' + trimmed.replace('public/assets/', 'assets/');
  }
  if (trimmed.startsWith('/src/assets/')) {
    return trimmed.replace('/src/assets/', '/assets/');
  }
  if (trimmed.startsWith('src/assets/')) {
    return '/' + trimmed.replace('src/assets/', 'assets/');
  }
  return trimmed;
}

export const SafeImage: React.FC<SafeImageProps> = ({
  src,
  srcSet,
  sizes,
  alt,
  className = '',
  fallbackLabel,
  showSkeleton = false,
  eager = false,
  fetchPriority,
  width,
  height,
}) => {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const cleanSrc = cleanImageUrl(src);
  const cleanSrcSet = srcSet?.trim() || undefined;

  useEffect(() => {
    setFailed(false);
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [cleanSrc]);

  if (!cleanSrc || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#F3EFE6] via-[#FAF8F3] to-[#E9E2D2] dark:from-[#111C18] dark:via-[#0E1814] dark:to-[#182922] text-[#0B3B2E]/60 dark:text-[#C5A059]/70 p-4 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <Sparkles className="w-6 h-6 mb-2 opacity-60" strokeWidth={1.25} />
        <span className="font-display text-sm tracking-wide max-w-[180px] truncate">
          {fallbackLabel || alt || 'NikZorah'}
        </span>
      </div>
    );
  }

  return (
    <>
      {showSkeleton && !loaded && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 animate-pulse bg-gradient-to-r from-[#ECEAE5] via-[#F7F5F2] to-[#ECEAE5] dark:from-[#1A222B] dark:via-[#242F3D] dark:to-[#1A222B]"
        />
      )}
      <img
        ref={imgRef}
        src={cleanSrc}
        srcSet={cleanSrcSet}
        sizes={cleanSrcSet ? sizes : undefined}
        alt={alt}
        width={width}
        height={height}
        referrerPolicy="no-referrer"
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={fetchPriority}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setFailed(true);
          setLoaded(true);
        }}
        className={`relative z-[1] ${className}`}
      />
    </>
  );
};
