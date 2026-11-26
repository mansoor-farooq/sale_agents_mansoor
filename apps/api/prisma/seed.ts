import {
  EmailStatus,
  LeadCategory,
  LeadStatus,
  PersonStatus,
  PhoneSource,
  Prisma,
  PrismaClient,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding INFA database...');

  // 1. Default Organization
  const org = await prisma.organization.upsert({
    where: { slug: 'infotech-solutions' },
    update: {
      name: 'InfoTech Solutions',
      isActive: true,
    },
    create: {
      name: 'InfoTech Solutions',
      slug: 'infotech-solutions',
      settings: {
        country: 'Pakistan',
        defaultCity: 'Karachi',
        currency: 'PKR',
        timezone: 'Asia/Karachi',
      },
      isActive: true,
    },
  });

  // 2. Seed 4 Users
  const seedUsers: Array<{
    email: string;
    password: string;
    name: string;
    role: UserRole;
  }> = [
    {
      email: 'super@infotech.com.pk',
      password: 'SuperAdmin123!',
      name: 'Tariq Mahmood',
      role: UserRole.SUPER_ADMIN,
    },
    {
      email: 'manager@infotech.com.pk',
      password: 'Manager123!',
      name: 'Ayesha Siddiqui',
      role: UserRole.SALES_MANAGER,
    },
    {
      email: 'researcher@infotech.com.pk',
      password: 'Researcher123!',
      name: 'Bilal Ahmed',
      role: UserRole.RESEARCHER,
    },
    {
      email: 'sales@infotech.com.pk',
      password: 'Sales123!',
      name: 'Hamza Khan',
      role: UserRole.SALES_REP,
    },
  ];

  const userMap = new Map<string, string>();
  for (const u of seedUsers) {
    const passwordHash = await bcrypt.hash(u.password, 12);
    const user = await prisma.user.upsert({
      where: {
        email_orgId: {
          email: u.email,
          orgId: org.id,
        },
      },
      update: {
        name: u.name,
        role: u.role,
        passwordHash,
        isActive: true,
      },
      create: {
        orgId: org.id,
        email: u.email,
        name: u.name,
        role: u.role,
        passwordHash,
        isActive: true,
      },
    });
    userMap.set(u.email, user.id);
  }

  // 3. Seed 9 ServiceConfigs
  const serviceConfigs = [
    {
      code: 'FBR_INVOICING',
      name: 'FBR Digital Invoicing & Tax Compliance',
      description:
        'Automated FBR POS/DI API integration, e-invoicing, sales tax reconciliation, and ERP fiscal bridge.',
      sortOrder: 1,
      dmRoles: ['CFO', 'Head of Finance', 'Finance Director', 'IT Manager', 'Managing Director'],
      signals: [
        'FBR Active Taxpayer List (ATL) registered',
        'High-volume B2B/B2C GST invoicing',
        'Manual Excel or legacy ERP billing workflow',
        'Job postings for tax/accounts automation or ERP billing',
      ],
      qualificationRules: {
        minEmployees: 20,
        requiredEvidenceCount: 1,
        industryBoosts: ['Pharmaceuticals', 'FMCG Distribution', 'Textiles'],
      },
    },
    {
      code: 'ECOMMERCE',
      name: 'B2B & D2C E-Commerce Platform',
      description:
        'Custom B2B dealer portals, D2C storefronts, local payment gateways, and COD/courier automation.',
      sortOrder: 2,
      dmRoles: ['Head of Digital', 'E-Commerce Manager', 'Sales Director', 'CEO', 'Marketing Head'],
      signals: [
        'Catalog-heavy business without online ordering portal',
        'Reliance on WhatsApp/phone orders for retail or dealers',
        'Outdated static website with no cart or checkout',
        'Active social media marketing driving manual inquiries',
      ],
      qualificationRules: {
        minEmployees: 15,
        requiredEvidenceCount: 1,
        industryBoosts: ['Textiles', 'FMCG Distribution', 'Retail'],
      },
    },
    {
      code: 'WMS',
      name: 'Warehouse Management System (WMS)',
      description:
        'Barcode/RFID inventory tracking, batch & expiry control, bin management, and dispatch optimization.',
      sortOrder: 3,
      dmRoles: ['Supply Chain Director', 'Head of Warehousing', 'COO', 'Operations Manager', 'IT Head'],
      signals: [
        'Multiple warehouses or cold-chain/industrial storage hubs',
        'Batch/lot/expiry compliance requirements (DRAP/ISO)',
        'High SKU count with manual stock reconciliation',
        'Industrial estate location (SITE, Korangi, Port Qasim)',
      ],
      qualificationRules: {
        minEmployees: 30,
        requiredEvidenceCount: 1,
        industryBoosts: ['Logistics & Warehousing', 'Pharmaceuticals', 'FMCG Distribution'],
      },
    },
    {
      code: 'ORDER_BOOKING',
      name: 'Field Sales & Order Booking App',
      description:
        'Mobile order-booking app for field sales teams, GPS route tracking, dealer credit limits, and instant invoicing.',
      sortOrder: 4,
      dmRoles: ['National Sales Manager', 'Head of Distribution', 'Commercial Director', 'CEO'],
      signals: [
        'Large distributor/dealer network across Karachi and Sindh',
        'Field sales force hiring (Territory Sales Officers / Order Bookers)',
        'Paper-based or WhatsApp secondary sales reporting',
      ],
      qualificationRules: {
        minEmployees: 25,
        requiredEvidenceCount: 1,
        industryBoosts: ['FMCG Distribution', 'Pharmaceuticals'],
      },
    },
    {
      code: 'ERP_INTEGRATION',
      name: 'ERP Implementation & Integration',
      description:
        'End-to-end ERP integration (SAP, Odoo, Dynamics, custom bridges) unifying finance, procurement, and production.',
      sortOrder: 5,
      dmRoles: ['CIO', 'IT Director', 'CFO', 'COO', 'Managing Director'],
      signals: [
        'Disconnected accounting, HR, and inventory tools',
        'Rapid headcount or multi-branch expansion',
        'Job postings mentioning SAP, Oracle, Odoo, or ERP migration',
      ],
      qualificationRules: {
        minEmployees: 50,
        requiredEvidenceCount: 2,
        industryBoosts: ['Textiles', 'Pharmaceuticals', 'Marble & Granite'],
      },
    },
    {
      code: 'WEBSITE_DEV',
      name: 'Corporate Web Platform & Lead Portal',
      description:
        'Modern high-trust corporate web presence, export buyer portals, SEO structure, and inquiry capture.',
      sortOrder: 6,
      dmRoles: ['Marketing Director', 'Export Manager', 'Managing Director', 'CEO'],
      signals: [
        'No website or broken SSL/non-responsive legacy site',
        'Export-oriented business missing international catalog UX',
        'Zero structured product specification pages',
      ],
      qualificationRules: {
        minEmployees: 10,
        requiredEvidenceCount: 1,
        industryBoosts: ['Marble & Granite', 'Textiles'],
      },
    },
    {
      code: 'MOBILE_APP',
      name: 'Enterprise & Customer Mobile Applications',
      description:
        'Cross-platform iOS/Android apps for customers, fleet drivers, field engineers, and dealer self-service.',
      sortOrder: 7,
      dmRoles: ['Head of Product', 'IT Manager', 'Operations Director', 'CEO'],
      signals: [
        'High-frequency customer or fleet interaction workflow',
        'No Android/iOS presence for tracking or service requests',
        'Dispatch/delivery coordination done over calls',
      ],
      qualificationRules: {
        minEmployees: 25,
        requiredEvidenceCount: 1,
        industryBoosts: ['Logistics & Warehousing', 'FMCG Distribution'],
      },
    },
    {
      code: 'CLOUD_INFRA',
      name: 'Cloud Migration, DevOps & Security',
      description:
        'AWS/Azure cloud architecture, on-prem server migration, automated backups, and zero-downtime CI/CD.',
      sortOrder: 8,
      dmRoles: ['CTO', 'Head of IT', 'Infrastructure Manager', 'COO'],
      signals: [
        'On-premise legacy servers or frequent portal downtime',
        'Multi-branch connectivity bottlenecks',
        'Compliance or disaster-recovery modernization initiatives',
      ],
      qualificationRules: {
        minEmployees: 40,
        requiredEvidenceCount: 1,
        industryBoosts: ['Pharmaceuticals', 'Logistics & Warehousing', 'Textiles'],
      },
    },
    {
      code: 'CUSTOM_SOFTWARE',
      name: 'Bespoke Enterprise Software & AI Automation',
      description:
        'Tailored workflow automation, custom portals, AI document processing, and industry-specific platforms.',
      sortOrder: 9,
      dmRoles: ['CEO', 'Managing Director', 'Head of Operations', 'IT Director'],
      signals: [
        'Unique operational bottlenecks not solved by off-the-shelf SaaS',
        'Manual document/export compliance handling',
        'High-volume repetitive back-office workflows',
      ],
      qualificationRules: {
        minEmployees: 20,
        requiredEvidenceCount: 1,
        industryBoosts: ['Marble & Granite', 'Logistics & Warehousing', 'Pharmaceuticals'],
      },
    },
  ];

  for (const svc of serviceConfigs) {
    await prisma.serviceConfig.upsert({
      where: {
        code_orgId: {
          code: svc.code,
          orgId: org.id,
        },
      },
      update: {
        name: svc.name,
        description: svc.description,
        signals: svc.signals as Prisma.InputJsonValue,
        dmRoles: svc.dmRoles as Prisma.InputJsonValue,
        qualificationRules: svc.qualificationRules as Prisma.InputJsonValue,
        sortOrder: svc.sortOrder,
        isActive: true,
      },
      create: {
        orgId: org.id,
        code: svc.code,
        name: svc.name,
        description: svc.description,
        signals: svc.signals as Prisma.InputJsonValue,
        dmRoles: svc.dmRoles as Prisma.InputJsonValue,
        qualificationRules: svc.qualificationRules as Prisma.InputJsonValue,
        sortOrder: svc.sortOrder,
        isActive: true,
      },
    });
  }

  // 4. Seed 9 SourceConfigs (LAYER_A_INTERNAL through LAYER_I_B2B)
  const sourceConfigs = [
    {
      code: 'LAYER_A_INTERNAL',
      name: 'Internal CRM & Historical Knowledge Graph',
      layer: 1,
      reliabilityScore: 0.95,
      rateLimit: { requestsPerMinute: 120, burst: 30 },
      apiKeyRef: null,
    },
    {
      code: 'LAYER_B_REGISTRIES',
      name: 'Pakistan Corporate Registries (SECP & FBR ATL)',
      layer: 2,
      reliabilityScore: 0.92,
      rateLimit: { requestsPerMinute: 20, burst: 5 },
      apiKeyRef: 'FBR_ATL_API_KEY',
    },
    {
      code: 'LAYER_C_CHAMBERS',
      name: 'Chambers & Industry Associations (KCCI, PPMA, APTMA)',
      layer: 3,
      reliabilityScore: 0.88,
      rateLimit: { requestsPerMinute: 15, burst: 5 },
      apiKeyRef: null,
    },
    {
      code: 'LAYER_D_SEARCH',
      name: 'Web Search Intelligence (Serper & Brave Search)',
      layer: 4,
      reliabilityScore: 0.8,
      rateLimit: { requestsPerMinute: 10, burst: 3 },
      apiKeyRef: 'SERPER_API_KEY',
    },
    {
      code: 'LAYER_E_WEBSITE',
      name: 'Direct Company Website & Tech Stack Crawler',
      layer: 5,
      reliabilityScore: 0.9,
      rateLimit: { requestsPerMinute: 25, burst: 5 },
      apiKeyRef: null,
    },
    {
      code: 'LAYER_F_SOCIAL',
      name: 'Professional & Social Signals (LinkedIn / Facebook)',
      layer: 6,
      reliabilityScore: 0.78,
      rateLimit: { requestsPerMinute: 12, burst: 3 },
      apiKeyRef: null,
    },
    {
      code: 'LAYER_G_JOBS',
      name: 'Hiring & Tech Intent Signals (Rozee, Mustakbil, LinkedIn Jobs)',
      layer: 7,
      reliabilityScore: 0.82,
      rateLimit: { requestsPerMinute: 15, burst: 4 },
      apiKeyRef: null,
    },
    {
      code: 'LAYER_H_VERIFICATION',
      name: 'Email & Contact Verification (ZeroBounce / SMTP MX)',
      layer: 8,
      reliabilityScore: 0.94,
      rateLimit: { requestsPerMinute: 20, burst: 5 },
      apiKeyRef: 'ZEROBOUNCE_API_KEY',
    },
    {
      code: 'LAYER_I_B2B',
      name: 'Commercial B2B Data Enrichment (Apollo / Hunter)',
      layer: 9,
      reliabilityScore: 0.85,
      rateLimit: { requestsPerMinute: 10, burst: 2 },
      apiKeyRef: 'APOLLO_API_KEY',
    },
  ];

  for (const src of sourceConfigs) {
    await prisma.sourceConfig.upsert({
      where: {
        code_orgId: {
          code: src.code,
          orgId: org.id,
        },
      },
      update: {
        name: src.name,
        layer: src.layer,
        reliabilityScore: src.reliabilityScore,
        rateLimit: src.rateLimit,
        apiKeyRef: src.apiKeyRef,
        isActive: true,
      },
      create: {
        orgId: org.id,
        code: src.code,
        name: src.name,
        layer: src.layer,
        reliabilityScore: src.reliabilityScore,
        rateLimit: src.rateLimit,
        apiKeyRef: src.apiKeyRef,
        isActive: true,
      },
    });
  }

  // 5. Default ScoringConfig
  await prisma.scoringConfig.upsert({
    where: { orgId: org.id },
    update: {
      weights: {
        serviceNeedStrength: 0.25,
        companyFit: 0.25,
        decisionMakerReachability: 0.25,
        evidenceQuality: 0.25,
      },
      thresholds: {
        hot: 80,
        strong: 60,
        potential: 40,
      },
    },
    create: {
      orgId: org.id,
      weights: {
        serviceNeedStrength: 0.25,
        companyFit: 0.25,
        decisionMakerReachability: 0.25,
        evidenceQuality: 0.25,
      },
      thresholds: {
        hot: 80,
        strong: 60,
        potential: 40,
      },
    },
  });
  // 6. Seed 5 Sample Companies in Karachi with DecisionMakers, Evidence, ServiceOpportunities, and Leads
  const superAdminId = userMap.get('super@infotech.com.pk') ?? null;
  const salesRepId = userMap.get('sales@infotech.com.pk') ?? null;

  const sampleCompanies = [
    {
      name: 'Indus Care Pharmaceuticals (Pvt.) Ltd.',
      normalizedName: 'indus care pharmaceuticals',
      domain: 'induscarepharma.com.pk',
      website: 'https://induscarepharma.com.pk',
      hasWebsite: true,
      ntn: '4128903-4',
      secp_id: 'SECP-KHI-0084129',
      industry: 'Pharmaceuticals',
      subIndustry: 'Generic Formulations & Distribution',
      businessType: 'Manufacturer',
      companySize: '201-500',
      estimatedEmployees: 340,
      products: ['Tablets', 'Capsules', 'Syrups', 'Hospital Injectables'],
      brands: ['IndusCare', 'CareVita'],
      branchCount: 4,
      city: 'Karachi',
      area: 'Korangi Industrial Area',
      province: 'Sindh',
      fullAddress: 'Plot 24, Sector 15, Korangi Industrial Area, Karachi',
      websiteHasEcommerce: false,
      linkedinUrl: 'https://www.linkedin.com/company/indus-care-pharma',
      hasFacebookBusiness: true,
      hasWhatsappBusiness: true,
      whatsappNumber: '+92-300-8241901',
      existingERP: 'Tally ERP',
      techStackSignals: ['PHP', 'WordPress', 'Tally ERP', 'Excel'],
      hasWarehouse: true,
      warehouseCount: 3,
      hasDistributorNetwork: true,
      hasFieldSalesTeam: true,
      hasMultipleBranches: true,
      mainPhone: '+92-21-35061280',
      mainEmail: 'info@induscarepharma.com.pk',
      isSalesTaxRegistered: true,
      fbr_status: 'ACTIVE',
      sourceUrls: ['https://induscarepharma.com.pk', 'https://e.fbr.gov.pk/atl/indus-care-pharma'],
      primarySource: 'LAYER_B_REGISTRIES',
      sourceReliability: 0.92,
      serviceOpportunities: [
        {
          service: 'FBR_INVOICING',
          needStatus: 'CONFIRMED',
          confidence: 0.92,
          rationale: 'FBR Tier-1 pharma manufacturer hiring Tax & ERP Billing Officer for digital invoicing compliance.',
        },
        {
          service: 'WMS',
          needStatus: 'PROBABLE',
          confidence: 0.84,
          rationale: 'Batch-expiry tracking across 3 regional depots requires validated FEFO warehouse automation.',
        },
      ],
      primaryService: 'FBR_INVOICING',
      secondaryService: 'WMS',
      crossSellService: 'ERP_INTEGRATION',
      leadScore: 88,
      leadCategory: LeadCategory.HOT,
      leadStatus: LeadStatus.QUALIFIED,
      salesIntelligenceSummary:
        'High-intent pharmaceutical manufacturer in Korangi needing automated FBR digital invoicing and batch-controlled WMS across 3 depots.',
      whyThisCompany:
        'FBR Tier-1 active manufacturer with 340 staff, 3 regional warehouses, and active hiring for ERP/tax billing automation.',
      whatToSell: 'FBR Digital Invoicing bridge for Tally ERP + FEFO Warehouse Management System.',
      whoToContact: 'Kamran Qureshi (CFO) and Farhan Raza (Head of IT & Systems)',
      recommendedOpeningPitch:
        'We help DRAP-licensed pharma manufacturers in Korangi automate FBR Digital Invoicing directly from Tally/ERP without disrupting hospital dispatches.',
      decisionMakers: [
        {
          fullName: 'Kamran Qureshi',
          normalizedName: 'kamran qureshi',
          jobTitle: 'Chief Financial Officer',
          department: 'Finance',
          seniority: 'C-Level',
          businessEmail: 'kamran.qureshi@induscarepharma.com.pk',
          emailStatus: EmailStatus.VERIFIED,
          workPhone: '+92-21-35061280',
          businessMobile: '+92-300-8241901',
          phoneSource: PhoneSource.PUBLICLY_LISTED,
          personStatus: PersonStatus.VERIFIED,
          linkedinUrl: 'https://www.linkedin.com/in/kamran-qureshi-cfo',
          sourceUrl: 'https://induscarepharma.com.pk/leadership',
          sourceType: 'LAYER_E_WEBSITE',
          sourceReliability: 0.9,
          confidenceScore: 0.92,
          priority: 1,
        },
        {
          fullName: 'Farhan Raza',
          normalizedName: 'farhan raza',
          jobTitle: 'Head of IT & Systems',
          department: 'Information Technology',
          seniority: 'Head',
          businessEmail: 'farhan.raza@induscarepharma.com.pk',
          emailStatus: EmailStatus.VERIFIED,
          workPhone: '+92-21-35061285',
          businessMobile: '+92-321-2904411',
          phoneSource: PhoneSource.B2B_PROVIDER,
          personStatus: PersonStatus.VERIFIED,
          linkedinUrl: 'https://www.linkedin.com/in/farhan-raza-it',
          sourceUrl: 'https://www.linkedin.com/company/indus-care-pharma/people',
          sourceType: 'LAYER_F_SOCIAL',
          sourceReliability: 0.85,
          confidenceScore: 0.86,
          priority: 2,
        },
      ],
      evidences: [
        {
          service: 'FBR_INVOICING',
          signal: 'Active FBR Sales Tax & Tier-1 Manufacturing Status',
          signalType: 'TAX_REGISTRY',
          sourceUrl: 'https://e.fbr.gov.pk/atl/indus-care-pharma',
          sourceType: 'LAYER_B_REGISTRIES',
          sourceLayer: 2,
          sourceReliability: 0.95,
          rawText: 'Verified active taxpayer on FBR ATL with manufacturing GST registration in Karachi.',
          isVerified: true,
        },
        {
          service: 'FBR_INVOICING',
          signal: 'Hiring ERP & FBR Sales Tax Compliance Officer',
          signalType: 'JOB_POSTING',
          sourceUrl: 'https://www.rozee.pk/indus-care-pharma-erp-tax-officer',
          sourceType: 'LAYER_G_JOBS',
          sourceLayer: 7,
          sourceReliability: 0.85,
          rawText: 'Job description cites manual invoice reconciliation and FBR Digital Invoicing readiness.',
          isVerified: true,
        },
      ],
    },
    {
      name: 'Mehran Denim & Weaving Mills Ltd.',
      normalizedName: 'mehran denim and weaving mills',
      domain: 'mehrandenim.com.pk',
      website: 'https://mehrandenim.com.pk',
      hasWebsite: true,
      ntn: '2918472-1',
      secp_id: 'SECP-KHI-0051923',
      industry: 'Textiles',
      subIndustry: 'Denim Fabric & Apparel Exports',
      businessType: 'Exporter & Manufacturer',
      companySize: '501-1000',
      estimatedEmployees: 780,
      products: ['Selvedge Denim', 'Stretch Denim', 'Export Garments'],
      brands: ['Mehran Mills'],
      branchCount: 2,
      city: 'Karachi',
      area: 'SITE Industrial Area',
      province: 'Sindh',
      fullAddress: 'B-48, SITE Industrial Area, Manghopir Road, Karachi',
      websiteHasEcommerce: false,
      linkedinUrl: 'https://www.linkedin.com/company/mehran-denim-mills',
      hasFacebookBusiness: true,
      hasWhatsappBusiness: false,
      existingERP: 'Legacy FoxPro',
      techStackSignals: ['Legacy FoxPro', 'Static HTML', 'Microsoft Exchange'],
      hasWarehouse: true,
      warehouseCount: 2,
      hasDistributorNetwork: false,
      hasFieldSalesTeam: false,
      hasMultipleBranches: true,
      mainPhone: '+92-21-32578400',
      mainEmail: 'exports@mehrandenim.com.pk',
      isSalesTaxRegistered: true,
      fbr_status: 'ACTIVE',
      sourceUrls: ['https://mehrandenim.com.pk', 'https://aptma.org.pk/members/mehran-denim'],
      primarySource: 'LAYER_C_CHAMBERS',
      sourceReliability: 0.88,
      serviceOpportunities: [
        {
          service: 'ERP_INTEGRATION',
          needStatus: 'CONFIRMED',
          confidence: 0.9,
          rationale: 'Operating fragmented production floor sheets with legacy finance database; seeking unified ERP bridge.',
        },
        {
          service: 'ECOMMERCE',
          needStatus: 'POSSIBLE',
          confidence: 0.72,
          rationale: 'International buyers request digital swatch & B2B sample ordering portal.',
        },
      ],
      primaryService: 'ERP_INTEGRATION',
      secondaryService: 'ECOMMERCE',
      crossSellService: 'CLOUD_INFRA',
      leadScore: 83,
      leadCategory: LeadCategory.HOT,
      leadStatus: LeadStatus.VERIFIED,
      salesIntelligenceSummary:
        'Established SITE textile exporter running legacy accounting separate from loom and dyeing production tracking.',
      whyThisCompany:
        '780-employee APTMA member exporting to Europe/GCC with legacy FoxPro accounting and zero B2B buyer portal.',
      whatToSell: 'Phased ERP integration connecting yarn/loom production with finance + B2B buyer swatch portal.',
      whoToContact: 'Salman Lakhani (Director Operations) and Nadia Hussain (GM Finance)',
      recommendedOpeningPitch:
        'We help SITE denim mills integrate loom floor costing with export finance and give European buyers an online swatch portal.',
      decisionMakers: [
        {
          fullName: 'Salman Lakhani',
          normalizedName: 'salman lakhani',
          jobTitle: 'Director Operations',
          department: 'Operations',
          seniority: 'Executive',
          businessEmail: 'salman.lakhani@mehrandenim.com.pk',
          emailStatus: EmailStatus.VERIFIED,
          workPhone: '+92-21-32578400',
          businessMobile: '+92-300-2119834',
          phoneSource: PhoneSource.PUBLICLY_LISTED,
          personStatus: PersonStatus.VERIFIED,
          linkedinUrl: 'https://www.linkedin.com/in/salman-lakhani-textiles',
          sourceUrl: 'https://aptma.org.pk/members/mehran-denim',
          sourceType: 'LAYER_C_CHAMBERS',
          sourceReliability: 0.88,
          confidenceScore: 0.9,
          priority: 1,
        },
        {
          fullName: 'Nadia Hussain',
          normalizedName: 'nadia hussain',
          jobTitle: 'General Manager Finance',
          department: 'Finance',
          seniority: 'VP / GM',
          businessEmail: 'nadia.hussain@mehrandenim.com.pk',
          emailStatus: EmailStatus.CATCH_ALL,
          workPhone: '+92-21-32578409',
          businessMobile: '+92-333-3104822',
          phoneSource: PhoneSource.PUBLICLY_LISTED,
          personStatus: PersonStatus.PROBABLE_MATCH,
          linkedinUrl: 'https://www.linkedin.com/in/nadia-hussain-fcca',
          sourceUrl: 'https://mehrandenim.com.pk/contact-us',
          sourceType: 'LAYER_E_WEBSITE',
          sourceReliability: 0.85,
          confidenceScore: 0.82,
          priority: 2,
        },
      ],
      evidences: [
        {
          service: 'ERP_INTEGRATION',
          signal: 'APTMA Active Member Listing (780 employees)',
          signalType: 'CHAMBER_DIRECTORY',
          sourceUrl: 'https://aptma.org.pk/members/mehran-denim',
          sourceType: 'LAYER_C_CHAMBERS',
          sourceLayer: 3,
          sourceReliability: 0.9,
          rawText: 'Listed as 780-employee export denim weaving unit in SITE Karachi.',
          isVerified: true,
        },
        {
          service: 'ECOMMERCE',
          signal: 'Legacy Static Website & No Buyer Portal',
          signalType: 'WEBSITE_AUDIT',
          sourceUrl: 'https://mehrandenim.com.pk',
          sourceType: 'LAYER_E_WEBSITE',
          sourceLayer: 5,
          sourceReliability: 0.9,
          rawText: 'Corporate site lacks responsive catalog or B2B inquiry tracking.',
          isVerified: true,
        },
      ],
    },
    {
      name: 'Crescent Metro Distribution (Pvt.) Ltd.',
      normalizedName: 'crescent metro distribution',
      domain: 'crescentmetro.pk',
      website: 'https://crescentmetro.pk',
      hasWebsite: true,
      ntn: '7340192-8',
      secp_id: 'SECP-KHI-0092741',
      industry: 'FMCG Distribution',
      subIndustry: 'Retail & Wholesale Supply Network',
      businessType: 'Distributor',
      companySize: '101-200',
      estimatedEmployees: 165,
      products: ['Packaged Foods', 'Beverages', 'Personal Care'],
      brands: ['Multi-Brand FMCG'],
      branchCount: 3,
      city: 'Karachi',
      area: 'Mauripur / Hawksbay',
      province: 'Sindh',
      fullAddress: 'Warehouse 12, Hawksbay Road, Mauripur Truck Stand, Karachi',
      websiteHasEcommerce: false,
      linkedinUrl: 'https://www.linkedin.com/company/crescent-metro-distribution',
      hasFacebookBusiness: true,
      hasWhatsappBusiness: true,
      whatsappNumber: '+92-301-8223344',
      existingERP: 'QuickBooks Desktop',
      techStackSignals: ['QuickBooks Desktop', 'WhatsApp Business', 'Google Sheets'],
      hasWarehouse: true,
      warehouseCount: 2,
      hasDistributorNetwork: true,
      hasFieldSalesTeam: true,
      hasMultipleBranches: true,
      mainPhone: '+92-21-32351190',
      mainEmail: 'sales@crescentmetro.pk',
      isSalesTaxRegistered: true,
      fbr_status: 'ACTIVE',
      sourceUrls: ['https://crescentmetro.pk', 'https://www.rozee.pk/crescent-metro-order-booker-karachi'],
      primarySource: 'LAYER_G_JOBS',
      sourceReliability: 0.85,
      serviceOpportunities: [
        {
          service: 'ORDER_BOOKING',
          needStatus: 'CONFIRMED',
          confidence: 0.9,
          rationale: '65+ field order bookers submitting daily orders over WhatsApp photos and spreadsheets.',
        },
        {
          service: 'FBR_INVOICING',
          needStatus: 'PROBABLE',
          confidence: 0.8,
          rationale: 'High daily invoice volume to registered retail chains requiring FBR compliance.',
        },
      ],
      primaryService: 'ORDER_BOOKING',
      secondaryService: 'FBR_INVOICING',
      crossSellService: 'WMS',
      leadScore: 76,
      leadCategory: LeadCategory.STRONG,
      leadStatus: LeadStatus.APPROVED,
      salesIntelligenceSummary:
        'Karachi FMCG distributor with 65+ order bookers managing 4,500 retail outlets via manual WhatsApp order sheets.',
      whyThisCompany:
        'Actively hiring 12 additional field order bookers in Karachi while running QuickBooks Desktop and WhatsApp ordering.',
      whatToSell: 'Offline-first Android Field Order Booking App synced to QuickBooks + FBR Invoicing.',
      whoToContact: 'Zeeshan Memon (CEO) and Usman Farooq (National Sales Manager)',
      recommendedOpeningPitch:
        'Eliminate WhatsApp order punching errors across your 65 Karachi order bookers with live route stock and credit-limit checks.',
      decisionMakers: [
        {
          fullName: 'Zeeshan Memon',
          normalizedName: 'zeeshan memon',
          jobTitle: 'Chief Executive Officer',
          department: 'Executive',
          seniority: 'C-Level',
          businessEmail: 'zeeshan@crescentmetro.pk',
          emailStatus: EmailStatus.VERIFIED,
          workPhone: '+92-21-32351190',
          businessMobile: '+92-301-8223344',
          whatsappBusiness: '+92-301-8223344',
          phoneSource: PhoneSource.VERIFIED_BUSINESS,
          personStatus: PersonStatus.VERIFIED,
          linkedinUrl: 'https://www.linkedin.com/in/zeeshan-memon-fmcg',
          sourceUrl: 'https://crescentmetro.pk/about',
          sourceType: 'LAYER_E_WEBSITE',
          sourceReliability: 0.9,
          confidenceScore: 0.89,
          priority: 1,
        },
        {
          fullName: 'Usman Farooq',
          normalizedName: 'usman farooq',
          jobTitle: 'National Sales Manager',
          department: 'Sales',
          seniority: 'Manager',
          businessEmail: 'usman.farooq@crescentmetro.pk',
          emailStatus: EmailStatus.UNVERIFIED,
          businessMobile: '+92-345-2189900',
          phoneSource: PhoneSource.PUBLICLY_LISTED,
          personStatus: PersonStatus.PROBABLE_MATCH,
          sourceUrl: 'https://www.rozee.pk/crescent-metro-order-booker-karachi',
          sourceType: 'LAYER_G_JOBS',
          sourceReliability: 0.8,
          confidenceScore: 0.78,
          priority: 2,
        },
      ],
      evidences: [
        {
          service: 'ORDER_BOOKING',
          signal: 'Hiring 12 Field Order Bookers across Karachi Zones',
          signalType: 'JOB_POSTING',
          sourceUrl: 'https://www.rozee.pk/crescent-metro-order-booker-karachi',
          sourceType: 'LAYER_G_JOBS',
          sourceLayer: 7,
          sourceReliability: 0.85,
          rawText: 'Expansion of field sales team across Gulshan, Clifton, and Saddar routes.',
          isVerified: true,
        },
      ],
    },
    {
      name: 'Sindh Onyx & Marble Exports',
      normalizedName: 'sindh onyx and marble exports',
      domain: 'sindhonyx.com',
      website: null,
      hasWebsite: false,
      ntn: '3891024-7',
      secp_id: 'SECP-KHI-0077410',
      industry: 'Marble & Granite',
      subIndustry: 'Stone Processing & Stone Exports',
      businessType: 'Processor & Exporter',
      companySize: '51-100',
      estimatedEmployees: 85,
      products: ['Green Onyx Slabs', 'Verona Marble', 'Black & Gold Marble'],
      brands: ['Sindh Onyx'],
      branchCount: 1,
      city: 'Karachi',
      area: 'Northern Bypass / Marble City',
      province: 'Sindh',
      fullAddress: 'Plot C-19, Marble City, Northern Bypass, Karachi',
      websiteHasEcommerce: false,
      hasFacebookBusiness: true,
      hasWhatsappBusiness: true,
      whatsappNumber: '+92-300-2410987',
      existingERP: 'Tally',
      techStackSignals: ['Tally', 'Manual Excel'],
      hasWarehouse: true,
      warehouseCount: 1,
      hasDistributorNetwork: false,
      hasFieldSalesTeam: false,
      hasMultipleBranches: false,
      mainPhone: '+92-21-36881045',
      mainEmail: 'export@sindhonyx.com',
      isSalesTaxRegistered: true,
      fbr_status: 'ACTIVE',
      sourceUrls: ['https://kcci.com.pk/members/sindh-onyx-marble', 'https://tdap.gov.pk/exporters/sindh-onyx'],
      primarySource: 'LAYER_C_CHAMBERS',
      sourceReliability: 0.86,
      serviceOpportunities: [
        {
          service: 'WEBSITE_DEV',
          needStatus: 'CONFIRMED',
          confidence: 0.91,
          rationale: 'Export-focused stone processor with no live website or digital slab gallery for Gulf buyers.',
        },
        {
          service: 'CUSTOM_SOFTWARE',
          needStatus: 'PROBABLE',
          confidence: 0.75,
          rationale: 'Slab sq-ft yield tracking and container packing lists currently managed manually.',
        },
      ],
      primaryService: 'WEBSITE_DEV',
      secondaryService: 'CUSTOM_SOFTWARE',
      crossSellService: 'ECOMMERCE',
      leadScore: 68,
      leadCategory: LeadCategory.STRONG,
      leadStatus: LeadStatus.ASSIGNED,
      salesIntelligenceSummary:
        'Karachi Marble City exporter actively shipping to GCC with zero web presence or digital slab inventory showcase.',
      whyThisCompany:
        'TDAP/KCCI verified exporter with active Gulf shipments whose domain has no live corporate website.',
      whatToSell: 'Export B2B Slab Showcase Website + WhatsApp Inquiry & Container Spec Portal.',
      whoToContact: 'Haji Abdul Razzaq (Managing Director) and Saad Razzaq (Export Manager)',
      recommendedOpeningPitch:
        'Showcase your Marble City onyx & marble slab lots directly to UAE and Chinese buyers with live container spec sheets.',
      decisionMakers: [
        {
          fullName: 'Haji Abdul Razzaq',
          normalizedName: 'haji abdul razzaq',
          jobTitle: 'Managing Director',
          department: 'Executive',
          seniority: 'C-Level',
          businessEmail: 'razzaq@sindhonyx.com',
          emailStatus: EmailStatus.UNVERIFIED,
          workPhone: '+92-21-36881045',
          businessMobile: '+92-300-2410987',
          whatsappBusiness: '+92-300-2410987',
          phoneSource: PhoneSource.PUBLICLY_LISTED,
          personStatus: PersonStatus.VERIFIED,
          sourceUrl: 'https://kcci.com.pk/members/sindh-onyx-marble',
          sourceType: 'LAYER_C_CHAMBERS',
          sourceReliability: 0.88,
          confidenceScore: 0.85,
          priority: 1,
        },
        {
          fullName: 'Saad Razzaq',
          normalizedName: 'saad razzaq',
          jobTitle: 'Export & Commercial Manager',
          department: 'Exports',
          seniority: 'Manager',
          businessEmail: 'saad@sindhonyx.com',
          emailStatus: EmailStatus.VERIFIED,
          businessMobile: '+92-322-2891004',
          whatsappBusiness: '+92-322-2891004',
          phoneSource: PhoneSource.VERIFIED_BUSINESS,
          personStatus: PersonStatus.VERIFIED,
          sourceUrl: 'https://tdap.gov.pk/exporters/sindh-onyx',
          sourceType: 'LAYER_B_REGISTRIES',
          sourceReliability: 0.9,
          confidenceScore: 0.84,
          priority: 2,
        },
      ],
      evidences: [
        {
          service: 'WEBSITE_DEV',
          signal: 'KCCI & TDAP Active Exporter with No Live Website',
          signalType: 'CHAMBER_DIRECTORY',
          sourceUrl: 'https://kcci.com.pk/members/sindh-onyx-marble',
          sourceType: 'LAYER_C_CHAMBERS',
          sourceLayer: 3,
          sourceReliability: 0.88,
          rawText: 'Active exporter listed under Marble & Granite slabs in Karachi Marble City; website unreachable.',
          isVerified: true,
        },
      ],
    },
    {
      name: 'Portlink Cold Chain & Logistics (Pvt.) Ltd.',
      normalizedName: 'portlink cold chain and logistics',
      domain: 'portlinklogistics.pk',
      website: 'https://portlinklogistics.pk',
      hasWebsite: true,
      ntn: '8201944-3',
      secp_id: 'SECP-KHI-0103884',
      industry: 'Logistics & Warehousing',
      subIndustry: '3PL & Bonded Cold Storage',
      businessType: '3PL Service Provider',
      companySize: '101-200',
      estimatedEmployees: 145,
      products: ['Cold Storage', 'Bonded Warehousing', 'Reefer Haulage'],
      brands: ['Portlink 3PL'],
      branchCount: 2,
      city: 'Karachi',
      area: 'Port Qasim',
      province: 'Sindh',
      fullAddress: 'Plot E-9, North Western Industrial Zone, Port Qasim, Karachi',
      websiteHasEcommerce: false,
      linkedinUrl: 'https://www.linkedin.com/company/portlink-cold-chain',
      hasFacebookBusiness: false,
      hasWhatsappBusiness: true,
      whatsappNumber: '+92-300-9234112',
      existingERP: 'Excel + GPS Fleet Portal',
      techStackSignals: ['WordPress', 'Custom Excel Macros', 'GPS Fleet Portal'],
      hasWarehouse: true,
      warehouseCount: 2,
      hasDistributorNetwork: true,
      hasFieldSalesTeam: false,
      hasMultipleBranches: true,
      mainPhone: '+92-21-34730210',
      mainEmail: 'ops@portlinklogistics.pk',
      isSalesTaxRegistered: true,
      fbr_status: 'ACTIVE',
      sourceUrls: ['https://portlinklogistics.pk', 'https://portlinklogistics.pk/news/port-qasim-expansion'],
      primarySource: 'LAYER_D_SEARCH',
      sourceReliability: 0.88,
      serviceOpportunities: [
        {
          service: 'WMS',
          needStatus: 'CONFIRMED',
          confidence: 0.89,
          rationale: 'Expanding 18,000-pallet cold storage facility at Port Qasim without client-facing WMS portal.',
        },
        {
          service: 'CLOUD_INFRA',
          needStatus: 'POSSIBLE',
          confidence: 0.7,
          rationale: 'IoT temperature sensor telemetry needs reliable cloud ingestion and alerting.',
        },
      ],
      primaryService: 'WMS',
      secondaryService: 'CLOUD_INFRA',
      crossSellService: 'MOBILE_APP',
      leadScore: 81,
      leadCategory: LeadCategory.HOT,
      leadStatus: LeadStatus.QUALIFIED,
      salesIntelligenceSummary:
        'Port Qasim cold-chain 3PL scaling to 18,000 pallet positions; clients request live stock & temperature portal.',
      whyThisCompany:
        'Commissioning Phase-2 cold storage at Port Qasim while managing 3PL pallet billing via Excel macros.',
      whatToSell: 'Multi-Tenant 3PL Cold-Chain WMS with Client Stock Portal & Automated Pallet Billing.',
      whoToContact: 'Adeel Mirza (Head of Warehousing) and Sana Tariq (IT & Systems Lead)',
      recommendedOpeningPitch:
        'Give your Port Qasim pharma & food clients real-time pallet stock visibility and automated cold-storage billing.',
      decisionMakers: [
        {
          fullName: 'Adeel Mirza',
          normalizedName: 'adeel mirza',
          jobTitle: 'Head of Warehousing & 3PL Operations',
          department: 'Operations',
          seniority: 'Head',
          businessEmail: 'adeel.mirza@portlinklogistics.pk',
          emailStatus: EmailStatus.VERIFIED,
          workPhone: '+92-21-34730210',
          businessMobile: '+92-300-9234112',
          phoneSource: PhoneSource.B2B_PROVIDER,
          personStatus: PersonStatus.VERIFIED,
          linkedinUrl: 'https://www.linkedin.com/in/adeel-mirza-3pl',
          sourceUrl: 'https://www.linkedin.com/company/portlink-cold-chain/people',
          sourceType: 'LAYER_F_SOCIAL',
          sourceReliability: 0.84,
          confidenceScore: 0.88,
          priority: 1,
        },
        {
          fullName: 'Sana Tariq',
          normalizedName: 'sana tariq',
          jobTitle: 'IT & Systems Lead',
          department: 'IT',
          seniority: 'Lead',
          businessEmail: 'sana.tariq@portlinklogistics.pk',
          emailStatus: EmailStatus.VERIFIED,
          workPhone: '+92-21-34730218',
          businessMobile: '+92-331-2088441',
          phoneSource: PhoneSource.PUBLICLY_LISTED,
          personStatus: PersonStatus.VERIFIED,
          linkedinUrl: 'https://www.linkedin.com/in/sana-tariq-devops',
          sourceUrl: 'https://portlinklogistics.pk/team',
          sourceType: 'LAYER_E_WEBSITE',
          sourceReliability: 0.9,
          confidenceScore: 0.85,
          priority: 2,
        },
      ],
      evidences: [
        {
          service: 'WMS',
          signal: 'Portlink Commissions Phase-2 Cold Chain Facility at Port Qasim',
          signalType: 'PRESS_RELEASE',
          sourceUrl: 'https://portlinklogistics.pk/news/port-qasim-expansion',
          sourceType: 'LAYER_D_SEARCH',
          sourceLayer: 4,
          sourceReliability: 0.85,
          rawText: 'Announcement highlights 18,000 pallet capacity expansion for pharma and food cold storage.',
          isVerified: true,
        },
      ],
    },
  ];

  for (const item of sampleCompanies) {
    const company = await prisma.company.upsert({
      where: {
        domain_orgId: {
          domain: item.domain,
          orgId: org.id,
        },
      },
      update: {
        name: item.name,
        normalizedName: item.normalizedName,
        website: item.website,
        hasWebsite: item.hasWebsite,
        ntn: item.ntn,
        secp_id: item.secp_id,
        industry: item.industry,
        subIndustry: item.subIndustry,
        businessType: item.businessType,
        companySize: item.companySize,
        estimatedEmployees: item.estimatedEmployees,
        products: item.products,
        brands: item.brands,
        branchCount: item.branchCount,
        city: item.city,
        area: item.area,
        province: item.province,
        fullAddress: item.fullAddress,
        websiteHasEcommerce: item.websiteHasEcommerce,
        linkedinUrl: item.linkedinUrl ?? null,
        hasFacebookBusiness: item.hasFacebookBusiness,
        hasWhatsappBusiness: item.hasWhatsappBusiness,
        whatsappNumber: item.whatsappNumber ?? null,
        existingERP: item.existingERP ?? null,
        techStackSignals: item.techStackSignals,
        hasWarehouse: item.hasWarehouse,
        warehouseCount: item.warehouseCount,
        hasDistributorNetwork: item.hasDistributorNetwork,
        hasFieldSalesTeam: item.hasFieldSalesTeam,
        hasMultipleBranches: item.hasMultipleBranches,
        mainPhone: item.mainPhone,
        mainEmail: item.mainEmail,
        isSalesTaxRegistered: item.isSalesTaxRegistered,
        fbr_status: item.fbr_status,
        sourceUrls: item.sourceUrls,
        primarySource: item.primarySource,
        sourceReliability: item.sourceReliability,
        lastResearchedAt: new Date(),
      },
      create: {
        orgId: org.id,
        name: item.name,
        normalizedName: item.normalizedName,
        domain: item.domain,
        website: item.website,
        hasWebsite: item.hasWebsite,
        ntn: item.ntn,
        secp_id: item.secp_id,
        industry: item.industry,
        subIndustry: item.subIndustry,
        businessType: item.businessType,
        companySize: item.companySize,
        estimatedEmployees: item.estimatedEmployees,
        products: item.products,
        brands: item.brands,
        branchCount: item.branchCount,
        city: item.city,
        area: item.area,
        province: item.province,
        country: 'Pakistan',
        fullAddress: item.fullAddress,
        websiteHasEcommerce: item.websiteHasEcommerce,
        linkedinUrl: item.linkedinUrl ?? null,
        hasFacebookBusiness: item.hasFacebookBusiness,
        hasWhatsappBusiness: item.hasWhatsappBusiness,
        whatsappNumber: item.whatsappNumber ?? null,
        existingERP: item.existingERP ?? null,
        techStackSignals: item.techStackSignals,
        hasWarehouse: item.hasWarehouse,
        warehouseCount: item.warehouseCount,
        hasDistributorNetwork: item.hasDistributorNetwork,
        hasFieldSalesTeam: item.hasFieldSalesTeam,
        hasMultipleBranches: item.hasMultipleBranches,
        mainPhone: item.mainPhone,
        mainEmail: item.mainEmail,
        isSalesTaxRegistered: item.isSalesTaxRegistered,
        fbr_status: item.fbr_status,
        sourceUrls: item.sourceUrls,
        primarySource: item.primarySource,
        sourceReliability: item.sourceReliability,
        lastResearchedAt: new Date(),
      },
    });

    const existingLead = await prisma.lead.findFirst({
      where: {
        orgId: org.id,
        companyId: company.id,
        primaryService: item.primaryService,
      },
    });

    const leadData = {
      secondaryService: item.secondaryService,
      crossSellService: item.crossSellService,
      serviceOpportunities: item.serviceOpportunities as Prisma.InputJsonValue,
      leadScore: item.leadScore,
      leadCategory: item.leadCategory,
      scoringBreakdown: {
        serviceNeedStrength: item.leadScore,
        companyFit: item.leadScore - 2,
        decisionMakerReachability: item.leadScore - 4,
        evidenceQuality: item.leadScore + 2,
      },
      salesIntelligenceSummary: item.salesIntelligenceSummary,
      whyThisCompany: item.whyThisCompany,
      whatToSell: item.whatToSell,
      whoToContact: item.whoToContact,
      recommendedOpeningPitch: item.recommendedOpeningPitch,
      status: item.leadStatus,
      assignedToId: item.leadStatus === LeadStatus.ASSIGNED ? salesRepId : null,
      assignedAt: item.leadStatus === LeadStatus.ASSIGNED ? new Date() : null,
      lastResearchedAt: new Date(),
    };

    const lead = existingLead
      ? await prisma.lead.update({
          where: { id: existingLead.id },
          data: leadData,
        })
      : await prisma.lead.create({
          data: {
            orgId: org.id,
            companyId: company.id,
            primaryService: item.primaryService,
            ...leadData,
          },
        });

    for (const rawDm of item.decisionMakers) {
      const dmData = rawDm as typeof rawDm & {
        linkedinUrl?: string | null;
        whatsappBusiness?: string | null;
      };
      let dm = await prisma.decisionMaker.findFirst({
        where: {
          companyId: company.id,
          normalizedName: dmData.normalizedName,
        },
      });

      if (!dm) {
        dm = await prisma.decisionMaker.create({
          data: {
            companyId: company.id,
            fullName: dmData.fullName,
            normalizedName: dmData.normalizedName,
            jobTitle: dmData.jobTitle,
            department: dmData.department,
            linkedinUrl: dmData.linkedinUrl ?? null,
            businessEmail: dmData.businessEmail,
            emailStatus: dmData.emailStatus,
            emailVerifiedAt: dmData.emailStatus === EmailStatus.VERIFIED ? new Date() : null,
            workPhone: dmData.workPhone ?? null,
            businessMobile: dmData.businessMobile ?? null,
            whatsappBusiness: dmData.whatsappBusiness ?? null,
            phoneSource: dmData.phoneSource,
            personStatus: dmData.personStatus,
            sourceUrl: dmData.sourceUrl,
            sourceType: dmData.sourceType,
            sourceReliability: dmData.sourceReliability,
            confidenceScore: dmData.confidenceScore,
          },
        });
      }

      await prisma.leadDecisionMaker.upsert({
        where: {
          leadId_decisionMakerId: {
            leadId: lead.id,
            decisionMakerId: dm.id,
          },
        },
        update: {
          priority: dmData.priority,
          relevanceToService: `Primary contact (${dmData.jobTitle}) for ${item.primaryService}`,
        },
        create: {
          leadId: lead.id,
          decisionMakerId: dm.id,
          priority: dmData.priority,
          relevanceToService: `Primary contact (${dmData.jobTitle}) for ${item.primaryService}`,
        },
      });
    }

    for (const evData of item.evidences) {
      const existingEv = await prisma.evidence.findFirst({
        where: {
          companyId: company.id,
          sourceUrl: evData.sourceUrl,
          signalType: evData.signalType,
        },
      });

      if (!existingEv) {
        await prisma.evidence.create({
          data: {
            companyId: company.id,
            leadId: lead.id,
            service: evData.service,
            signal: evData.signal,
            signalType: evData.signalType,
            sourceUrl: evData.sourceUrl,
            sourceType: evData.sourceType,
            sourceLayer: evData.sourceLayer,
            sourceReliability: evData.sourceReliability,
            rawText: evData.rawText,
            isVerified: evData.isVerified,
          },
        });
      }
    }
  }

  await prisma.auditLog.create({
    data: {
      orgId: org.id,
      userId: superAdminId,
      action: 'DATABASE_SEEDED',
      entityType: 'Organization',
      entityId: org.id,
      newValue: {
        usersCount: seedUsers.length,
        servicesCount: serviceConfigs.length,
        sourcesCount: sourceConfigs.length,
        companiesCount: sampleCompanies.length,
      } as Prisma.InputJsonValue,
    },
  });

  console.log('INFA seed completed successfully.');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });