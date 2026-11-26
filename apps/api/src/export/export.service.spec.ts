import * as ExcelJS from 'exceljs';
import { ExportableLead, ExportService } from './export.service';

describe('ExportService', () => {
  let service: ExportService;

  const sampleLeads: ExportableLead[] = [
    {
      id: 'lead-1',
      primaryService: 'FBR_INVOICING',
      secondaryService: 'WMS',
      crossSellService: 'ERP_INTEGRATION',
      leadScore: 88,
      leadCategory: 'HOT',
      status: 'QUALIFIED',
      whyThisCompany: 'Active FBR Tier-1 pharma manufacturer in Korangi.',
      whatToSell: 'FBR Digital Invoicing bridge + FEFO WMS.',
      whoToContact: 'Kamran Qureshi (CFO)',
      recommendedOpeningPitch: 'Automate FBR e-invoicing with zero dispatch disruption.',
      lastContactedAt: null,
      createdAt: new Date('2026-11-26T00:00:00Z'),
      company: {
        id: 'comp-1',
        name: 'Indus Care Pharmaceuticals (Pvt.) Ltd.',
        domain: 'induscarepharma.com.pk',
        website: 'https://induscarepharma.com.pk',
        city: 'Karachi',
        area: 'Korangi Industrial Area',
        industry: 'Pharmaceuticals',
        companySize: '201-500',
        mainPhone: '+92-21-35061280',
        mainEmail: 'info@induscarepharma.com.pk',
      },
      assignedTo: { id: 'rep-1', name: 'Hamza Khan', email: 'sales@infotech.com.pk' },
      decisionMakers: [
        {
          priority: 1,
          decisionMaker: {
            id: 'dm-1',
            fullName: 'Kamran Qureshi',
            jobTitle: 'Chief Financial Officer',
            department: 'Finance',
            seniority: 'C-Level',
            businessEmail: 'kamran.qureshi@induscarepharma.com.pk',
            emailStatus: 'VERIFIED',
            workPhone: '+92-21-35061280',
            businessMobile: '+92-300-8241901',
            whatsappBusiness: null,
            phoneSource: 'PUBLICLY_LISTED',
            personStatus: 'VERIFIED',
            linkedinUrl: 'https://linkedin.com/in/kamran-qureshi-cfo',
            sourceUrl: 'https://induscarepharma.com.pk/leadership',
          },
        },
      ],
      evidences: [
        {
          id: 'ev-1',
          service: 'FBR_INVOICING',
          signal: 'Hiring ERP & FBR Tax Officer',
          signalType: 'JOB_POSTING',
          sourceUrl: 'https://www.rozee.pk/indus-care-pharma-erp-tax-officer',
          sourceType: 'LAYER_G_JOBS',
          sourceLayer: 7,
          sourceReliability: 0.85,
          isVerified: true,
          dateFound: new Date('2026-11-25T10:00:00Z'),
        },
      ],
    },
  ];

  beforeEach(() => {
    service = new ExportService();
  });

  it('builds a 4-sheet Excel workbook with Lead Summary, Decision Makers, Evidence, and Summary Stats', async () => {
    const result = await service.exportLeads(sampleLeads, 'xlsx');

    expect(result.contentType).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(result.filename).toMatch(/^infa-leads-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(Buffer.isBuffer(result.buffer)).toBe(true);
    expect(result.buffer.length).toBeGreaterThan(0);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(result.buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);

    const sheetNames = workbook.worksheets.map((ws) => ws.name);
    expect(sheetNames).toEqual([
      'Lead Summary',
      'Decision Makers',
      'Evidence',
      'Summary Stats',
    ]);

    const summarySheet = workbook.getWorksheet('Lead Summary');
    expect(summarySheet?.rowCount).toBe(2);
    expect(summarySheet?.getRow(2).getCell(2).value).toBe(
      'Indus Care Pharmaceuticals (Pvt.) Ltd.',
    );

    const dmSheet = workbook.getWorksheet('Decision Makers');
    expect(dmSheet?.rowCount).toBe(2);
    expect(dmSheet?.getRow(2).getCell(3).value).toBe('Kamran Qureshi');

    const evSheet = workbook.getWorksheet('Evidence');
    expect(evSheet?.rowCount).toBe(2);
    expect(evSheet?.getRow(2).getCell(4).value).toBe('Hiring ERP & FBR Tax Officer');

    const statsSheet = workbook.getWorksheet('Summary Stats');
    expect(statsSheet?.rowCount).toBeGreaterThanOrEqual(5);
  });

  it('generates valid CSV export buffer', async () => {
    const result = await service.exportLeads(sampleLeads, 'csv');
    expect(result.contentType).toBe('text/csv; charset=utf-8');
    expect(result.filename).toMatch(/\.csv$/);
    const text = result.buffer.toString('utf-8');
    expect(text).toContain('Lead ID,Company Name');
    expect(text).toContain('Indus Care Pharmaceuticals (Pvt.) Ltd.');
    expect(text).toContain('Kamran Qureshi');
  });
});