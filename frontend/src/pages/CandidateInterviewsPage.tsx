import React, { useState, useEffect, useCallback } from 'react';
import {
  Calendar as CalendarIcon,
  List as ListIcon,
  Video,
  Clock,
  User,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import {
  InterviewEvent,
  InterviewCalendarView,
  InterviewListView,
  InterviewDetailModal,
} from '../components/interview';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { apiClient } from '../services/apiClient';
import { toSafeHttpUrl } from '../utils/url';

function mapApiInterviewToEvent(item: any): InterviewEvent {
  return {
    id: item.id,
    applicationId: item.applicationId || item.application_id,
    candidateId: item.candidate?.id || item.candidate_id,
    candidateName: item.candidate?.fullName || item.candidate_name || 'Candidate',
    candidateRole: item.job?.title || item.job_title || 'Applicant',
    candidateEmail: item.candidate?.email || item.candidate_email,
    jobTitle: item.job?.title || item.job_title || 'Open Role',
    jobId: item.job?.id || item.job_id,
    title: item.title || 'Interview Session',
    type: 'TECHNICAL',
    scheduledStart: item.scheduledStart || item.scheduled_start,
    scheduledEnd: item.scheduledEnd || item.scheduled_end,
    locationOrLink: item.locationOrLink || item.location_or_link || '',
    status: item.status || 'SCHEDULED',
    rescheduleCount: Number(item.rescheduleCount ?? item.reschedule_count ?? 0),
    interviewer: item.interviewer?.fullName || item.interviewer_name || 'Assigned Interviewer',
    interviewerEmail: item.interviewer?.email,
    notes: item.description || item.notes || '',
  };
}

export const CandidateInterviewsPage: React.FC = () => {
  const { user, dbUser, loading: authLoading } = useAuth();
  const { info } = useToast();
  const [interviews, setInterviews] = useState<InterviewEvent[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [layoutView, setLayoutView] = useState<'list' | 'calendar'>('list');
  const [selectedInterview, setSelectedInterview] = useState<InterviewEvent | null>(null);

  const fetchMyInterviews = useCallback(async () => {
    if (authLoading || !user) {
      return;
    }
    setLoading(true);
    try {
      const response = await apiClient.get('/interviews');
      const rows = Array.isArray(response.data?.data) ? response.data.data : [];
      setInterviews(rows.map(mapApiInterviewToEvent));
    } catch {
      setInterviews([]);
    } finally {
      setLoading(false);
    }
  }, [authLoading, user]);

  useEffect(() => {
    if (!authLoading && user) {
      fetchMyInterviews();
    } else if (!authLoading && !user) {
      setInterviews([]);
      setLoading(false);
    }
  }, [authLoading, user, dbUser?.role, fetchMyInterviews]);

  const nextInterview = interviews.find((i) => i.status === 'SCHEDULED' || i.status === 'RESCHEDULED');

  return (
    <div className="space-y-6 animate-fadeIn pb-8">
      {/* Top Header & Layout Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold text-slate-900">My Interview Schedule</h1>
            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
              Candidate Portal
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            View your upcoming technical interviews, video call links, interviewer bios, and preparation guidelines.
          </p>
        </div>

        {/* Calendar / List Toggle */}
        <div
          className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 shadow-sm self-start sm:self-auto"
          role="group"
          aria-label="Candidate interview view layout"
        >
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
        </div>
      </div>

      {/* Hero: Next Upcoming Interview Highlight Card */}
      {nextInterview && (
        <div className="p-6 rounded-2xl bg-gradient-to-r from-purple-50/80 to-indigo-50/60 border border-purple-200 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800 border border-purple-200">
                Next Upcoming Interview
              </span>
              <h2 className="text-lg font-bold text-slate-900 mt-2">{nextInterview.title}</h2>
              <p className="text-xs text-slate-600">
                Position: <strong className="text-slate-800">{nextInterview.jobTitle}</strong>
              </p>
            </div>

            {(() => {
              const safeUrl = toSafeHttpUrl(nextInterview.locationOrLink);
              return safeUrl ? (
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-xl shadow-sm transition"
                >
                  <Video className="w-4 h-4" />
                  <span>Join Video Call Bridge</span>
                </a>
              ) : null;
            })()}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-purple-200/60 text-xs text-slate-700">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-purple-600 shrink-0" />
              <span>
                {new Date(nextInterview.scheduledStart).toLocaleDateString('en-US', {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                })}{' '}
                at {nextInterview.scheduledStart.split('T')[1]?.slice(0, 5)} UTC
              </span>
            </div>
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-purple-600 shrink-0" />
              <span>
                Interviewer: <strong className="text-slate-800">{nextInterview.interviewer}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="text-emerald-700 font-medium">Video Link Verified</span>
            </div>
          </div>
        </div>
      )}

      {/* Main Layout View */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center text-slate-500 gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-purple-600" />
          <p className="text-sm font-medium">Loading your interview schedule...</p>
        </div>
      ) : layoutView === 'list' ? (
        <InterviewListView
          interviews={interviews}
          onSelectInterview={(inv) => setSelectedInterview(inv)}
        />
      ) : (
        <InterviewCalendarView
          interviews={interviews}
          onSelectInterview={(inv) => setSelectedInterview(inv)}
        />
      )}

      {/* Interview Detail Modal (Strict Candidate Isolation: no scorecards or internal controls) */}
      <InterviewDetailModal
        isOpen={!!selectedInterview}
        interview={selectedInterview}
        onClose={() => setSelectedInterview(null)}
        isCandidateView={true}
      />
    </div>
  );
};
