import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Page } from "@/lib/ui/pagination";

/** "21–40 of 91" with previous/next buttons. Renders nothing for a single page. */
export function Pagination({
  page,
  onPage,
  label = "items",
}: {
  page: Page<unknown>;
  onPage: (page: number) => void;
  label?: string;
}) {
  if (page.pageCount <= 1) return null;
  const btn =
    "aero-btn-secondary flex h-7 w-7 items-center justify-center rounded-[8px] text-[#646a82] disabled:opacity-40";
  return (
    <nav aria-label={`${label} pages`} className="flex items-center justify-between gap-3 px-1 py-2 text-[12px] text-[#8c92a8]">
      <span className="font-mono-tabular">
        {page.from}–{page.to} of {page.total} {label}
      </span>
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="Previous page" disabled={page.page <= 1} onClick={() => onPage(page.page - 1)} className={btn}>
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
        <span className="font-mono-tabular text-[#646a82]">
          {page.page} / {page.pageCount}
        </span>
        <button type="button" aria-label="Next page" disabled={page.page >= page.pageCount} onClick={() => onPage(page.page + 1)} className={btn}>
          <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </nav>
  );
}
