'use client';

import Link from 'next/link';
import type { LeadRecord } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';

export const PIPELINE_COLUMNS = [
  'DISCOVERED',
  'QUALIFIED',
  'VERIFIED',
  'APPROVED',
  'ASSIGNED',
  'CONTACTED',
  'MEETING_SCHEDULED',
  'PROPOSAL_SENT',
  'WON',
  'LOST',
] as const;

export function KanbanBoard({
  leads,
  canMove,
  onMoveStatus,
}: {
  leads: LeadRecord[];
  canMove: boolean;
  onMoveStatus: (leadId: string, nextStatus: string) => void;
}) {
  return (
    <div className="flex gap-4 overflow-x-auto pb-4">
      {PIPELINE_COLUMNS.map((col) => {
        const colLeads = leads.filter((l) => l.status === col);
        return (
          <div
            key={col}
            onDragOver={(e) => {
              if (canMove) e.preventDefault();
            }}
            onDrop={(e) => {
              if (!canMove) return;
              const leadId = e.dataTransfer.getData('text/plain');
              if (leadId) onMoveStatus(leadId, col);
            }}
            className="w-72 shrink-0 rounded-lg border bg-muted/40 p-3 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wide">{col}</span>
              <Badge variant="secondary">{colLeads.length}</Badge>
            </div>

            <div className="space-y-2.5 min-h-[120px]">
              {colLeads.map((lead) => (
                <Card
                  key={lead.id}
                  draggable={canMove}
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', lead.id)}
                  className={canMove ? 'cursor-grab active:cursor-grabbing' : ''}
                >
                  <CardContent className="p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/leads/${lead.id}`}
                        className="text-sm font-semibold hover:underline line-clamp-1"
                      >
                        {lead.company.name}
                      </Link>
                      <Badge>{Math.round(lead.leadScore)}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {lead.primaryService || 'General'} • {lead.company.city || 'PK'}
                    </p>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="truncate">
                        {lead.assignedTo?.name || 'Unassigned'}
                      </span>
                      {canMove && (
                        <select
                          aria-label={`Move ${lead.company.name} status`}
                          className="rounded border bg-background px-1.5 py-0.5 text-[11px]"
                          value={lead.status}
                          onChange={(e) => onMoveStatus(lead.id, e.target.value)}
                        >
                          {PIPELINE_COLUMNS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
              {colLeads.length === 0 && (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No leads
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}