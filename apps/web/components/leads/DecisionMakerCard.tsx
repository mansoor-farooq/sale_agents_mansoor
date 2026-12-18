import { Mail, Phone, MessageSquare, ExternalLink, UserCheck, AlertTriangle } from 'lucide-react';
import type { DecisionMakerItem } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export function DecisionMakerCard({
  dm,
  priority,
  relevance,
  onVerify,
}: {
  dm: DecisionMakerItem;
  priority?: number;
  relevance?: string | null;
  onVerify?: (id: string) => void;
}) {
  const emailBadgeClass =
    dm.emailStatus === 'VERIFIED'
      ? 'bg-emerald-100 text-emerald-800'
      : dm.emailStatus === 'LIKELY_VALID'
        ? 'bg-amber-100 text-amber-800'
        : dm.emailStatus === 'INVALID'
          ? 'bg-red-100 text-red-800'
          : 'bg-slate-100 text-slate-700';

  const isFallback = !dm.fullName;
  const isManagerFallback = Boolean(dm.sourceType?.endsWith('_MANAGER_FALLBACK'));
  const contactQuality = dm.quality;
  const qualityClass =
    contactQuality?.status === 'VERIFIED'
      ? 'bg-emerald-100 text-emerald-800'
      : contactQuality?.status === 'LIKELY'
        ? 'bg-amber-100 text-amber-800'
        : 'bg-slate-100 text-slate-700';

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">
              {dm.fullName || 'Fallback Contact Route'}
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              {dm.jobTitle || 'Role Unverified'}
              {dm.department ? ` • ${dm.department}` : ''}
            </p>
          </div>
          {priority && <Badge variant="secondary">DM #{priority}</Badge>}
          {isManagerFallback && (
            <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">
              Manager fallback
            </Badge>
          )}
          {contactQuality && (
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${qualityClass}`}>
              {contactQuality.label}
            </span>
          )}
        </div>
        {relevance && (
          <p className="text-xs text-primary/90 mt-1">{relevance}</p>
        )}
      </CardHeader>
      <CardContent className="space-y-2.5 text-xs flex-1">
        {isFallback && (
          <div className="flex items-center gap-1.5 rounded bg-amber-50 p-2 text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>Unnamed contact route — review the company profile before outreach</span>
          </div>
        )}

        {isManagerFallback && (
          <div className="flex items-center gap-1.5 rounded bg-amber-50 p-2 text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              Named manager fallback — executive leadership was not publicly observed; verify before outreach
            </span>
          </div>
        )}

        {contactQuality && contactQuality.status !== 'VERIFIED' && (
          <div className="rounded bg-amber-50 p-2 text-[11px] text-amber-800">
            {contactQuality.reasons[0] || 'Keep this contact in review before outreach.'}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Mail className="h-3.5 w-3.5" />
            <span className="truncate text-foreground">
              {dm.businessEmail || 'NOT FOUND'}
            </span>
          </span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${emailBadgeClass}`}>
            {dm.emailStatus}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-muted-foreground">
          <Phone className="h-3.5 w-3.5" />
          <span className="text-foreground">
            {dm.workPhone || dm.businessMobile || 'NOT FOUND'}
          </span>
          <Badge variant="outline" className="ml-auto text-[10px]">
            {dm.phoneSource}
          </Badge>
        </div>

        {dm.whatsappBusiness && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <MessageSquare className="h-3.5 w-3.5 text-emerald-600" />
            <span className="text-foreground">WhatsApp: {dm.whatsappBusiness}</span>
          </div>
        )}

        {dm.fieldEvidence && Object.keys(dm.fieldEvidence).length > 0 && (
          <div className="space-y-1 rounded border bg-slate-50 p-2">
            {Object.entries(dm.fieldEvidence).map(([field, evidence]) => (
              <p key={field} className="text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">{field.replace('person.', '')}:</span> {evidence.value} · {evidence.status}
                {' '}<a href={evidence.sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline">source excerpt</a>
                <span className="mt-0.5 block">“{evidence.excerpt}”</span>
              </p>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t text-muted-foreground">
          <span>{dm.sourceType || 'Source'}</span>
          <div className="flex items-center gap-2">
            {dm.linkedinUrl && (
              <a
                href={dm.linkedinUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                LinkedIn <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {dm.sourceUrl && (
              <a
                href={dm.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                Source <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        {onVerify && dm.personStatus !== 'VERIFIED' && (
          <Button
            size="sm"
            variant="outline"
            className="w-full mt-2 gap-1.5"
            onClick={() => onVerify(dm.id)}
          >
            <UserCheck className="h-3.5 w-3.5" />
            Confirm person &amp; role
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
