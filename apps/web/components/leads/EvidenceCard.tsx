import { ExternalLink, ShieldCheck } from 'lucide-react';
import type { EvidenceItem } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';

export function EvidenceCard({
  item,
  onDelete,
}: {
  item: EvidenceItem;
  onDelete?: (id: string) => void;
}) {
  const reliabilityPct = Math.round((item.sourceReliability ?? 0.5) * 100);
  return (
    <Card>
      <CardContent className="p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{item.service}</Badge>
            <Badge variant="outline">{item.signalType}</Badge>
            {item.sourceType && (
              <Badge variant="secondary">{item.sourceType}</Badge>
            )}
            {item.sourceLayer && (
              <span className="text-xs text-muted-foreground">
                Layer {item.sourceLayer}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span>{reliabilityPct}% reliability</span>
          </div>
        </div>
        <p className="text-sm font-medium">{item.signal}</p>
        {item.rawText && (
          <p className="rounded bg-muted/60 p-2 text-xs text-muted-foreground">
            {item.rawText}
          </p>
        )}
        <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
          <span>
            Found {new Date(item.dateFound).toLocaleDateString()}
          </span>
          <div className="flex items-center gap-3">
            {item.sourceUrl && (
              <a
                href={item.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                Source <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(item.id)}
                className="text-destructive hover:underline"
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}