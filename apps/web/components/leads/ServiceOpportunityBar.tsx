import { Badge } from '@/components/ui/badge';

export function ServiceOpportunityBar({
  label,
  count,
  percentage,
}: {
  label: string;
  count: number;
  percentage: number;
}) {
  const safePct = Math.max(0, Math.min(100, Math.round(percentage || 0)));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="flex items-center gap-2 text-muted-foreground">
          <Badge variant="secondary" className="text-[11px]">
            {count}
          </Badge>
          <span>{safePct}%</span>
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full rounded-full bg-primary transition-all duration-300"
          style={{ width: `${safePct}%` }}
        />
      </div>
    </div>
  );
}