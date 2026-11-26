import { Sparkles, Target, UserCheck, MessageSquareQuote } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export function SalesIntelBox({
  summary,
  whyThisCompany,
  whatToSell,
  whoToContact,
  openingPitch,
}: {
  summary: string | null;
  whyThisCompany: string | null;
  whatToSell: string | null;
  whoToContact: string | null;
  openingPitch: string | null;
}) {
  return (
    <div className="space-y-4">
      {summary && (
        <Card className="border-primary/20 bg-primary/5">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-primary" />
              Sales Intelligence Summary
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-foreground">{summary}</CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Target className="h-4 w-4 text-primary" />
              Why This Company?
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {whyThisCompany || 'Insufficient evidence recorded yet.'}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Sparkles className="h-4 w-4 text-primary" />
              What To Sell?
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {whatToSell || 'Insufficient evidence recorded yet.'}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <UserCheck className="h-4 w-4 text-primary" />
              Who To Contact?
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {whoToContact || 'No verified decision maker identified yet.'}
          </CardContent>
        </Card>
      </div>

      <Card className="border-emerald-200 bg-emerald-50/50">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm text-emerald-900">
            <MessageSquareQuote className="h-4 w-4 text-emerald-700" />
            What To Say (Evidence-Backed Opening Pitch)
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-emerald-950 whitespace-pre-line">
          {openingPitch || 'Insufficient evidence to generate pitch.'}
        </CardContent>
      </Card>
    </div>
  );
}