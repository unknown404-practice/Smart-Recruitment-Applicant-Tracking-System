export type OfferStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'ISSUED'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'WITHDRAWN'
  | 'EXPIRED';

export type OfferTemplateId =
  | 'STANDARD_FULL_TIME'
  | 'TECHNICAL_ENGINEERING'
  | 'INTERNSHIP_CONTRACT';

export type PayFrequency = 'ANNUAL' | 'MONTHLY' | 'BIWEEKLY';

export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT';

export type WorkplaceType = 'ON_SITE' | 'HYBRID' | 'REMOTE';

export interface OfferCandidate {
  id: string;
  name: string;
  email: string;
  phone?: string;
  address?: string;
  role: string;
  department: string;
  location: string;
  currentStage: 'SELECTED' | 'OFFERED' | 'INTERVIEW' | 'SCREENING';
  applicationId?: string;
  avatarUrl?: string;
}

export interface OfferCompensation {
  currency: string; // 'USD' | 'EUR' | 'GBP' | 'INR' | 'CAD'
  baseSalary: number;
  payFrequency: PayFrequency;
  signOnBonus?: number;
  performanceBonusPercent?: number;
  equityShares?: number;
  equityType?: 'RSU' | 'ISO' | 'NSO';
  equityVesting?: string;
  benefitsSummary: string[];
}

export interface OfferDetails {
  id: string;
  applicationId?: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  candidateAddress?: string;
  candidatePhone?: string;
  jobTitle: string;
  department: string;
  employmentType: EmploymentType;
  workplaceType: WorkplaceType;
  officeLocation: string;
  reportsTo: string;
  reportsToTitle: string;
  templateId: OfferTemplateId;
  compensation: OfferCompensation;
  startDate: string; // YYYY-MM-DD
  expirationDate: string; // YYYY-MM-DD
  issueDate: string; // YYYY-MM-DD
  status: OfferStatus;
  customNotes?: string;
  executiveSignerName?: string;
  executiveSignerTitle?: string;
  issuedAt?: string;
  acceptedAt?: string;
  declinedAt?: string;
  declineReason?: string;
  onboardingTasksCount?: number;
  onboardingCompletedCount?: number;
}

export interface OfferTemplateDefinition {
  id: OfferTemplateId;
  name: string;
  badge: string;
  badgeColor: string;
  tagline: string;
  description: string;
  introClause: string;
  dutiesClause: string;
  termsClause: string;
  contingencyClause: string;
}

export const OFFER_TEMPLATES: Record<OfferTemplateId, OfferTemplateDefinition> = {
  STANDARD_FULL_TIME: {
    id: 'STANDARD_FULL_TIME',
    name: 'Standard Full-Time Employment',
    badge: 'Full-Time Corporate',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    tagline: 'Standard permanent corporate offer with competitive salary and comprehensive benefits.',
    description: 'Designed for standard salaried engineering, product, and business hires with annual performance targets and standard equity vesting.',
    introClause:
      'We are delighted to extend to you an offer of employment at Smart Systems Corporation. We believe your exceptional skills and track record make you an ideal fit for our team as we scale our intelligent talent platform.',
    dutiesClause:
      'In this position, you will be expected to devote your full business time and best efforts to the performance of your duties, collaborating closely with your cross-functional team members.',
    termsClause:
      'Employment with Smart Systems Corporation is for no specified period and constitutes at-will employment. You are free to terminate your employment at any time, for any reason, with or without cause, and the Company reserves the same right.',
    contingencyClause:
      'This offer is contingent upon satisfactory completion of background verification, reference checks, and verification of your legal authorization to work in the designated territory.',
  },
  TECHNICAL_ENGINEERING: {
    id: 'TECHNICAL_ENGINEERING',
    name: 'Technical & Remote Engineering Agreement',
    badge: 'Engineering & Distributed',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    tagline: 'Flexible engineering agreement including home office tech stipend, IP covenants, and equity.',
    description: 'Optimized for software and platform engineers with home office allowance, flexible core collaboration hours, and digital asset security policies.',
    introClause:
      'We are thrilled to offer you an engineering position with Smart Systems Corporation. We pride ourselves on delivering world-class software through autonomy, excellence, and collaborative engineering culture.',
    dutiesClause:
      'You will design, build, and maintain core platform services, observing core collaboration hours while maintaining autonomous productivity.',
    termsClause:
      'The Company will provide a dedicated hardware setup and home-office connectivity stipend in accordance with our Engineering Workplace Policy.',
    contingencyClause:
      'This offer is contingent upon satisfactory verification of security standards, background verification, and proof of legal work authorization in your primary jurisdiction.',
  },
  INTERNSHIP_CONTRACT: {
    id: 'INTERNSHIP_CONTRACT',
    name: 'Technical Internship & Contract Program',
    badge: 'Internship & Contract',
    badgeColor: 'bg-amber-50 text-amber-700 border-amber-200',
    tagline: 'Structured fixed-term internship or contract with dedicated mentorship and milestone review.',
    description: 'Suitable for university interns and fixed-term contractors with stipend/rate, dedicated mentorship, and conversion eligibility.',
    introClause:
      'Smart Systems Corporation is excited to offer you a position in our University Talent & Fixed-Term Engineering Program. We are committed to fostering growth through hands-on system building.',
    dutiesClause:
      'You will be paired with a dedicated Senior Engineering Lead and participate in real-world product sprints, architectural reviews, and milestone showcases.',
    termsClause:
      'This is a fixed-term employment engagement. Successful completion of project milestones qualifies candidates for accelerated full-time conversion consideration.',
    contingencyClause:
      'This offer is contingent upon confirmation of good standing and verification of your legal authorization to work.',
  },
};

export const INITIAL_OFFERS: OfferDetails[] = [];

export const ELIGIBLE_CANDIDATES: OfferCandidate[] = [];
