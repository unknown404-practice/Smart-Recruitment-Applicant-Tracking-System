import { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../services/apiClient';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface InterviewApplication {
  id: string;
  currentStage: string;
  candidate?: {
    name?: string;
    email?: string;
  };
  job?: {
    title?: string;
  };
}

export interface Interviewer {
  id: string;
  name: string;
  email: string;
  role?: string;
}

export interface InterviewRecord {
  id: string;
  applicationId?: string;
  application_id?: string;
  title: string;
  description?: string | null;
  scheduledStart?: string;
  scheduled_start?: string;
  scheduledEnd?: string;
  scheduled_end?: string;
  locationOrLink?: string | null;
  location_or_link?: string | null;
  status: string;
  rescheduleCount?: number;
  reschedule_count?: number;
  interviewerId?: string | null;
  interviewer_id?: string | null;
  interviewer_name?: string | null;
  candidate_name?: string;
  job_title?: string;
  interviewer?: {
    id?: string;
    fullName?: string;
    email?: string;
  };
  candidate?: {
    id?: string;
    fullName?: string;
    email?: string;
  };
  job?: {
    id?: string;
    title?: string;
    department?: string;
    location?: string;
    companyName?: string;
  };
}

export interface ScheduleInterviewInput {
  applicationId: string;
  interviewerId: string;
  title: string;
  description?: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  locationOrLink?: string | null;
}

export class InterviewRequestError extends Error {
  status?: number;
  code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'InterviewRequestError';
    this.status = status;
    this.code = code;
  }
}

export const useInterviews = () => {
  const [interviews, setInterviews] = useState<InterviewRecord[]>([]);
  const [interviewers, setInterviewers] = useState<Interviewer[]>([]);
  const [applications, setApplications] = useState<InterviewApplication[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [loadingOptions, setLoadingOptions] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const toast = useToast();
  const { user, dbUser, loading: authLoading } = useAuth();

  const fetchInterviews = useCallback(async () => {
    if (authLoading || !user) return;
    try {
      const response = await apiClient.get('/interviews');
      setInterviews(Array.isArray(response.data?.data) ? response.data.data : []);
      setError(null);
    } catch (err: any) {
      const message =
        err.response?.data?.error?.message ||
        err.message ||
        'Failed to fetch interviews';

      setError(message);
      setInterviews([]);
    } finally {
      setLoading(false);
    }
  }, [authLoading, user]);

  const fetchInterviewOptions = useCallback(async () => {
    if (authLoading || !user) return;
    setLoadingOptions(true);

    const [interviewerResult, applicationResult] = await Promise.allSettled([
      apiClient.get('/interviews/interviewers'),
      apiClient.get('/applications', { params: { page: 1, limit: 100 } }),
    ]);

    if (interviewerResult.status === 'fulfilled') {
      const interviewerData = interviewerResult.value.data?.data;
      setInterviewers(
        Array.isArray(interviewerData) ? interviewerData : []
      );
    } else {
      setInterviewers([]);
    }

    if (applicationResult.status === 'fulfilled') {
      const applicationData = applicationResult.value.data?.data;

      setApplications(
        Array.isArray(applicationData)
          ? applicationData.filter(
              (application: InterviewApplication) =>
                typeof application.id === 'string' &&
                UUID_REGEX.test(application.id)
            )
          : []
      );
    } else {
      setApplications([]);
    }

    if (
      interviewerResult.status === 'rejected' ||
      applicationResult.status === 'rejected'
    ) {
      setError('Some interview scheduling options could not be loaded.');
    } else {
      setError(null);
    }

    setLoadingOptions(false);
  }, [authLoading, user]);

  useEffect(() => {
    if (!authLoading && user) {
      fetchInterviews();
      fetchInterviewOptions();
    } else if (!authLoading && !user) {
      setInterviews([]);
      setInterviewers([]);
      setApplications([]);
      setLoading(false);
      setLoadingOptions(false);
    }
  }, [authLoading, user, dbUser?.role, dbUser?.company_id, fetchInterviews, fetchInterviewOptions]);

  const scheduleInterview = useCallback(
    async (payload: ScheduleInterviewInput): Promise<InterviewRecord> => {
      try {
        const response = await apiClient.post('/interviews', payload);
        const createdInterview = response.data?.data;

        toast.success(
          'Interview scheduled successfully.',
          'Interview Scheduled'
        );

        await Promise.all([fetchInterviews(), fetchInterviewOptions()]);

        return createdInterview;
      } catch (err: any) {
        const message =
          err.response?.data?.error?.message ||
          err.message ||
          'Failed to schedule interview';

        throw new InterviewRequestError(
          message,
          err.response?.status,
          err.response?.data?.error?.code
        );
      }
    },
    [fetchInterviews, fetchInterviewOptions, toast]
  );

  const rescheduleInterview = useCallback(
    async (
      interviewId: string,
      scheduledStart: string,
      scheduledEnd: string,
      reason: string
    ): Promise<void> => {
      try {
        await apiClient.patch(`/interviews/${interviewId}`, {
          scheduledStart,
          scheduledEnd,
          reason,
        });

        toast.success(
          'Interview rescheduled successfully.',
          'Interview Updated'
        );

        await Promise.all([fetchInterviews(), fetchInterviewOptions()]);
      } catch (err: any) {
        const message =
          err.response?.data?.error?.message ||
          err.message ||
          'Failed to reschedule interview';

        throw new InterviewRequestError(
          message,
          err.response?.status,
          err.response?.data?.error?.code
        );
      }
    },
    [fetchInterviews, fetchInterviewOptions, toast]
  );

  const cancelInterview = useCallback(
    async (interviewId: string, reason: string): Promise<void> => {
      try {
        await apiClient.patch(`/interviews/${interviewId}`, {
          status: 'CANCELLED',
          reason,
        });

        toast.info(
          'Interview cancelled.',
          'Interview Cancelled'
        );

        await Promise.all([fetchInterviews(), fetchInterviewOptions()]);
      } catch (err: any) {
        const message =
          err.response?.data?.error?.message ||
          err.message ||
          'Failed to cancel interview';

        throw new InterviewRequestError(
          message,
          err.response?.status,
          err.response?.data?.error?.code
        );
      }
    },
    [fetchInterviews, fetchInterviewOptions, toast]
  );

  const submitScorecard = useCallback(
    async (
      interviewId: string,
      rating: number,
      recommendation: string,
      confidentialNotes: string,
      strengths?: string,
      concerns?: string
    ): Promise<void> => {
      try {
        await apiClient.post(`/interviews/${interviewId}/feedback`, {
          rating,
          recommendation,
          confidentialNotes,
          strengths,
          concerns,
        });

        toast.success(
          'Evaluator scorecard submitted successfully.',
          'Scorecard Saved'
        );

        await Promise.all([fetchInterviews(), fetchInterviewOptions()]);
      } catch (err: any) {
        const message =
          err.response?.data?.error?.message ||
          err.message ||
          'Failed to submit scorecard';

        throw new InterviewRequestError(
          message,
          err.response?.status,
          err.response?.data?.error?.code
        );
      }
    },
    [fetchInterviews, fetchInterviewOptions, toast]
  );

  return {
    interviews,
    interviewers,
    applications,
    loading,
    loadingOptions,
    error,
    fetchInterviews,
    fetchInterviewOptions,
    scheduleInterview,
    rescheduleInterview,
    cancelInterview,
    submitScorecard,
  };
};

export default useInterviews;
