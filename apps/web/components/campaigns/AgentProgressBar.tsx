export function AgentProgressBar({
  discovered,
  qualified,
  failed,
  total,
}: {
  discovered: number;
  qualified: number;
  failed: number;
  total: number;
}) {
  const denom = Math.max(1, total || discovered || 1);
  const pct = Math.min(100, Math.round(((qualified + failed) / denom) * 100));
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>
          Discovered: {discovered} | Qualified: {qualified} | Failed: {failed}
        </span>
        <span>{pct}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full bg-primary transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}