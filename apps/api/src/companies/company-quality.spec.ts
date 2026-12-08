import { assessCompanyQuality, assessContactQuality } from './company-quality';

describe('company data quality gates', () => {
  it('marks article/listicle search records for review', () => {
    const result = assessCompanyQuality({
      name: 'List of 34 Contract Manufacturers Startups in Karachi',
      website: 'https://example.com/list',
      domain: 'example.com',
      sourceUrls: ['https://example.com/list'],
      primarySource: 'LAYER_E_SEARCH',
      sourceReliability: 0.9,
      lastVerifiedAt: new Date(),
    });

    expect(result.status).toBe('REVIEW_REQUIRED');
    expect(result.isSalesReady).toBe(false);
  });

  it('marks research and government domains for review even when the title looks like a company', () => {
    const result = assessCompanyQuality({
      name: 'Port of Karachi',
      website: 'https://www.icontainers.com/ports/karachi',
      domain: 'icontainers.com',
      sourceUrls: ['https://www.icontainers.com/ports/karachi'],
      sourceReliability: 0.9,
      lastVerifiedAt: new Date(),
    });

    expect(result.status).toBe('REVIEW_REQUIRED');
    expect(result.isSalesReady).toBe(false);
  });

  it('requires source and verifier state before labeling a contact verified', () => {
    const result = assessContactQuality({
      fullName: 'Ali Raza',
      sourceUrl: 'https://example.com/team',
      sourceReliability: 0.9,
      personStatus: 'PROBABLE_MATCH',
      emailStatus: 'LIKELY_VALID',
      lastVerifiedAt: new Date(),
    });

    expect(result.status).toBe('LIKELY');
    expect(result.label).not.toBe('Verified contact');
  });

  it('does not treat an unnamed company route as a valid decision maker', () => {
    const result = assessContactQuality({
      fullName: null,
      sourceUrl: 'https://example.com/contact',
      personStatus: 'UNVERIFIED',
      emailStatus: 'LIKELY_VALID',
      lastVerifiedAt: new Date(),
    });

    expect(result.status).toBe('UNVERIFIED');
    expect(result.reasons).toContain('No named person was observed; use the company contact route instead.');
  });
});
