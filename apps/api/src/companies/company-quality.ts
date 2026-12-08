export type RecordQualityStatus = 'VERIFIED' | 'LIKELY' | 'REVIEW_REQUIRED';
export type ContactQualityStatus = 'VERIFIED' | 'LIKELY' | 'UNVERIFIED';

const LISTICLE_MARKERS = [
  'list of ',
  'top ',
  'directory',
  'market report',
  'market trends',
  'comprehensive overview',
  'startups in ',
  'companies in ',
  'members list',
];

const NON_COMPANY_DOMAINS = new Set([
  'businesslist.pk',
  'ensun.io',
  'graana.com',
  'icontainers.com',
  'pakbusinessworld.com',
  'pdfcoffee.com',
  'tdap.gov.pk',
  'tracedataresearch.com',
  'tracxn.com',
  'fbati.com',
  'thelandofpurepeople.com',
  'hazirco.com',
]);

function hostname(value: string | null | undefined): string {
  if (!value) return '';
  try {
    return new URL(value.includes('://') ? value : `https://${value}`)
      .hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function stale(value: unknown, due: unknown): boolean {
  const now = Date.now();
  const dueDate = due ? new Date(String(due)).getTime() : Number.NaN;
  if (Number.isFinite(dueDate)) return dueDate <= now;
  if (!value) return true;
  const verified = new Date(String(value)).getTime();
  return !Number.isFinite(verified) || now - verified > 90 * 86400000;
}

export function assessCompanyQuality(company: {
  name?: string | null;
  domain?: string | null;
  website?: string | null;
  sourceUrls?: string[] | null;
  primarySource?: string | null;
  sourceReliability?: number | null;
  lastVerifiedAt?: Date | string | null;
  nextVerificationDue?: Date | string | null;
}) {
  const name = String(company.name ?? '').trim().toLowerCase();
  const urls = (company.sourceUrls ?? []).filter(Boolean);
  const domains = [company.domain, company.website, ...urls].map(hostname).filter(Boolean);
  const listicle = LISTICLE_MARKERS.some((marker) => name.includes(marker));
  const directory = domains.some((domain) =>
    [...NON_COMPANY_DOMAINS].some((blocked) => domain === blocked || domain.endsWith(`.${blocked}`)),
  );
  const hasCanonicalSource = Boolean(company.website || company.domain) && urls.length > 0;
  const reliability = company.sourceReliability ?? 0;
  const isStale = stale(company.lastVerifiedAt, company.nextVerificationDue);
  const reasons: string[] = [];

  if (listicle) reasons.push('The name looks like a list/article, not a company record.');
  if (directory) reasons.push('The source domain is a directory or research publisher.');
  if (!hasCanonicalSource) reasons.push('No canonical company website and source evidence pair.');
  if (isStale) reasons.push('Verification is missing or older than the freshness window.');

  const status: RecordQualityStatus =
    listicle || directory || !hasCanonicalSource
      ? 'REVIEW_REQUIRED'
      : reliability >= 0.85 && !isStale
        ? 'VERIFIED'
        : 'LIKELY';

  return {
    status,
    isSalesReady: status !== 'REVIEW_REQUIRED',
    isStale,
    reasons,
    sourceCount: urls.length,
    label: status === 'VERIFIED' ? 'Verified source set' : status === 'LIKELY' ? 'Likely, review freshness' : 'Review required',
  };
}

export function assessContactQuality(dm: {
  fullName?: string | null;
  sourceUrl?: string | null;
  sourceReliability?: number | null;
  personStatus?: string | null;
  emailStatus?: string | null;
  lastVerifiedAt?: Date | string | null;
  nextVerificationDue?: Date | string | null;
}) {
  const hasSource = Boolean(dm.sourceUrl);
  const hasNamedPerson = Boolean(String(dm.fullName ?? '').trim());
  const isStale = stale(dm.lastVerifiedAt, dm.nextVerificationDue);
  const verified = hasNamedPerson && dm.personStatus === 'VERIFIED' && dm.emailStatus === 'VERIFIED' && !isStale;
  const likely = hasNamedPerson && hasSource && !isStale && (dm.personStatus === 'PROBABLE_MATCH' || dm.emailStatus === 'LIKELY_VALID');
  const status: ContactQualityStatus = verified ? 'VERIFIED' : likely ? 'LIKELY' : 'UNVERIFIED';
  const reasons: string[] = [];
  if (!hasSource) reasons.push('No public source URL was recorded.');
  if (!hasNamedPerson) reasons.push('No named person was observed; use the company contact route instead.');
  if (dm.personStatus !== 'VERIFIED') reasons.push('Person identity is not fully verified.');
  if (dm.emailStatus !== 'VERIFIED') reasons.push('Email is not verified by the configured verifier.');
  if (isStale) reasons.push('Contact verification is stale or missing.');
  return {
    status,
    isStale,
    reasons,
    label: status === 'VERIFIED' ? 'Verified contact' : status === 'LIKELY' ? 'Likely match' : 'Unverified contact',
  };
}
