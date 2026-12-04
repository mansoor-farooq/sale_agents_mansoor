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

  it('requires source and verifier state before labeling a contact verified', () => {
    const result = assessContactQuality({
      sourceUrl: 'https://example.com/team',
      sourceReliability: 0.9,
      personStatus: 'PROBABLE_MATCH',
      emailStatus: 'LIKELY_VALID',
      lastVerifiedAt: new Date(),
    });

    expect(result.status).toBe('LIKELY');
    expect(result.label).not.toBe('Verified contact');
  });
});
