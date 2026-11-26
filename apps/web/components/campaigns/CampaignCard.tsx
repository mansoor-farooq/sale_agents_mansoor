import { Pause, Play, XCircle } from 'lucide-react';
import type { CampaignRecord } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AgentProgressBar } from './AgentProgressBar';

export function CampaignCard({
  campaign,
  onSelect,
  onPause,
  onResume,
  onCancel,
}: {
  campaign: CampaignRecord;
  onSelect: (c: CampaignRecord) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
}) {
  const maxCompanies = Number(campaign.config?.maxCompanies || 50);

  return (
    <Card className="cursor-pointer hover:border-primary/40" onClick={() => onSelect(campaign)}>
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">{campaign.name}</CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Mode: {campaign.mode}
            </p>
          </div>
          <Badge>{campaign.status}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <AgentProgressBar
          discovered={campaign.totalDiscovered}
          qualified={campaign.totalQualified}
          failed={campaign.totalFailed}
          total={maxCompanies}
        />
        <div className="flex items-center gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
          {campaign.status === 'RUNNING' && (
            <Button size="sm" variant="outline" onClick={() => onPause(campaign.id)}>
              <Pause className="mr-1 h-3.5 w-3.5" /> Pause
            </Button>
          )}
          {campaign.status === 'PAUSED' && (
            <Button size="sm" variant="outline" onClick={() => onResume(campaign.id)}>
              <Play className="mr-1 h-3.5 w-3.5" /> Resume
            </Button>
          )}
          {['PENDING', 'RUNNING', 'PAUSED'].includes(campaign.status) && (
            <Button size="sm" variant="ghost" onClick={() => onCancel(campaign.id)}>
              <XCircle className="mr-1 h-3.5 w-3.5" /> Cancel
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}