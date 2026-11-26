import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';

export interface ExportableDecisionMakerLink {
  priority: number;
  relevanceToService?: string | null;
  decisionMaker: {
    id: string;
    fullName: string | null;
    jobTitle: string | null;
    department: string | null;
    seniority: string | null;
    businessEmail: string | null;
    emailStatus: string;
    workPhone: string | null;
    businessMobile: string | null;
    whatsappBusiness: string | null;
    phoneSource: string;
    personStatus: string;
    linkedinUrl: string | null;
    sourceUrl: string | null;
  };
}

export interface ExportableEvidence {
  id: string;
  service: string | null;
  signal: string;
  signalType: string;
  sourceUrl: string;
  sourceType: string;
  sourceLayer: number | null;
  sourceReliability: number | null;
  isVerified: boolean;
  dateFound: Date | string;
}

export interface ExportableLead {
  id: string;
  primaryService: string | null;
  secondaryService: string | null;
  crossSellService: string | null;
  leadScore: number;
  leadCategory: string | null;
  status: string;
  whyThisCompany: string | null;
  whatToSell: string | null;
  whoToContact: string | null;
  recommendedOpeningPitch: string | null;
  lastContactedAt: Date | string | null;
  createdAt: Date | string;
  company: {
    id: string;
    name: string;
    domain: string | null;
    website: string | null;
    city: string | null;
    area: string | null;
    industry: string | null;
    companySize: string | null;
    mainPhone: string | null;
    mainEmail: string | null;
  };
  assignedTo?: { id: string; name: string; email?: string } | null;
  decisionMakers?: ExportableDecisionMakerLink[];
  evidences?: ExportableEvidence[];
}

@Injectable()
export class ExportService {
  async buildWorkbook(leads: ExportableLead[]): Promise<ExcelJS.Workbook> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'INFA B2B Intelligence';
    workbook.created = new Date();

    // Sheet 1: Lead Summary
    const summarySheet = workbook.addWorksheet('Lead Summary');
    summarySheet.columns = [
      { header: 'Lead ID', key: 'leadId', width: 38 },
      { header: 'Company Name', key: 'companyName', width: 32 },
      { header: 'City', key: 'city', width: 16 },
      { header: 'Area', key: 'area', width: 22 },
      { header: 'Industry', key: 'industry', width: 22 },
      { header: 'Primary Service', key: 'primaryService', width: 20 },
      { header: 'Secondary Service', key: 'secondaryService', width: 20 },
      { header: 'Cross-Sell Service', key: 'crossSellService', width: 20 },
      { header: 'Lead Score', key: 'leadScore', width: 12 },
      { header: 'Category', key: 'leadCategory', width: 15 },
      { header: 'Status', key: 'status', width: 18 },
      { header: 'Assigned To', key: 'assignedTo', width: 24 },
      { header: 'Website', key: 'website', width: 28 },
      { header: 'Why This Company', key: 'whyThisCompany', width: 42 },
      { header: 'What To Sell', key: 'whatToSell', width: 40 },
      { header: 'Who To Contact', key: 'whoToContact', width: 32 },
      { header: 'Opening Pitch', key: 'recommendedOpeningPitch', width: 48 },
      { header: 'Created At', key: 'createdAt', width: 22 },
    ];
    summarySheet.getRow(1).font = { bold: true };

    // Sheet 2: Decision Makers
    const dmSheet = workbook.addWorksheet('Decision Makers');
    dmSheet.columns = [
      { header: 'Lead ID', key: 'leadId', width: 38 },
      { header: 'Company Name', key: 'companyName', width: 32 },
      { header: 'Full Name', key: 'fullName', width: 24 },
      { header: 'Job Title', key: 'jobTitle', width: 26 },
      { header: 'Department', key: 'department', width: 18 },
      { header: 'Seniority', key: 'seniority', width: 14 },
      { header: 'Business Email', key: 'businessEmail', width: 30 },
      { header: 'Email Status', key: 'emailStatus', width: 16 },
      { header: 'Work Phone', key: 'workPhone', width: 18 },
      { header: 'Business Mobile', key: 'businessMobile', width: 18 },
      { header: 'WhatsApp Business', key: 'whatsappBusiness', width: 18 },
      { header: 'Phone Source', key: 'phoneSource', width: 18 },
      { header: 'Person Status', key: 'personStatus', width: 16 },
      { header: 'Priority', key: 'priority', width: 10 },
      { header: 'LinkedIn URL', key: 'linkedinUrl', width: 34 },
      { header: 'Source URL', key: 'sourceUrl', width: 36 },
    ];
    dmSheet.getRow(1).font = { bold: true };

    // Sheet 3: Evidence
    const evSheet = workbook.addWorksheet('Evidence');
    evSheet.columns = [
      { header: 'Lead ID', key: 'leadId', width: 38 },
      { header: 'Company Name', key: 'companyName', width: 32 },
      { header: 'Service', key: 'service', width: 18 },
      { header: 'Signal', key: 'signal', width: 40 },
      { header: 'Signal Type', key: 'signalType', width: 20 },
      { header: 'Source Type', key: 'sourceType', width: 22 },
      { header: 'Source Layer', key: 'sourceLayer', width: 14 },
      { header: 'Reliability', key: 'sourceReliability', width: 12 },
      { header: 'Verified', key: 'isVerified', width: 10 },
      { header: 'Source URL', key: 'sourceUrl', width: 42 },
      { header: 'Date Found', key: 'dateFound', width: 22 },
    ];
    evSheet.getRow(1).font = { bold: true };

    const categoryCounts: Record<string, number> = {};
    const statusCounts: Record<string, number> = {};
    const serviceCounts: Record<string, number> = {};
    let scoreSum = 0;
    let totalDms = 0;
    let verifiedEmailDms = 0;

    for (const lead of leads) {
      summarySheet.addRow({
        leadId: lead.id,
        companyName: lead.company.name,
        city: lead.company.city ?? '',
        area: lead.company.area ?? '',
        industry: lead.company.industry ?? '',
        primaryService: lead.primaryService ?? '',
        secondaryService: lead.secondaryService ?? '',
        crossSellService: lead.crossSellService ?? '',
        leadScore: lead.leadScore,
        leadCategory: lead.leadCategory ?? '',
        status: lead.status,
        assignedTo: lead.assignedTo?.name ?? '',
        website: lead.company.website ?? '',
        whyThisCompany: lead.whyThisCompany ?? '',
        whatToSell: lead.whatToSell ?? '',
        whoToContact: lead.whoToContact ?? '',
        recommendedOpeningPitch: lead.recommendedOpeningPitch ?? '',
        createdAt: new Date(lead.createdAt).toISOString(),
      });

      scoreSum += lead.leadScore || 0;
      const cat = lead.leadCategory || 'UNSCORED';
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
      statusCounts[lead.status] = (statusCounts[lead.status] || 0) + 1;
      if (lead.primaryService) {
        serviceCounts[lead.primaryService] = (serviceCounts[lead.primaryService] || 0) + 1;
      }

      for (const link of lead.decisionMakers ?? []) {
        const dm = link.decisionMaker;
        totalDms += 1;
        if (dm.emailStatus === 'VERIFIED') {
          verifiedEmailDms += 1;
        }
        dmSheet.addRow({
          leadId: lead.id,
          companyName: lead.company.name,
          fullName: dm.fullName ?? '',
          jobTitle: dm.jobTitle ?? '',
          department: dm.department ?? '',
          seniority: dm.seniority ?? '',
          businessEmail: dm.businessEmail ?? '',
          emailStatus: dm.emailStatus,
          workPhone: dm.workPhone ?? '',
          businessMobile: dm.businessMobile ?? '',
          whatsappBusiness: dm.whatsappBusiness ?? '',
          phoneSource: dm.phoneSource,
          personStatus: dm.personStatus,
          priority: link.priority,
          linkedinUrl: dm.linkedinUrl ?? '',
          sourceUrl: dm.sourceUrl ?? '',
        });
      }

      for (const ev of lead.evidences ?? []) {
        evSheet.addRow({
          leadId: lead.id,
          companyName: lead.company.name,
          service: ev.service ?? '',
          signal: ev.signal,
          signalType: ev.signalType,
          sourceType: ev.sourceType,
          sourceLayer: ev.sourceLayer ?? '',
          sourceReliability: ev.sourceReliability ?? '',
          isVerified: ev.isVerified ? 'Yes' : 'No',
          sourceUrl: ev.sourceUrl,
          dateFound: new Date(ev.dateFound).toISOString(),
        });
      }
    }

    // Sheet 4: Summary Stats
    const statsSheet = workbook.addWorksheet('Summary Stats');
    statsSheet.columns = [
      { header: 'Metric', key: 'metric', width: 34 },
      { header: 'Value', key: 'value', width: 22 },
    ];
    statsSheet.getRow(1).font = { bold: true };

    const avgScore = leads.length > 0 ? Number((scoreSum / leads.length).toFixed(2)) : 0;
    statsSheet.addRow({ metric: 'Total Exported Leads', value: leads.length });
    statsSheet.addRow({ metric: 'Average Lead Score', value: avgScore });
    statsSheet.addRow({ metric: 'Total Decision Makers', value: totalDms });
    statsSheet.addRow({ metric: 'Verified Emails', value: verifiedEmailDms });

    for (const [cat, count] of Object.entries(categoryCounts)) {
      statsSheet.addRow({ metric: `Category: ${cat}`, value: count });
    }
    for (const [svc, count] of Object.entries(serviceCounts)) {
      statsSheet.addRow({ metric: `Service: ${svc}`, value: count });
    }
    for (const [st, count] of Object.entries(statusCounts)) {
      statsSheet.addRow({ metric: `Status: ${st}`, value: count });
    }

    return workbook;
  }

  private escapeCsvCell(value: unknown): string {
    const raw = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(raw)) {
      return `"${raw.replace(/"/g, '""')}"`;
    }
    return raw;
  }

  buildCsv(leads: ExportableLead[]): Buffer {
    const headers = [
      'Lead ID',
      'Company Name',
      'City',
      'Area',
      'Industry',
      'Primary Service',
      'Secondary Service',
      'Lead Score',
      'Category',
      'Status',
      'Assigned To',
      'Primary DM Name',
      'Primary DM Title',
      'Primary DM Email',
      'Primary DM Phone',
      'Website',
      'Created At',
    ];

    const lines: string[] = [headers.map((h) => this.escapeCsvCell(h)).join(',')];

    for (const lead of leads) {
      const primaryDm = lead.decisionMakers?.[0]?.decisionMaker;
      const row = [
        lead.id,
        lead.company.name,
        lead.company.city ?? '',
        lead.company.area ?? '',
        lead.company.industry ?? '',
        lead.primaryService ?? '',
        lead.secondaryService ?? '',
        lead.leadScore,
        lead.leadCategory ?? '',
        lead.status,
        lead.assignedTo?.name ?? '',
        primaryDm?.fullName ?? '',
        primaryDm?.jobTitle ?? '',
        primaryDm?.businessEmail ?? '',
        primaryDm?.businessMobile ?? primaryDm?.workPhone ?? '',
        lead.company.website ?? '',
        new Date(lead.createdAt).toISOString(),
      ];
      lines.push(row.map((c) => this.escapeCsvCell(c)).join(','));
    }

    return Buffer.from(lines.join('\r\n'), 'utf-8');
  }

  async exportLeads(
    leads: ExportableLead[],
    format: 'xlsx' | 'csv' = 'xlsx',
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    const timestamp = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      return {
        buffer: this.buildCsv(leads),
        contentType: 'text/csv; charset=utf-8',
        filename: `infa-leads-${timestamp}.csv`,
      };
    }

    const workbook = await this.buildWorkbook(leads);
    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: `infa-leads-${timestamp}.xlsx`,
    };
  }
}