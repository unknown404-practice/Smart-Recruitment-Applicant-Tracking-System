import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Plus,
  List as ListIcon,
  Layers,
  X,
  FileText,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import {
  OfferDetails,
  OfferCandidate,
  OfferStatsCard,
  OfferListView,
  OfferLetterComposer,
  OfferTemplatePreview,
  IssueOfferModal,
} from '../../components/offers';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../services/apiClient';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toDateInputValue(raw?: string | null, offsetDays = 0): string {
  if (raw) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().split('T')[0];
    }
  }
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().split('T')[0];
}

function buildBlankDraft(cand?: OfferCandidate | null): OfferDetails {
  return {
    id: `DRAFT-${Date.now()}`,
    applicationId: cand?.applicationId || cand?.id || '',
    candidateId: cand?.id || '',
    candidateName: cand?.name || '',
    candidateEmail: cand?.email || '',
    candidatePhone: cand?.phone || '',
    candidateAddress: cand?.address || '',
    jobTitle: cand?.role || '',
    department: cand?.department || 'Engineering',
    employmentType: 'FULL_TIME',
    workplaceType: 'HYBRID',
    officeLocation: cand?.location || 'Corporate Headquarters',
    reportsTo: 'Hiring Manager',
    reportsToTitle: 'Department Lead',
    templateId: 'STANDARD_FULL_TIME',
    compensation: {
      currency: 'USD',
      baseSalary: 120000,
      payFrequency: 'ANNUAL',
      signOnBonus: 0,
      performanceBonusPercent: 10,
      equityShares: 0,
      equityType: 'RSU',
      equityVesting: '4 years with 1-year cliff (25% at 12 months, quarterly thereafter)',
      benefitsSummary: [
        'Comprehensive Medical, Dental, and Vision coverage',
        'Retirement matching contribution plan',
        'Flexible Paid Time Off & corporate holidays',
      ],
    },
    startDate: toDateInputValue(null, 28),
    expirationDate: toDateInputValue(null, 14),
    issueDate: toDateInputValue(null, 0),
    status: 'DRAFT',
    customNotes: '',
    executiveSignerName: 'Talent Operations',
    executiveSignerTitle: 'HR & People Leadership',
  };
}

function mapApiOfferToDetails(row: any): OfferDetails {
  const base = buildBlankDraft();
  return {
    ...base,
    id: row.id,
    applicationId: row.application_id || row.applicationId,
    candidateId: row.application_id || row.applicationId || row.id,
    candidateName: row.candidate_name || 'Candidate',
    candidateEmail: row.candidate_email || '',
    jobTitle: row.job_title || 'Open Role',
    department: row.department || 'General',
    officeLocation: row.company_name || 'Corporate Headquarters',
    compensation: {
      ...base.compensation,
      currency: row.currency || 'USD',
      baseSalary: Number(row.salary_amount ?? row.salaryAmount ?? 0),
    },
    startDate: toDateInputValue(row.start_date || row.startDate, 28),
    expirationDate: toDateInputValue(row.expires_at || row.expiresAt, 14),
    issueDate: toDateInputValue(row.issued_at || row.created_at, 0),
    status: row.status || 'DRAFT',
    issuedAt: row.issued_at || undefined,
    acceptedAt: row.status === 'ACCEPTED' ? row.responded_at : undefined,
    declinedAt: row.status === 'DECLINED' ? row.responded_at : undefined,
  };
}

export const HrOffersPage: React.FC = () => {
  const { user, dbUser, loading: authLoading } = useAuth();
  const { success, error: toastError, info } = useToast();

  const [offers, setOffers] = useState<OfferDetails[]>([]);
  const [availableCandidates, setAvailableCandidates] = useState<OfferCandidate[]>([]);
  const [activeOffer, setActiveOffer] = useState<OfferDetails>(() => buildBlankDraft());
  const [activeView, setActiveView] = useState<'list' | 'composer'>('list');
  const [loading, setLoading] = useState<boolean>(true);
  const [isIssueModalOpen, setIsIssueModalOpen] = useState<boolean>(false);
  const [modalPreviewOffer, setModalPreviewOffer] = useState<OfferDetails | null>(null);
  const activeOfferRef = useRef(activeOffer);
  activeOfferRef.current = activeOffer;

  const fetchOffersAndCandidates = useCallback(async () => {
    if (authLoading || !user) return;
    setLoading(true);
    try {
      const [offersRes, appsRes] = await Promise.all([
        apiClient.get('/offers'),
        apiClient.get('/applications', { params: { page: 1, limit: 100 } }),
      ]);

      const rawOffers = Array.isArray(offersRes.data?.offers)
        ? offersRes.data.offers
        : Array.isArray(offersRes.data?.data)
        ? offersRes.data.data
        : [];
      const mappedOffers: OfferDetails[] = rawOffers.map(mapApiOfferToDetails);
      setOffers(mappedOffers);

      const rawApps = Array.isArray(appsRes.data?.data) ? appsRes.data.data : [];
      const stagePriority: Record<string, number> = {
        SELECTED: 0,
        OFFERED: 1,
        INTERVIEW: 2,
        SCREENING: 3,
      };
      const eligibleApps: OfferCandidate[] = rawApps
        .filter(
          (app: any) =>
            UUID_REGEX.test(app.id) &&
            ['SELECTED', 'OFFERED', 'INTERVIEW', 'SCREENING'].includes(app.currentStage)
        )
        .sort(
          (a: any, b: any) =>
            (stagePriority[a.currentStage] ?? 9) - (stagePriority[b.currentStage] ?? 9)
        )
        .map((app: any) => ({
          id: app.id,
          applicationId: app.id,
          name: app.candidate?.name || 'Applicant',
          email: app.candidate?.email || '',
          role: app.job?.title || 'Open Position',
          department: app.job?.department || 'General',
          location: app.job?.location || 'Remote',
          currentStage: app.currentStage,
        }));

      setAvailableCandidates(eligibleApps);

      const currentActive = activeOfferRef.current;
      if (mappedOffers.length > 0 && !UUID_REGEX.test(currentActive.id)) {
        setActiveOffer(mappedOffers[0]);
      } else if (eligibleApps.length > 0 && !currentActive.applicationId) {
        setActiveOffer(buildBlankDraft(eligibleApps[0]));
      }
    } catch (err: any) {
      toastError(
        err.response?.data?.error?.message || err.message || 'Unable to load offers from server.',
        'Load Failed'
      );
    } finally {
      setLoading(false);
    }
  }, [authLoading, user, toastError]);

  useEffect(() => {
    if (!authLoading && user) {
      fetchOffersAndCandidates();
    } else if (!authLoading && !user) {
      setOffers([]);
      setAvailableCandidates([]);
      setLoading(false);
    }
  }, [authLoading, user, dbUser?.role, dbUser?.company_id, fetchOffersAndCandidates]);

  // Switch to composer for new offer
  const handleComposeNew = () => {
    const preferred =
      availableCandidates.find((c) => c.currentStage === 'SELECTED') ||
      availableCandidates[0] ||
      null;
    const freshDraft = buildBlankDraft(preferred);
    setActiveOffer(freshDraft);
    setActiveView('composer');
    if (preferred) {
      info(`Initiated new offer composer for ${preferred.name}.`, 'Composer Ready');
    } else {
      info('No applications in pipeline yet. Move a candidate to SELECTED before issuing an offer.', 'Composer Ready');
    }
  };

  // Open modal preview from list
  const handleSelectPreview = (offer: OfferDetails) => {
    setModalPreviewOffer(offer);
  };

  // Edit draft in composer
  const handleSelectEdit = (offer: OfferDetails) => {
    setActiveOffer(offer);
    setActiveView('composer');
    info(`Loaded offer ${offer.id.slice(0, 8)} for ${offer.candidateName}.`, 'Composer Loaded');
  };

  // Open issue modal
  const handleSelectIssue = (offer: OfferDetails) => {
    setActiveOffer(offer);
    setIsIssueModalOpen(true);
  };

  const persistDraftOffer = async (offer: OfferDetails): Promise<OfferDetails> => {
    const applicationId = offer.applicationId || offer.candidateId;
    if (!applicationId || !UUID_REGEX.test(applicationId)) {
      throw new Error('Select a valid candidate application before saving an offer.');
    }

    const res = await apiClient.post('/offers', {
      application_id: applicationId,
      salary_amount: Number(offer.compensation.baseSalary),
      currency: offer.compensation.currency || 'USD',
      start_date: offer.startDate,
      expires_at: offer.expirationDate ? `${offer.expirationDate}T23:59:59Z` : undefined,
    });

    const created = res.data?.offer || res.data?.data;
    if (!created?.id) {
      throw new Error('Server did not return a valid offer record.');
    }
    return mapApiOfferToDetails({
      ...created,
      candidate_name: offer.candidateName,
      candidate_email: offer.candidateEmail,
      job_title: offer.jobTitle,
      department: offer.department,
      company_name: offer.officeLocation,
    });
  };

  // Confirm issue offer
  const handleConfirmIssue = async (offerToIssue: OfferDetails) => {
    try {
      let persisted = offerToIssue;
      if (!UUID_REGEX.test(offerToIssue.id)) {
        persisted = await persistDraftOffer(offerToIssue);
      }

      await apiClient.patch(`/offers/${persisted.id}/issue`);
      await fetchOffersAndCandidates();
      setActiveOffer((prev) => ({
        ...persisted,
        customNotes: prev.customNotes,
        status: 'ISSUED',
        issuedAt: new Date().toISOString(),
      }));
      success(
        `Offer letter issued to ${persisted.candidateName}. Candidate stage transitioned to 'Offered'.`,
        'Offer Issued Successfully'
      );
    } catch (err: any) {
      const msg =
        err.response?.data?.error?.message ||
        err.message ||
        'Failed to issue offer letter.';
      toastError(msg, 'Offer Issuance Error');
      throw err;
    }
  };

  // Save draft (creates new draft or updates existing server draft via PATCH)
  const handleSaveDraft = async () => {
    try {
      let saved: OfferDetails;
      if (UUID_REGEX.test(activeOffer.id)) {
        const res = await apiClient.patch(`/offers/${activeOffer.id}`, {
          salary_amount: Number(activeOffer.compensation.baseSalary),
          currency: activeOffer.compensation.currency || 'USD',
          start_date: activeOffer.startDate,
          expires_at: activeOffer.expirationDate ? `${activeOffer.expirationDate}T23:59:59Z` : undefined,
        });
        const updated = res.data?.offer || res.data?.data || {};
        saved = mapApiOfferToDetails({
          ...updated,
          id: updated.id || activeOffer.id,
          candidate_name: activeOffer.candidateName,
          candidate_email: activeOffer.candidateEmail,
          job_title: activeOffer.jobTitle,
          department: activeOffer.department,
          company_name: activeOffer.officeLocation,
        });
      } else {
        saved = await persistDraftOffer(activeOffer);
      }
      await fetchOffersAndCandidates();
      setActiveOffer(saved);
      setActiveView('list');
      success(`Draft saved to database for ${saved.candidateName}.`, 'Draft Saved');
    } catch (err: any) {
      const msg =
        err.response?.data?.error?.message ||
        err.message ||
        'Failed to save draft offer.';
      toastError(msg, 'Save Draft Failed');
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn pb-12">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide bg-brand-50 text-brand-700 border border-brand-200">
              Enterprise Offer Lifecycle
            </span>
            <span className="text-xs text-slate-500 font-medium">Enterprise Onboarding Engine</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            Offers & Employment Contracts
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Author and issue legally validated, controlled employment offer letters with real-time live
            template canvas.
          </p>
        </div>

        {/* View Switcher and Action Toolbar */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <div
            className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 shadow-sm"
            role="group"
            aria-label="Offers view selector"
          >
            <button
              type="button"
              onClick={() => {
                setActiveView('list');
                info('Switched to Offers Pipeline.');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                activeView === 'list'
                  ? 'bg-white text-brand-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ListIcon className="w-3.5 h-3.5" />
              <span>Offers Pipeline</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveView('composer');
                info('Switched to Live Composer & Preview.');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                activeView === 'composer'
                  ? 'bg-white text-brand-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Live Composer</span>
            </button>
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={handleComposeNew}
            leftIcon={<Plus className="w-4 h-4" />}
          >
            Compose New Offer
          </Button>
        </div>
      </div>

      {/* KPI Overview Metrics Bar */}
      <OfferStatsCard offers={offers} />

      {/* Main View Area */}
      {loading && offers.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center text-slate-500 gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
          <p className="text-sm font-medium">Loading live offers and eligible candidates...</p>
        </div>
      ) : activeView === 'list' ? (
        <OfferListView
          offers={offers}
          onSelectPreview={handleSelectPreview}
          onSelectEdit={handleSelectEdit}
          onSelectIssue={handleSelectIssue}
          onComposeNew={handleComposeNew}
        />
      ) : (
        <div className="space-y-4">
          {availableCandidates.length === 0 && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                No applications are currently in the pipeline for your workspace. Once a candidate applies and reaches <strong>SELECTED</strong> stage, you can draft and issue an offer here.
              </span>
            </div>
          )}

          {/* Dual-pane Live Composer & Template Preview Canvas */}
          <div className="flex flex-col xl:grid xl:grid-cols-12 gap-6 min-h-[600px] items-stretch">
            {/* Left Column: Offer Letter Composer (5 cols on xl) */}
            <div className="xl:col-span-5 h-[650px] sm:h-[750px] xl:h-[820px]">
              <OfferLetterComposer
                currentOffer={activeOffer}
                onChange={setActiveOffer}
                onReviewAndIssue={() => setIsIssueModalOpen(true)}
                onSaveDraft={handleSaveDraft}
                availableCandidates={availableCandidates}
                className="h-full"
              />
            </div>

            {/* Right Column: Live Template Preview Canvas (7 cols on xl) */}
            <div className="xl:col-span-7 h-[650px] sm:h-[750px] xl:h-[820px]">
              <OfferTemplatePreview
                offer={activeOffer}
                className="h-full"
              />
            </div>
          </div>
        </div>
      )}

      {/* Issue Offer Dialog Modal */}
      <IssueOfferModal
        isOpen={isIssueModalOpen}
        onClose={() => setIsIssueModalOpen(false)}
        offer={activeOffer}
        onConfirmIssue={handleConfirmIssue}
      />

      {/* Full-Screen Letter Preview Modal (When triggered from list view) */}
      {modalPreviewOffer && (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity"
            onClick={() => setModalPreviewOffer(null)}
          />
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="relative w-full max-w-4xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden h-[90vh] flex flex-col animate-scaleIn">
              <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <FileText className="w-4 h-4 text-brand-400" />
                  <span className="font-bold text-sm">
                    Offer Document Preview: {modalPreviewOffer.candidateName} ({modalPreviewOffer.id})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setModalPreviewOffer(null)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-hidden p-2">
                <OfferTemplatePreview offer={modalPreviewOffer} className="h-full" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default HrOffersPage;
