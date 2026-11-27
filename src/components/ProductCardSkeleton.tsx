import React from 'react';

interface ProductCardSkeletonProps {
  layout?: 'grid' | 'list';
}

export const ProductCardSkeleton: React.FC<ProductCardSkeletonProps> = ({ layout = 'grid' }) => {
  if (layout === 'list') {
    return (
      <div
        aria-hidden="true"
        className="flex flex-col sm:flex-row bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] rounded-xl overflow-hidden animate-pulse"
      >
        <div className="sm:w-52 aspect-[4/3] sm:aspect-square bg-gradient-to-r from-[#ECEAE5] via-[#F5F3EF] to-[#ECEAE5] dark:from-[#1A222B] dark:via-[#232E3B] dark:to-[#1A222B] shrink-0" />
        <div className="p-4 flex-1 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="h-3 w-28 rounded bg-[#ECEAE5] dark:bg-[#222B36]" />
            <div className="h-5 w-3/5 rounded bg-[#E5E7EB] dark:bg-[#26313E]" />
            <div className="h-3 w-full rounded bg-[#F1F0EC] dark:bg-[#1E2732]" />
            <div className="h-3 w-2/3 rounded bg-[#F1F0EC] dark:bg-[#1E2732]" />
          </div>
          <div className="flex items-center justify-between pt-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
            <div className="h-4 w-24 rounded bg-[#ECEAE5] dark:bg-[#222B36]" />
            <div className="h-8 w-28 rounded-lg bg-[#E5E7EB] dark:bg-[#26313E]" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="flex flex-col bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] rounded-xl overflow-hidden animate-pulse"
    >
      <div className="relative aspect-[4/4] bg-gradient-to-r from-[#ECEAE5] via-[#F5F3EF] to-[#ECEAE5] dark:from-[#1A222B] dark:via-[#232E3B] dark:to-[#1A222B]">
        <div className="absolute top-2.5 start-2.5 h-5 w-12 rounded-md bg-white/70 dark:bg-white/10" />
      </div>
      <div className="p-3.5 flex flex-col flex-1 justify-between gap-3">
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="h-4 w-4/5 rounded bg-[#E5E7EB] dark:bg-[#26313E]" />
            <div className="w-4 h-4 rounded bg-[#ECEAE5] dark:bg-[#222B36] shrink-0" />
          </div>
          <div className="h-4 w-24 rounded bg-[#ECEAE5] dark:bg-[#222B36]" />
          <div className="flex items-center gap-1.5 pt-0.5">
            <span className="w-4 h-4 rounded-full bg-[#ECEAE5] dark:bg-[#222B36]" />
            <span className="w-4 h-4 rounded-full bg-[#ECEAE5] dark:bg-[#222B36]" />
            <span className="w-4 h-4 rounded-full bg-[#ECEAE5] dark:bg-[#222B36]" />
          </div>
          <div className="flex gap-1 pt-0.5">
            <span className="h-5 w-14 rounded bg-[#F1F0EC] dark:bg-[#1E2732]" />
            <span className="h-5 w-10 rounded bg-[#F1F0EC] dark:bg-[#1E2732]" />
          </div>
        </div>
        <div className="h-8 w-full rounded-lg bg-[#ECEAE5] dark:bg-[#222B36]" />
      </div>
    </div>
  );
};
