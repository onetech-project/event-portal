export function Unit({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex flex-col items-center">
      <span className="w-14 rounded bg-brand px-3 py-1.5 text-center text-xl font-bold text-brand-foreground tabular-nums">
        {String(value).padStart(2, "0")}
      </span>
      <span className="pt-1 text-xs font-semibold tracking-[0.6px] text-muted-foreground uppercase">
        {label}
      </span>
    </div>
  );
}
