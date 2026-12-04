export function AgentProgressBar({
  discovered,
  researched = 0,
  qualified,
  failed,
  total,
  status = 'RUNNING',
  currentStage,
}: {
  discovered: number;
  researched?: number;
  qualified: number;
  failed: number;
  total: number;
  status?: string;
  currentStage?: string;
}) {
  const stageProgress: Record<string, number> = {
    PENDING: 0,
    DISCOVERY: 15,
    IDENTITY_RESOLUTION: 28,
    RESEARCH: 45,
    OPPORTUNITY_ANALYSIS: 58,
    DM_FINDER: 68,
    CONTACT_ENRICHMENT: 78,
    VERIFICATION: 88,
    LEAD_SCORING: 94,
    SALES_INTELLIGENCE: 97,
    COMPLETED: 100,
  };
  const denom = Math.max(1, total || discovered || 1);
  const discoveryProgress = Math.min(15, Math.round((discovered / denom) * 15));
  const pct = status === 'COMPLETED'
    ? 100
    : status === 'FAILED' || status === 'CANCELLED'
      ? Math.max(1, stageProgress[currentStage || ''] || 0)
      : Math.max(discoveryProgress, stageProgress[currentStage || ''] || 5);
  const stageLabel = (currentStage || status || 'RUNNING')
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>
          {stageLabel} · Discovered: {discovered} · Researched: {researched} · Qualified: {qualified} · Failed: {failed}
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
