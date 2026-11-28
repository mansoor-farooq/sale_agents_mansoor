'use client';

import { useAuthStore } from '@/stores/auth-store';
import { useLeads, useUpdateLeadStatus } from '@/hooks/useLeads';
import { KanbanBoard } from '@/components/pipeline/KanbanBoard';
import { Card, CardContent } from '@/components/ui/card';

export default function PipelinePage() {
  const user = useAuthStore((s) => s.user);
  const leadsQuery = useLeads({ limit: 100 });
  const statusMutation = useUpdateLeadStatus();

  if (user?.role === 'READ_ONLY') {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          READ_ONLY users only have access to Dashboard and Analytics.
        </CardContent>
      </Card>
    );
  }

  const canMove = Boolean(
    user && ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'SALES_REP'].includes(user.role),
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Pipeline Kanban</h2>
        <p className="text-sm text-muted-foreground">
          Drag cards or change stage dropdowns to move leads through the sales funnel
        </p>
      </div>

      {leadsQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading pipeline...</p>
      ) : (
        <KanbanBoard
          leads={leadsQuery.data?.items ?? []}
          canMove={canMove}
          onMoveStatus={(leadId, nextStatus) =>
            statusMutation.mutate({ id: leadId, status: nextStatus })
          }
        />
      )}
    </div>
  );
}