'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export function useLeads(filters: Record<string, string | number | boolean | undefined | null>) {
  return useQuery({
    queryKey: ['leads', filters],
    queryFn: () => api.getLeads(filters),
  });
}

export function useLead(id: string) {
  return useQuery({
    queryKey: ['lead', id],
    queryFn: () => api.getLead(id),
    enabled: Boolean(id),
  });
}

export function useLeadEnrichmentStatus(id: string, enabled = true) {
  return useQuery({
    queryKey: ['lead', id, 'enrichment-status'],
    queryFn: () => api.getLeadEnrichmentStatus(id),
    enabled: Boolean(id) && enabled,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'QUEUED' || status === 'RUNNING' ? 1500 : false;
    },
  });
}

export function useUpdateLeadStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, nextFollowUpAt, note }: { id: string; status: string; nextFollowUpAt?: string; note?: string }) =>
      api.updateLeadStatus(id, status, nextFollowUpAt, note),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['leads'] });
      void qc.invalidateQueries({ queryKey: ['lead', vars.id] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
    },
  });
}
