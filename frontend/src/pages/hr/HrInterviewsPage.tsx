import React, { useState, useMemo, useEffect } from 'react';
import {
  Calendar as CalendarIcon,
  List as ListIcon,
  Plus,
} from 'lucide-react';
import {
  InterviewEvent,
  InterviewSchedulingModal,
  InterviewCalendarView,
  InterviewListView,
  InterviewDetailModal,
  InterviewRescheduleModal,
  CandidateOption,
} from '../../components/interview';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../context/ToastContext';
import { useInterviews, InterviewRequestError } from '../../hooks/useInterviews';

export const HrInterviewsPage: React.FC = () => {
  const { error: toastError, info } = useToast();
  const [interviews, setInterviews] = useState<InterviewEvent[]>([]);
  const [layoutView, setLayoutView] = useState<'calendar' | 'list'>('calendar');
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [selectedInterviewForDetail, setSelectedInterviewForDetail] = useState<InterviewEvent | null>(null);
  const [interviewToReschedule, setInterviewToReschedule] = useState<InterviewEvent | null>(null);

  const {
    interviews: apiInterviews,
    interviewers,
    applications,
    scheduleInterview,
    rescheduleInterview,
    cancelInterview,
    submitScorecard,
  } = useInterviews();

  // Synchronize live API interviews into calendar/list events
  useEffect(() => {
    const liveEvents: InterviewEvent[] = (apiInterviews || []).map((item) => ({
      id: item.id,
      applicationId: item.applicationId || item.application_id,
      candidateId: item.candidate?.id,
      candidateName: item.candidate?.fullName || item.candidate_name || 'Candidate',
      candidateRole: item.job?.title || item.job_title || 'Applicant',
      candidateEmail: item.candidate?.email,
      jobTitle: item.job?.title || item.job_title || 'Open Role',
      jobId: item.job?.id,
      title: item.title,
      type: 'TECHNICAL',
      scheduledStart: item.scheduledStart || item.scheduled_start || '',
      scheduledEnd: item.scheduledEnd || item.scheduled_end || '',
      locationOrLink: item.locationOrLink || item.location_or_link || '',
      status: (item.status as any) || 'SCHEDULED',
      rescheduleCount: Number(item.rescheduleCount ?? item.reschedule_count ?? 0),
      interviewer: item.interviewer?.fullName || item.interviewer_name || 'Assigned Recruiter',
      interviewerId: item.interviewer?.id || item.interviewerId || item.interviewer_id || undefined,
      interviewerEmail: item.interviewer?.email,
      notes: item.description || '',
      scorecardCount: Number((item as any).scorecardCount ?? (item as any).scorecard_count ?? 0),
    }));
    setInterviews(liveEvents);
  }, [apiInterviews]);

  // Transform candidates from available applications
  const candidateOptions: CandidateOption[] = useMemo(() => {
    if (!applications || applications.length === 0) return [];
    return applications.map((app) => ({
      id: app.id,
      name: app.candidate?.name || 'Applicant',
      role: app.job?.title || app.currentStage || 'Candidate',
      email: app.candidate?.email || 'applicant@example.com',
      jobTitle: app.job?.title || 'Open Position',
    }));
  }, [applications]);

  // Metric aggregates
  const stats = useMemo(() => {
    const total = interviews.length;
    const scheduled = interviews.filter((i) => i.status === 'SCHEDULED' || i.status === 'RESCHEDULED').length;
    const completed = interviews.filter((i) => i.status === 'COMPLETED').length;
    const pendingScorecard = interviews.filter(
      (i) => i.status === 'COMPLETED' && !i.scorecard && (i.scorecardCount ?? 0) === 0
    ).length;

    return { total, scheduled, completed, pendingScorecard };
  }, [interviews]);

  const handleScheduleNew = async (
    eventData: Omit<InterviewEvent, 'id' | 'rescheduleCount'>
  ) => {
    const applicationId = eventData.applicationId || eventData.candidateId;
    const matchedInterviewer =
      interviewers.find((i) => i.id === eventData.interviewerId) ||
      interviewers.find((i) => i.name.toLowerCase() === eventData.interviewer.toLowerCase()) ||
      interviewers[0];

    if (!applicationId) {
      toastError('Select a real candidate application before scheduling an interview.', 'Application Required');
      return;
    }

    if (!matchedInterviewer?.id) {
      toastError('No active interviewer profile is available for this workspace.', 'Interviewer Required');
      return;
    }

    try {
      await scheduleInterview({
        applicationId,
        interviewerId: matchedInterviewer.id,
        title: eventData.title,
        description: eventData.notes || null,
        scheduledStart: eventData.scheduledStart,
        scheduledEnd: eventData.scheduledEnd,
        locationOrLink: eventData.locationOrLink || null,
      });

      setIsScheduleModalOpen(false);
    } catch (err: any) {
      if (err instanceof InterviewRequestError && err.status === 409) {
        toastError(
          'Scheduling conflict: this interviewer already has an interview during the selected time.',
          'Conflict Detected'
        );
      } else {
        toastError(err?.message || 'Unable to schedule interview', 'Scheduling Error');
      }
      throw err;
    }
  };

  const handleScorecardSubmit = async (
    interviewId: string,
    rating: number,
    recommendation: 'STRONG_HIRE' | 'HIRE' | 'NO_HIRE' | 'STRONG_NO_HIRE',
    notes: string,
    strengths?: string,
    concerns?: string
  ) => {
    try {
      await submitScorecard(
        interviewId,
        rating,
        recommendation,
        notes,
        strengths,
        concerns
      );
    } catch (err: any) {
      toastError(err?.message || 'Unable to submit scorecard', 'Scorecard Error');
    }
  };

  const handleReschedule = async (
    interviewId: string,
    newStart: string,
    newEnd: string,
    reason: string
  ) => {
    await rescheduleInterview(interviewId, newStart, newEnd, reason);
    setInterviews((prev) =>
      prev.map((inv) => {
        if (inv.id === interviewId) {
          return {
            ...inv,
            scheduledStart: newStart,
            scheduledEnd: newEnd,
            status: 'RESCHEDULED',
            rescheduleCount: inv.rescheduleCount + 1,
          };
        }
        return inv;
      })
    );
  };

  const handleCancel = async (interviewId: string, reason: string) => {
    await cancelInterview(interviewId, reason);
    setInterviews((prev) =>
      prev.map((inv) => {
        if (inv.id === interviewId) {
          return {
            ...inv,
            status: 'CANCELLED',
          };
        }
        return inv;
      })
    );
  };

  return (
    <div className="space-y-6 animate-fadeIn pb-8">
      {/* Top Header & Layout Toggle Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold text-slate-900">Interview Schedules</h1>
            <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
              Active Interview Loops
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Coordinate interview rounds, interviewer assignments, meeting links, and evaluator scorecards.
          </p>
        </div>

        {/* Action Controls & Layout Toggle */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Calendar / List View Toggle */}
          <div
            className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 shadow-sm"
            role="group"
            aria-label="Interview layout view selector"
          >
            <button
              type="button"
              onClick={() => {
                setLayoutView('calendar');
                info('Switched to Calendar layout.');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                layoutView === 'calendar'
                  ? 'bg-white text-purple-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              aria-pressed={layoutView === 'calendar'}
            >
              <CalendarIcon className="w-3.5 h-3.5" />
              <span>Calendar</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setLayoutView('list');
                info('Switched to List layout.');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                layoutView === 'list'
                  ? 'bg-white text-purple-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              aria-pressed={layoutView === 'list'}
            >
              <ListIcon className="w-3.5 h-3.5" />
              <span>List View</span>
            </button>
          </div>

          {/* Schedule Interview Action Button */}
          <Button
            variant="primary"
            size="md"
            onClick={() => setIsScheduleModalOpen(true)}
            leftIcon={<Plus className="w-4 h-4" />}
          >
            Schedule Interview
          </Button>
        </div>
      </div>

      {/* KPI Overview Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm">
          <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
            Total Rounds
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900">{stats.total}</span>
            <span className="text-[11px] text-slate-400">sessions</span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm">
          <p className="text-[11px] font-semibold text-purple-600 uppercase tracking-wider">
            Upcoming & Confirmed
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-purple-700">{stats.scheduled}</span>
            <span className="text-[11px] text-purple-400">active</span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm">
          <p className="text-[11px] font-semibold text-emerald-600 uppercase tracking-wider">
            Completed Rounds
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-emerald-700">{stats.completed}</span>
            <span className="text-[11px] text-emerald-400">conducted</span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm">
          <p className="text-[11px] font-semibold text-amber-600 uppercase tracking-wider">
            Pending Scorecards
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-amber-700">{stats.pendingScorecard}</span>
            <span className="text-[11px] text-amber-400">awaiting notes</span>
          </div>
        </div>
      </div>

      {/* Main Layout View (Calendar vs List Layout Toggle) */}
      {layoutView === 'calendar' ? (
        <InterviewCalendarView
          interviews={interviews}
          onSelectInterview={(inv) => setSelectedInterviewForDetail(inv)}
          onScheduleSlot={() => setIsScheduleModalOpen(true)}
        />
      ) : (
        <InterviewListView
          interviews={interviews}
          onSelectInterview={(inv) => setSelectedInterviewForDetail(inv)}
          onScheduleNew={() => setIsScheduleModalOpen(true)}
          onOpenScorecard={(inv) => setSelectedInterviewForDetail(inv)}
        />
      )}

      {/* Interview Scheduling Modal */}
      <InterviewSchedulingModal
        isOpen={isScheduleModalOpen}
        onClose={() => setIsScheduleModalOpen(false)}
        onSchedule={handleScheduleNew}
        existingInterviews={interviews}
        availableCandidates={candidateOptions}
        availableInterviewers={interviewers}
      />

      {/* Interview Detail & Scorecard Modal */}
      <InterviewDetailModal
        isOpen={!!selectedInterviewForDetail}
        interview={selectedInterviewForDetail}
        onClose={() => setSelectedInterviewForDetail(null)}
        onSubmitScorecard={handleScorecardSubmit}
        onOpenReschedule={(inv) => {
          setSelectedInterviewForDetail(null);
          setInterviewToReschedule(inv);
        }}
        onCancelInterview={handleCancel}
      />

      {/* Interview Reschedule Modal */}
      <InterviewRescheduleModal
        isOpen={!!interviewToReschedule}
        interview={interviewToReschedule}
        onClose={() => setInterviewToReschedule(null)}
        onReschedule={handleReschedule}
      />
    </div>
  );
};

export default HrInterviewsPage;
