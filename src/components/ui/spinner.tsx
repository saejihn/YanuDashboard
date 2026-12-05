/** Spinning ring with a label, for loading states. Inherits the text colour. */
export function Spinner({ label, size = 28 }: { label: string; size?: number }) {
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-2.5 text-[13px] text-[#8c92a8]">
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="animate-spin" aria-hidden>
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
        <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <span>{label}</span>
    </div>
  );
}
