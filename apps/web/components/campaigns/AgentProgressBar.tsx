export type CampaignProgressInput = {
  discovered: number;
  researched?: number;
  qualified: number;
  failed: number;
  total: number;
  status?: string;
  currentStage?: string;
};

/**
 * Keep every campaign progress surface on the same data-based calculation.
 * Stage labels are useful context, but should not change the percentage by
 * themselves (that was the source of the 1% vs 5% mismatch).
 */
export function getCampaignProgressPercent({
  discovered,
  researched = 0,
  qualified,
  failed,
  total,
  status = 'RUNNING',
}: CampaignProgressInput): number {
  if (status === 'COMPLETED') return 100;

  const target = Math.max(1, total || discovered || researched || qualified || failed || 1);
  const completed = Math.max(0, discovered, researched, qualified, failed);
  return Math.min(100, Math.round((completed / target) * 100));
}

export function AgentProgressBar({
  discovered,
  researched = 0,
  qualified,
  failed,
  total,
  status = 'RUNNING',
  currentStage,
}: CampaignProgressInput) {
  const pct = getCampaignProgressPercent({ discovered, researched, qualified, failed, total, status, currentStage });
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
