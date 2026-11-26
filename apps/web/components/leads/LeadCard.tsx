import Link from 'next/link';
import type { LeadRecord } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { LeadScoreGauge } from './LeadScoreGauge';

export function LeadCard({ lead }: { lead: LeadRecord }) {
  return (
    <Card className="hover:border-primary/40 transition-colors">
      <CardContent className="p-4 flex items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <Link
            href={`/leads/${lead.id}`}
            className="font-semibold text-sm hover:underline truncate block"
          >
            {lead.company.name}
          </Link>
          <p className="text-xs text-muted-foreground truncate">
            {lead.company.city || 'Pakistan'}
            {lead.company.area ? ` (${lead.company.area})` : ''} •{' '}
            {lead.company.industry || 'General'}
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {lead.primaryService && <Badge>{lead.primaryService}</Badge>}
            <Badge variant="outline">{lead.status}</Badge>
          </div>
        </div>
        <LeadScoreGauge score={lead.leadScore} category={lead.leadCategory} size="sm" />
      </CardContent>
    </Card>
  );
}