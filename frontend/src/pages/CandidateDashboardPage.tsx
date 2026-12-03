import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ROUTES } from '../constants/routes';
import {
  FileText,
  Clock,
  CheckCircle2,
  AlertCircle,
  ArrowUpRight,
  User,
  Briefcase,
  Sparkles,
  Calendar,
  Building2,
  MapPin,
  Filter,
  Check,
  Video,
  Search,
  Gift,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { Pagination } from '../components/ui/Pagination';
import { apiClient } from '../services/apiClient';
import {
  ProfileEditor,
  CandidateProfileData,
  ResumeDropzone,
  DocumentPreviewCard,
  ResumeDocument,
  ApplicationStatusCard,
  ApplicationRecord,
  JobApplicationModal,
} from '../components/candidate';
import { SPRING_GENTLE, StaggerContainer, StaggerItem } from '../components/animations';

// Application Stage Type
export type ApplicationStage = 'APPLIED' | 'SCREENING' | 'INTERVIEW' | 'SELECTED' | 'OFFERED' | 'HIRED' | 'REJECTED';

export type CandidateApplication = ApplicationRecord;

interface ToastNotification {
  id: number;
  type: 'success' | 'info' | 'error';
  message: string;
}

export const CandidateDashboardPage: React.FC = () => {
  const { user, dbUser, role } = useAuth();
  const isCandidateRole = role.toUpperCase() === 'CANDIDATE';

  // Active navigation tab
  const [activeTab, setActiveTab] = useState<'profile' | 'applications' | 'interviews' | 'jobs'>('profile');

  // Job Search Seeking Status
  const [seekingStatus, setSeekingStatus] = useState<'ACTIVELY_LOOKING' | 'OPEN_TO_OFFERS' | 'NOT_LOOKING'>(
    'ACTIVELY_LOOKING'
  );

  // ---------------------------------------------------------------------------
  // 1. Toast Notification System
  // ---------------------------------------------------------------------------
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const addToast = (message: string, type: 'success' | 'info' | 'error' = 'success') => {
    const id = Date.now();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  const removeToast = (id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // ---------------------------------------------------------------------------
  // 2. Candidate Profile State
  // ---------------------------------------------------------------------------
const [profileData, setProfileData] = useState<CandidateProfileData>({
  fullName: dbUser?.full_name || '',
  headline: '',
  phoneNumber: '',
  summary: '',
  skills: [],
  currentCompany: '',
  experienceYears: 0,
  location: '',
  linkedinUrl: '',
  githubUrl: '',
  portfolioUrl: '',
});

  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // ---------------------------------------------------------------------------
  // 3. Resume State & Upload
  // ---------------------------------------------------------------------------
const [activeResume, setActiveResume] = useState<ResumeDocument | null>(null);

  const [isUploadingResume, setIsUploadingResume] = useState(false);
  const [isDownloadingResume, setIsDownloadingResume] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const dropzoneRef = useRef<HTMLDivElement>(null);

  // Resume Upload Handler
const handleResumeUpload = async (file: File) => {
  setIsUploadingResume(true);
  setUploadProgress(0);
  setUploadError(null);

  const formData = new FormData();
  formData.append('resume', file);

  try {
    const response = await apiClient.post('/candidates/me/resume', formData, {
      onUploadProgress: (event) => {
        if (event.total) {
          setUploadProgress(Math.round((event.loaded * 100) / event.total));
        }
      },
    });

    const uploadedResume = response.data?.resume;

    if (!uploadedResume?.id) {
      throw new Error('The server did not return valid resume information.');
    }

    const newResume: ResumeDocument = {
      id: uploadedResume.id,
      fileName: uploadedResume.fileName,
      fileSize: Number(uploadedResume.fileSizeBytes),
      mimeType: uploadedResume.mimeType,
      uploadedAt: uploadedResume.createdAt,
      status: 'VERIFIED',
      sha256Hash: uploadedResume.sha256Hash,
    };

    setActiveResume(newResume);
    addToast('Resume uploaded and verified successfully!', 'success');
  } catch (error: any) {
    const message =
      error.response?.data?.error?.message ||
      error.response?.data?.message ||
      error.message ||
      'Resume upload failed. Please try again.';

    setUploadError(message);
    addToast(message, 'error');
  } finally {
    setIsUploadingResume(false);
    setUploadProgress(0);
  }
};


const handleResumeDownload = async () => {
  if (!activeResume?.id || isDownloadingResume) {
    if (!activeResume?.id) {
      addToast('No resume is available to download.', 'error');
    }
    return;
  }

  setIsDownloadingResume(true);

  let downloadUrl: string | null = null;

  try {
    const response = await apiClient.get(
      `/resumes/${activeResume.id}/download`,
      { responseType: 'blob' }
    );

    downloadUrl = window.URL.createObjectURL(
      new Blob([response.data], {
        type: activeResume.mimeType || 'application/pdf',
      })
    );

    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = activeResume.fileName;

    document.body.appendChild(link);
    link.click();
    link.remove();

    addToast('Resume downloaded successfully.', 'success');
  } catch (error: any) {
    addToast(
      error.response?.data?.error?.message ||
        'Failed to download resume.',
      'error'
    );
  } finally {
    if (downloadUrl) {
      const urlToRevoke = downloadUrl;
      window.setTimeout(() => {
        window.URL.revokeObjectURL(urlToRevoke);
      }, 1000);
    }

    setIsDownloadingResume(false);
  }
};

  const handleResumeReplace = () => {
    if (!isCandidateRole) {
      addToast(`Switch to a Candidate account to upload or replace resumes (current role: ${role}).`, 'info');
      return;
    }
    if (dropzoneRef.current) {
      dropzoneRef.current.scrollIntoView({ behavior: 'smooth' });
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept =
      '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    input.onchange = (e: any) => {
      const file: File | undefined = e.target.files?.[0];
      if (!file) return;

      const nameLower = file.name.toLowerCase();
      const allowedMimes = [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ];
      if (!nameLower.endsWith('.pdf') && !nameLower.endsWith('.docx') && !allowedMimes.includes(file.type)) {
        const msg = 'Invalid file format. Only PDF and DOCX files are supported.';
        setUploadError(msg);
        addToast(msg, 'error');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        const msg = `File size (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 5 MB limit.`;
        setUploadError(msg);
        addToast(msg, 'error');
        return;
      }
      handleResumeUpload(file);
    };
    input.click();
  };

  // ---------------------------------------------------------------------------
  // 4. Candidate Applications State & Pipeline Tracker (Per-user live DB synced)
  // ---------------------------------------------------------------------------
  const storageApplicationsKey = `smart_ats_candidate_applications_${user?.uid || 'guest'}`;

  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [candidateInterviews, setCandidateInterviews] = useState<any[]>([]);
  const [recommendedJobs, setRecommendedJobs] = useState<any[]>([]);

  const [selectedApplication, setSelectedApplication] = useState<ApplicationRecord | null>(null);
  const [appFilter, setAppFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Recommended Job Modal state
  const [selectedRecommendedJob, setSelectedRecommendedJob] = useState<any | null>(null);
  const [isJobModalOpen, setIsJobModalOpen] = useState(false);

  // Sync stored submitted applications from localStorage or backend
  const mapApiApplicationToRecord = (raw: any): ApplicationRecord => {
    const stage = (raw.currentStage || raw.stage || 'APPLIED') as ApplicationStage;
    const company = raw.company || raw.job?.companyName || raw.companyName || 'Hiring Company';
    const location = raw.location || raw.job?.location || 'Remote';
    const department = raw.department || raw.job?.department || 'General';
    const jobTitle = raw.jobTitle || raw.job?.title || 'Open Position';

    let submittedOn = raw.submittedOn;
    if (!submittedOn && (raw.appliedAt || raw.applied_at || raw.submittedAtIso)) {
      const d = new Date(raw.appliedAt || raw.applied_at || raw.submittedAtIso);
      if (!isNaN(d.getTime())) {
        submittedOn = d.toLocaleDateString('en-US', {
          month: 'short',
          day: '2-digit',
          year: 'numeric',
        });
      }
    }
    if (!submittedOn) {
      submittedOn = new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: '2-digit',
        year: 'numeric',
      });
    }

    return {
      ...raw,
      id: raw.id,
      jobId: raw.jobId || raw.job?.id || '',
      jobTitle,
      company,
      location,
      department,
      stage,
      submittedOn,
      submittedAtIso: raw.appliedAt || raw.applied_at || raw.submittedAtIso,
      nextAction:
        raw.nextAction ||
        (stage === 'APPLIED' ? 'Application received. Awaiting talent acquisition screening.' : `In ${stage} stage.`),
      resumeId: raw.resumeId || raw.resume_id,
      resumeFileName: raw.resumeFileName || raw.resume_file_name,
      resumeFileSize: raw.resumeFileSize || raw.resume_file_size,
      atsScore: raw.atsScore ?? 0,
      coverNotes: raw.coverNotes || raw.coverLetter || raw.cover_letter,
    };
  };

  useEffect(() => {
    let cancelled = false;

    // Reset state when switching user
    setApplications([]);
    setCandidateInterviews([]);

    // Fetch live published open positions for the Recommended Jobs tab
    apiClient
      .get('/jobs', { params: { status: 'PUBLISHED', limit: 6 } })
      .then((res) => {
        if (!cancelled && Array.isArray(res.data?.jobs)) {
          const mappedJobs = res.data.jobs.map((j: any) => {
            const haystack = `${j.title || ''} ${j.department || ''} ${j.description || ''}`.toLowerCase();
            const candidateSkills = profileData.skills || [];
            const matchedCount = candidateSkills.filter((s) => haystack.includes(s.toLowerCase())).length;
            const matchScore =
              candidateSkills.length > 0
                ? Math.min(98, Math.max(40, Math.round((matchedCount / Math.min(candidateSkills.length, 4)) * 100)))
                : 65;
            return {
              id: j.id,
              title: j.title,
              company: j.company_name || 'Hiring Company',
              location: j.location || 'Remote',
              department: j.department || 'Engineering',
              employmentType: j.employment_type || 'Full-time',
              salaryMin: j.salary_min,
              salaryMax: j.salary_max,
              salary:
                j.salary_min != null && j.salary_max != null
                  ? `$${Math.round(j.salary_min / 1000)}k - $${Math.round(j.salary_max / 1000)}k`
                  : 'Competitive',
              matchScore,
              tags: [j.department || 'Engineering', j.employment_type || 'Full-time', j.location || 'Remote'],
              posted: j.published_at ? new Date(j.published_at).toLocaleDateString() : 'Active',
            };
          });
          setRecommendedJobs(mappedJobs);
        }
      })
      .catch(() => {
        // Ignore offline jobs fetch error
      });

    if (!dbUser?.id || !isCandidateRole) {
      return () => {
        cancelled = true;
      };
    }

    // Load candidate's real applications from backend
    apiClient
      .get('/applications/me')
      .then((res) => {
        if (cancelled) return;
        if (res.data?.applications && Array.isArray(res.data.applications)) {
          const mappedApiApps = res.data.applications.map(mapApiApplicationToRecord);
          setApplications(mappedApiApps);
          try {
            localStorage.setItem(storageApplicationsKey, JSON.stringify(mappedApiApps));
          } catch {
            // ignore storage errors
          }
        }
      })
      .catch(() => {
        if (cancelled) return;
        try {
          const storedRaw = localStorage.getItem(storageApplicationsKey);
          if (storedRaw) {
            const storedList = JSON.parse(storedRaw);
            if (Array.isArray(storedList)) {
              setApplications(storedList.map(mapApiApplicationToRecord));
            }
          }
        } catch {
          // ignore parse errors
        }
      });

    // Load candidate's real interviews from backend
    apiClient
      .get('/interviews')
      .then((res) => {
        if (cancelled) return;
        const list = res.data?.interviews || res.data?.data || [];
        if (Array.isArray(list)) {
          setCandidateInterviews(list);
        }
      })
      .catch(() => {
        // ignore offline errors
      });

    return () => {
      cancelled = true;
    };
  }, [dbUser?.id, isCandidateRole, storageApplicationsKey, profileData.skills]);

  // Load the authenticated candidate's saved profile and latest resume.
  useEffect(() => {
    if (!dbUser?.id || !isCandidateRole) {
      setActiveResume(null);
      setProfileData({
        fullName: dbUser?.full_name || '',
        headline: '',
        phoneNumber: '',
        summary: '',
        skills: [],
        currentCompany: '',
        experienceYears: 0,
        location: '',
        linkedinUrl: '',
        githubUrl: '',
        portfolioUrl: '',
      });
      return;
    }

    let cancelled = false;

    const loadCandidateProfile = async () => {
      try {
        const response = await apiClient.get('/candidates/me');
        const profile = response.data?.profile;

        if (!profile || cancelled) {
          return;
        }

        setProfileData((prev) => ({
          ...prev,
          fullName: profile.name ?? dbUser.full_name ?? '',
          phoneNumber: profile.phone ?? '',
          location: profile.location ?? '',
          headline: profile.headline ?? '',
          summary: profile.summary ?? '',
          skills: Array.isArray(profile.skills) ? profile.skills : [],
          currentCompany: profile.currentCompany ?? '',
          experienceYears: profile.experienceYears ?? 0,
          linkedinUrl: profile.linkedinUrl ?? '',
          githubUrl: profile.githubUrl ?? '',
          portfolioUrl: profile.portfolioUrl ?? '',
        }));

        if (
          profile.seekingStatus === 'ACTIVELY_LOOKING' ||
          profile.seekingStatus === 'OPEN_TO_OFFERS' ||
          profile.seekingStatus === 'NOT_LOOKING'
        ) {
          setSeekingStatus(profile.seekingStatus);
        }

        if (profile.resume?.id) {
          setActiveResume({
            id: profile.resume.id,
            fileName: profile.resume.fileName ?? 'Resume',
            fileSize: Number(profile.resume.fileSizeBytes ?? 0),
            mimeType: profile.resume.mimeType ?? '',
            uploadedAt: profile.resume.createdAt ?? '',
            status: 'VERIFIED',
            sha256Hash: profile.resume.sha256Hash,
          });
        } else {
          setActiveResume(null);
        }
      } catch (error) {
        if (!cancelled) {
          console.warn('[CandidateDashboardPage] Profile fetch notice:', error);
        }
      }
    };

    loadCandidateProfile();

    return () => {
      cancelled = true;
    };
  }, [dbUser?.id, dbUser?.full_name, isCandidateRole]);

  // Handle Application Withdrawal (persisted via DELETE /api/applications/:id/withdraw)
  const handleWithdrawApplication = async (appId: string) => {
    try {
      await apiClient.delete(`/applications/${appId}/withdraw`);
      setApplications((prev) => {
        const updated = prev.filter((app) => app.id !== appId);
        try {
          localStorage.setItem(storageApplicationsKey, JSON.stringify(updated));
        } catch {
          // ignore
        }
        return updated;
      });
      addToast('Application withdrawn successfully.', 'info');
    } catch (err: any) {
      const msg = err.response?.data?.error?.message || err.message || 'Failed to withdraw application.';
      addToast(msg, 'error');
    }
  };

  // Filtered applications by stage & search query
  const [applicationsPage, setApplicationsPage] = useState<number>(1);
  const APPLICATIONS_PER_PAGE = 3;

  const filteredApplications = useMemo(() => {
    return applications.filter((app) => {
      const matchesStage = appFilter === 'ALL' || app.stage === appFilter;
      const query = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !query ||
        app.jobTitle.toLowerCase().includes(query) ||
        app.company.toLowerCase().includes(query) ||
        (app.department && app.department.toLowerCase().includes(query)) ||
        (app.location && app.location.toLowerCase().includes(query));

      return matchesStage && matchesSearch;
    });
  }, [applications, appFilter, searchQuery]);

  // Reset page when filter or search changes
  useEffect(() => {
    setApplicationsPage(1);
  }, [appFilter, searchQuery]);

  const totalAppPages = Math.ceil(filteredApplications.length / APPLICATIONS_PER_PAGE);
  const paginatedApplications = useMemo(() => {
    const start = (applicationsPage - 1) * APPLICATIONS_PER_PAGE;
    return filteredApplications.slice(start, start + APPLICATIONS_PER_PAGE);
  }, [filteredApplications, applicationsPage]);

  // ---------------------------------------------------------------------------
  // 5. Dynamic Profile Completeness Calculation
  // ---------------------------------------------------------------------------
  const profileCompleteness = useMemo(() => {
    let score = 0;
    if (profileData.fullName.trim()) score += 15;
    if (profileData.headline.trim()) score += 15;
    if (profileData.phoneNumber.trim()) score += 10;
    if (profileData.summary.trim().length >= 20) score += 15;
    if (profileData.skills.length >= 3) score += 20;
    if (activeResume) score += 25;
    return Math.min(score, 100);
  }, [profileData, activeResume]);

  // ---------------------------------------------------------------------------
  // 6. Profile Save Handler
  // ---------------------------------------------------------------------------
const handleSaveProfile = async (updatedData: CandidateProfileData) => {
  setIsSavingProfile(true);

  try {
    await apiClient.put('/candidates/me', {
      fullName: updatedData.fullName,
      location: updatedData.location,
      summary: updatedData.summary,
      skills: updatedData.skills,
      phone: updatedData.phoneNumber,
      headline: updatedData.headline,
      currentCompany: updatedData.currentCompany,
      experienceYears: Number(updatedData.experienceYears) || 0,
      linkedinUrl: updatedData.linkedinUrl,
      githubUrl: updatedData.githubUrl,
      portfolioUrl: updatedData.portfolioUrl,
    });

    setProfileData(updatedData);
    addToast('Candidate profile updated successfully!', 'success');
  } catch (error: any) {
    const message =
      error.response?.data?.error?.message ||
      'Failed to save profile. Please try again.';

    addToast(message, 'error');
    throw error;
  } finally {
    setIsSavingProfile(false);
  }
};

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8 animate-fadeIn">
      {/* --------------------------------------------------------------------- */}
      {/* Toast Notification Stack */}
      {/* --------------------------------------------------------------------- */}
      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-md w-full pointer-events-none">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`p-4 rounded-xl shadow-lg border flex items-center justify-between gap-3 pointer-events-auto transition-all transform animate-slideUp ${
                toast.type === 'success'
                  ? 'bg-emerald-900/95 text-emerald-100 border-emerald-700'
                  : toast.type === 'error'
                  ? 'bg-rose-900/95 text-rose-100 border-rose-700'
                  : 'bg-slate-900/95 text-slate-100 border-slate-700'
              }`}
            >
              <div className="flex items-center gap-2.5 text-xs font-medium">
                {toast.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : toast.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                ) : (
                  <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
                )}
                <span>{toast.message}</span>
              </div>
              <button
                onClick={() => removeToast(toast.id)}
                className="text-slate-400 hover:text-white text-xs font-bold p-1 rounded-md"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* Candidate Portal Header Banner */}
      {/* --------------------------------------------------------------------- */}
      <motion.div 
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={SPRING_GENTLE}
        className="bg-white rounded-3xl border border-slate-200/90 shadow-sm hover:shadow-md transition-shadow p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6"
      >
        <div className="flex items-start gap-5">
          <div className="relative">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-gradient-to-tr from-brand-600 to-indigo-500 text-white flex items-center justify-center font-bold text-2xl sm:text-3xl shadow-md border-2 border-white">
              {profileData.fullName
                ? profileData.fullName
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .substring(0, 2)
                    .toUpperCase()
                : 'CD'}
            </div>
            <span
              className={`absolute -bottom-1 -right-1 w-4 h-4 sm:w-5 sm:h-5 rounded-full border-2 border-white ${
                seekingStatus === 'ACTIVELY_LOOKING'
                  ? 'bg-emerald-500'
                  : seekingStatus === 'OPEN_TO_OFFERS'
                  ? 'bg-indigo-500'
                  : 'bg-slate-400'
              }`}
              title={`Status: ${seekingStatus}`}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                {profileData.fullName || 'Candidate Portal'}
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                <Check className="w-3 h-3" />
                Verified Candidate
              </span>
            </div>

            <p className="text-sm font-medium text-slate-600 line-clamp-1 max-w-2xl">
              {profileData.headline || 'Add your professional headline in the Profile Editor'}
            </p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 pt-1">
              {profileData.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  {profileData.location}
                </span>
              )}
              {profileData.currentCompany && (
                <span className="inline-flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-slate-400" />
                  {profileData.currentCompany}
                </span>
              )}
              {profileData.experienceYears && (
                <span className="inline-flex items-center gap-1">
                  <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                  {profileData.experienceYears} Years Exp.
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Seeking Status & Profile Completeness Pill */}
        <div className="flex flex-col sm:flex-row lg:flex-col items-start lg:items-end justify-between gap-4 pt-4 lg:pt-0 border-t lg:border-t-0 border-slate-100">
          {/* Status Dropdown */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-500">Status:</span>
            <select
              value={seekingStatus}
              onChange={async (e) => {
                const nextStatus = e.target.value as 'ACTIVELY_LOOKING' | 'OPEN_TO_OFFERS' | 'NOT_LOOKING';
                const label = e.target.options[e.target.selectedIndex].text;
                const prevStatus = seekingStatus;
                setSeekingStatus(nextStatus);
                try {
                  await apiClient.put('/candidates/me', { seekingStatus: nextStatus });
                  addToast(`Job search status saved: ${label}`, 'info');
                } catch {
                  setSeekingStatus(prevStatus);
                  addToast('Failed to save job search status.', 'error');
                }
              }}
              className="text-xs font-bold rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500 cursor-pointer"
            >
              <option value="ACTIVELY_LOOKING">🟢 Actively Interviewing</option>
              <option value="OPEN_TO_OFFERS">🔵 Open to Offers</option>
              <option value="NOT_LOOKING">⚪ Not Looking</option>
            </select>
          </div>

          {/* Completeness Meter */}
          <div className="w-full sm:w-56 space-y-1.5">
            <div className="flex justify-between items-center text-xs">
              <span className="font-semibold text-slate-700">Profile Completeness</span>
              <span
                className={`font-bold font-mono ${
                  profileCompleteness === 100
                    ? 'text-emerald-600'
                    : profileCompleteness >= 75
                    ? 'text-brand-600'
                    : 'text-amber-600'
                }`}
              >
                {profileCompleteness}%
              </span>
            </div>
            <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden border border-slate-200/60">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${profileCompleteness}%` }}
                transition={{ duration: 0.8, ease: "easeOut" }}
                className={`h-full rounded-full ${
                  profileCompleteness === 100
                    ? 'bg-emerald-500'
                    : profileCompleteness >= 75
                    ? 'bg-brand-600'
                    : 'bg-amber-500'
                }`}
              />
            </div>
          </div>
        </div>
      </motion.div>

      {/* --------------------------------------------------------------------- */}
      {/* Summary KPI Stat Cards */}
      {/* --------------------------------------------------------------------- */}
      <StaggerContainer className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {/* Active Applications */}
        <StaggerItem>
          <motion.div
            whileHover={{ y: -4, scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setActiveTab('applications')}
            className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-sm hover:border-brand-300 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <div className="p-3 rounded-xl bg-blue-50 text-blue-600 group-hover:scale-105 transition-transform">
                <FileText className="w-6 h-6" />
              </div>
              <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md">
                In Review
              </span>
            </div>
            <div className="mt-4">
              <p className="text-2xl font-black text-slate-900">{applications.length}</p>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mt-0.5">
                Active Applications
              </p>
            </div>
          </motion.div>
        </StaggerItem>

        {/* Scheduled Interviews */}
        <StaggerItem>
          <motion.div
            whileHover={{ y: -4, scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setActiveTab('interviews')}
            className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-sm hover:border-brand-300 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <div className="p-3 rounded-xl bg-purple-50 text-purple-600 group-hover:scale-105 transition-transform">
                <Clock className="w-6 h-6" />
              </div>
              <span className="text-[10px] font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded-md">
                {candidateInterviews.some((i) => i.status === 'SCHEDULED') ? 'Upcoming' : 'Up to date'}
              </span>
            </div>
            <div className="mt-4">
              <p className="text-2xl font-black text-slate-900">
                {candidateInterviews.filter((i) => i.status === 'SCHEDULED').length}
              </p>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mt-0.5">
                Scheduled Interviews
              </p>
            </div>
          </motion.div>
        </StaggerItem>

        {/* ATS Readiness / Master Resume */}
        <StaggerItem>
          <motion.div
            whileHover={{ y: -4, scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setActiveTab('profile')}
            className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-sm hover:border-brand-300 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <div className="p-3 rounded-xl bg-emerald-50 text-emerald-600 group-hover:scale-105 transition-transform">
                <Sparkles className="w-6 h-6" />
              </div>
              <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md">
                ATS 96%
              </span>
            </div>
            <div className="mt-4">
              <p className="text-2xl font-black text-emerald-600">
                {activeResume ? 'Active' : 'Missing'}
              </p>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mt-0.5">
                Master Resume Status
              </p>
            </div>
          </motion.div>
        </StaggerItem>

        {/* Skills Tagged */}
        <StaggerItem>
          <motion.div
            whileHover={{ y: -4, scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setActiveTab('profile')}
            className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-sm hover:border-brand-300 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <div className="p-3 rounded-xl bg-brand-50 text-brand-600 group-hover:scale-105 transition-transform">
                <Briefcase className="w-6 h-6" />
              </div>
              <span className="text-[10px] font-bold text-brand-600 bg-brand-50 px-2 py-0.5 rounded-md">
                High Match
              </span>
            </div>
            <div className="mt-4">
              <p className="text-2xl font-black text-slate-900">{profileData.skills.length}</p>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mt-0.5">
                Validated Tech Skills
              </p>
            </div>
          </motion.div>
        </StaggerItem>
      </StaggerContainer>

      {/* --------------------------------------------------------------------- */}
      {/* Navigation Tabs Bar */}
      {/* --------------------------------------------------------------------- */}
      <div className="border-b border-slate-200">
        <nav className="flex space-x-2 sm:space-x-8 overflow-x-auto no-scrollbar">
          <button
            onClick={() => setActiveTab('profile')}
            className={`relative py-3.5 px-3 font-bold text-sm whitespace-nowrap transition-colors flex items-center gap-2 ${
              activeTab === 'profile'
                ? 'text-brand-600'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <User className="w-4 h-4" />
            Profile & Resume Widget
            {activeTab === 'profile' && (
              <motion.span
                layoutId="candidate-dashboard-active-tab"
                className="absolute bottom-0 left-0 right-0 h-0.5 bg-brand-600 rounded-full"
                transition={SPRING_GENTLE}
              />
            )}
          </button>

          <button
            onClick={() => setActiveTab('applications')}
            className={`relative py-3.5 px-3 font-bold text-sm whitespace-nowrap transition-colors flex items-center gap-2 ${
              activeTab === 'applications'
                ? 'text-brand-600'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="w-4 h-4" />
            My Applications
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
              {applications.length}
            </span>
            {activeTab === 'applications' && (
              <motion.span
                layoutId="candidate-dashboard-active-tab"
                className="absolute bottom-0 left-0 right-0 h-0.5 bg-brand-600 rounded-full"
                transition={SPRING_GENTLE}
              />
            )}
          </button>

          <button
            onClick={() => setActiveTab('interviews')}
            className={`relative py-3.5 px-3 font-bold text-sm whitespace-nowrap transition-colors flex items-center gap-2 ${
              activeTab === 'interviews'
                ? 'text-brand-600'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Calendar className="w-4 h-4" />
            Interview Schedule
            <span className="w-2 h-2 rounded-full bg-purple-500" />
            {activeTab === 'interviews' && (
              <motion.span
                layoutId="candidate-dashboard-active-tab"
                className="absolute bottom-0 left-0 right-0 h-0.5 bg-brand-600 rounded-full"
                transition={SPRING_GENTLE}
              />
            )}
          </button>

          <button
            onClick={() => setActiveTab('jobs')}
            className={`relative py-3.5 px-3 font-bold text-sm whitespace-nowrap transition-colors flex items-center gap-2 ${
              activeTab === 'jobs'
                ? 'text-brand-600'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Sparkles className="w-4 h-4 text-amber-500" />
            Recommended Jobs
            {activeTab === 'jobs' && (
              <motion.span
                layoutId="candidate-dashboard-active-tab"
                className="absolute bottom-0 left-0 right-0 h-0.5 bg-brand-600 rounded-full"
                transition={SPRING_GENTLE}
              />
            )}
          </button>

          <Link
            to={ROUTES.CANDIDATE_OFFERS}
            className="py-3.5 px-3 border-b-2 font-bold text-sm whitespace-nowrap transition-colors flex items-center gap-2 border-transparent text-emerald-600 hover:text-emerald-700 hover:border-emerald-300"
          >
            <Gift className="w-4 h-4 text-emerald-600" />
            Offers & Onboarding
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
              New
            </span>
          </Link>
        </nav>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* Tab Panels with Smooth Transitions */}
      {/* --------------------------------------------------------------------- */}
      <AnimatePresence mode="wait">
        {/* TAB 1: Profile & Resume Widget (Core Deliverable) */}
        {activeTab === 'profile' && (
          <motion.div
            key="profile"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={SPRING_GENTLE}
            className="space-y-8"
          >
            {/* Top Resume Upload / Document Preview Section */}
          <div ref={dropzoneRef} className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                  <FileText className="w-5 h-5 text-brand-600" />
                  Master Resume Document
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Used by our ATS to pre-fill applications and match you with open engineering positions.
                </p>
              </div>
              {activeResume && (
                <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1.5 self-start sm:self-auto">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Synced with Recruiter Pipeline
                </span>
              )}
            </div>

            {!isCandidateRole && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  You are signed in with <strong>{role}</strong> privileges. Candidate profile editing and resume uploads are restricted to Candidate accounts.
                </span>
              </div>
            )}

            {/* Display Document Preview Card OR Drag-and-Drop Resume Dropzone */}
            {activeResume ? (
              <div className="space-y-4">
                {isUploadingResume && (
                  <div className="p-4 rounded-xl bg-brand-50 border border-brand-200 space-y-2">
                    <div className="flex justify-between text-xs font-semibold text-brand-800">
                      <span>Replacing resume & verifying SHA-256 checksum...</span>
                      <span className="font-mono">{uploadProgress}%</span>
                    </div>
                    <div className="w-full bg-brand-100 h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-brand-600 h-full rounded-full transition-all duration-300"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {uploadError && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{uploadError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUploadError(null)}
                      className="font-semibold underline text-rose-700 hover:text-rose-900"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                <DocumentPreviewCard
                  resume={activeResume}
                  isReplacing={isUploadingResume}
                  onReplaceClick={handleResumeReplace}
                  onDownloadClick={handleResumeDownload}
                  candidateProfile={{
                    fullName: profileData.fullName,
                    email: dbUser?.email,
                    headline: profileData.headline,
                    summary: profileData.summary,
                    skills: profileData.skills,
                    currentCompany: profileData.currentCompany,
                    experienceYears:
                      profileData.experienceYears !== '' && profileData.experienceYears !== undefined
                        ? Number(profileData.experienceYears)
                        : undefined,
                  }}
                />
              </div>
            ) : (
              <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200/90 shadow-sm space-y-4">
                <div className="max-w-xl">
                  <h3 className="font-bold text-slate-900 text-base">Upload Your Resume</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Drag and drop your resume file or browse from your computer. Files are cryptographically hashed and stored privately.
                  </p>
                </div>
                <ResumeDropzone
                  onFileSelect={handleResumeUpload}
                  isUploading={isUploadingResume}
                  uploadProgress={uploadProgress}
                  errorMessage={uploadError}
                  onClearError={() => setUploadError(null)}
                  disabled={!isCandidateRole}
                />
              </div>
            )}
          </div>

          {/* Profile Editor Form */}
          <ProfileEditor
            initialData={profileData}
            onSave={handleSaveProfile}
            isSaving={isSavingProfile}
            onCancel={() => addToast('Profile edits reset to last saved state.', 'info')}
          />
        </motion.div>
      )}

      {/* TAB 2: Applications Tracker & Status Cards (Floor 11 Deliverable) */}
      {activeTab === 'applications' && (
        <motion.div
          key="applications"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={SPRING_GENTLE}
          className="space-y-6"
        >
          {/* Controls Bar: Search & Stage Filtering */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/90 shadow-sm">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
              {/* Search Applications Input */}
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by job title, company, or department..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3.5 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50/70 focus:outline-none focus:ring-2 focus:ring-brand-500 text-slate-800 placeholder:text-slate-400"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs p-1"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* Stage Filter Selector */}
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-slate-400 shrink-0" />
                <select
                  value={appFilter}
                  onChange={(e) => setAppFilter(e.target.value)}
                  className="text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500 cursor-pointer"
                >
                  <option value="ALL">All Stages ({applications.length})</option>
                  <option value="APPLIED">Applied</option>
                  <option value="SCREENING">Screening</option>
                  <option value="INTERVIEW">Interview</option>
                  <option value="OFFERED">Offered / Selected</option>
                  <option value="REJECTED">Declined / Closed</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-3 text-xs text-slate-500">
              <span className="font-medium">
                Showing <strong className="text-slate-800">{filteredApplications.length}</strong> of{' '}
                <strong className="text-slate-800">{applications.length}</strong> active applications
              </span>
            </div>
          </div>

          {/* Application Status Cards List */}
          {filteredApplications.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-12 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <FileText className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-800">No applications found</h3>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  {searchQuery || appFilter !== 'ALL'
                    ? 'No applications match your active search and filter criteria. Try clearing filters.'
                    : 'You have not submitted any applications yet. Explore published career openings to apply.'}
                </p>
              </div>
              <div className="pt-2 flex items-center justify-center gap-3">
                {(searchQuery || appFilter !== 'ALL') && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSearchQuery('');
                      setAppFilter('ALL');
                    }}
                  >
                    Clear Filters
                  </Button>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => (window.location.href = '/jobs')}
                  rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                >
                  Browse Open Jobs
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div
                role="status"
                aria-live="polite"
                className="sr-only"
              >
                Showing page {applicationsPage} of {totalAppPages}, {filteredApplications.length} total applications matching criteria.
              </div>

              <div className="space-y-4">
                {paginatedApplications.map((app) => (
                  <ApplicationStatusCard
                    key={app.id}
                    application={app}
                    onWithdraw={handleWithdrawApplication}
                    onViewDetails={(appRecord) => setSelectedApplication(appRecord)}
                  />
                ))}
              </div>

              {/* Pagination Controls */}
              {totalAppPages > 1 && (
                <div className="pt-4 border-t border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <p className="text-xs text-slate-500">
                    Showing <strong className="text-slate-800">{(applicationsPage - 1) * APPLICATIONS_PER_PAGE + 1}</strong> to{' '}
                    <strong className="text-slate-800">
                      {Math.min(applicationsPage * APPLICATIONS_PER_PAGE, filteredApplications.length)}
                    </strong>{' '}
                    of <strong className="text-slate-800">{filteredApplications.length}</strong> applications
                  </p>
                  <Pagination
                    currentPage={applicationsPage}
                    totalPages={totalAppPages}
                    onPageChange={(p) => {
                      setApplicationsPage(p);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </motion.div>
      )}

      {/* TAB 3: Interviews & Timeline */}
      {activeTab === 'interviews' && (
        <motion.div
          key="interviews"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={SPRING_GENTLE}
          className="space-y-6"
        >
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">Upcoming Interviews</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Review your interview rounds, video conference links, and preparation recommendations.
                </p>
              </div>
              <Link
                to={ROUTES.CANDIDATE_INTERVIEWS}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-xl transition shadow-sm self-start sm:self-auto"
              >
                <Calendar className="w-4 h-4" />
                <span>Calendar & List Layout View →</span>
              </Link>
            </div>

            {/* Upcoming Interview Cards from Live API */}
            {candidateInterviews.length === 0 ? (
              <div className="p-8 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-3">
                <Calendar className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-slate-800">No interviews scheduled yet</p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    When HR schedules an interview for your applications, the round details and meeting link will appear here automatically.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {candidateInterviews.map((iv) => (
                  <div
                    key={iv.id}
                    className="p-6 rounded-2xl bg-gradient-to-r from-purple-50/70 to-indigo-50/50 border border-purple-200/80 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <span className="px-3 py-1 rounded-full text-xs font-bold bg-purple-100 text-purple-800 border border-purple-200">
                          {iv.status || 'SCHEDULED'}
                        </span>
                        <h3 className="text-xl font-extrabold text-slate-900 mt-2">
                          {iv.title} — {iv.job?.title || 'Open Role'}
                        </h3>
                        <p className="text-xs text-slate-600 mt-1 flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-purple-600" />
                          {iv.scheduledStart
                            ? new Date(iv.scheduledStart).toLocaleString()
                            : 'Scheduled time TBD'}
                        </p>
                      </div>

                      {iv.locationOrLink && (
                        <Button
                          variant="primary"
                          size="md"
                          onClick={() => window.open(iv.locationOrLink, '_blank', 'noopener,noreferrer')}
                          leftIcon={<Video className="w-4 h-4" />}
                        >
                          Join Meeting
                        </Button>
                      )}
                    </div>

                    <div className="pt-3 border-t border-purple-200/60 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div>
                        <span className="text-slate-500 font-semibold">Interviewer:</span>
                        <p className="font-bold text-slate-800 mt-0.5">
                          {iv.interviewer?.fullName || 'Assigned Panel'}
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-500 font-semibold">Company:</span>
                        <p className="font-bold text-slate-800 mt-0.5">
                          {iv.job?.companyName || 'Hiring Team'}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Interview Prep Checklist */}
            <div className="border border-slate-200 rounded-xl p-5 space-y-3 bg-slate-50/50">
              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Interview Preparation Checklist
              </h4>
              <ul className="space-y-2 text-xs text-slate-600">
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-brand-600" />
                  Have your active master resume accessible for review
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-brand-600" />
                  Test microphone, camera, and screen sharing before the scheduled call
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-brand-600" />
                  Review the job description and recent engineering projects before joining
                </li>
              </ul>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 4: Recommended Jobs */}
      {activeTab === 'jobs' && (
        <motion.div
          key="jobs"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={SPRING_GENTLE}
          className="space-y-6"
        >
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-amber-500" />
                  AI Job Recommendations Matching Your Skills
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Positions matched against your tagged competencies ({profileData.skills.slice(0, 4).join(', ')})
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => (window.location.href = '/jobs')}
                rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              >
                Browse All Jobs
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {recommendedJobs.map((job) => (
                <div
                  key={job.id}
                  className="p-5 rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-md transition-all flex flex-col justify-between space-y-4 bg-white"
                >
                  <div className="space-y-2">
                    <div className="flex justify-between items-start">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {job.matchScore}% Match
                      </span>
                      <span className="text-[10px] text-slate-400">{job.posted}</span>
                    </div>

                    <h3 className="font-bold text-slate-900 text-base">{job.title}</h3>
                    <p className="text-xs text-slate-600 font-medium">{job.company}</p>

                    <div className="flex items-center gap-2 text-xs text-slate-500 pt-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span>{job.location}</span>
                    </div>

                    <p className="text-xs font-bold text-slate-800">{job.salary}</p>

                    <div className="flex flex-wrap gap-1.5 pt-2">
                      {job.tags.map((tag: string) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-100 text-slate-700"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    className="w-full text-xs"
                    disabled={!isCandidateRole}
                    onClick={() => {
                      setSelectedRecommendedJob({
                        id: job.id,
                        title: job.title,
                        company_name: job.company,
                        location: job.location,
                        department: job.department || 'Engineering',
                        employment_type: job.employmentType || 'Full-time',
                        salary_min: job.salaryMin,
                        salary_max: job.salaryMax,
                      });
                      setIsJobModalOpen(true);
                    }}
                  >
                    {isCandidateRole ? 'Apply with Active Resume' : 'Candidate Account Required'}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* --------------------------------------------------------------------- */}
      {/* Modal: Application Details Modal */}
      {/* --------------------------------------------------------------------- */}
      {selectedApplication && (
        <Modal
          isOpen={!!selectedApplication}
          onClose={() => setSelectedApplication(null)}
          title={selectedApplication.jobTitle}
          subtitle={`${selectedApplication.company} • ${selectedApplication.location}`}
          size="lg"
          footer={
            <div className="flex items-center justify-between w-full">
              <span className="text-xs text-slate-500">
                Applied with Master Resume on {selectedApplication.submittedOn}
              </span>
              <Button variant="outline" size="sm" onClick={() => setSelectedApplication(null)}>
                Close
              </Button>
            </div>
          }
        >
          <div className="space-y-6">
            {/* Stage Timeline */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                Recruitment Pipeline Stage
              </h4>
              <div className="flex items-center justify-between bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="space-y-0.5">
                  <Badge variant={selectedApplication.stage} size="md" dot>
                    {selectedApplication.stage}
                  </Badge>
                  <p className="text-xs text-slate-600 mt-2">{selectedApplication.nextAction}</p>
                </div>
                {selectedApplication.salaryRange && (
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold">Compensation</span>
                    <p className="text-xs font-bold text-slate-900 mt-0.5">
                      {selectedApplication.salaryRange}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Next Action & Details */}
            {selectedApplication.interviewDate && (
              <div className="p-4 rounded-xl bg-purple-50/70 border border-purple-200 space-y-2">
                <h5 className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-purple-600" />
                  Scheduled Round Details
                </h5>
                <p className="text-xs text-purple-800 font-semibold">{selectedApplication.interviewDate}</p>
                {selectedApplication.interviewer && (
                  <p className="text-xs text-purple-700">
                    Interviewer: {selectedApplication.interviewer}
                  </p>
                )}
              </div>
            )}

            {/* Submitted Cover Notes */}
            {selectedApplication.coverNotes && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Submitted Cover Notes
                </h4>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-xs leading-relaxed italic whitespace-pre-line">
                  "{selectedApplication.coverNotes}"
                </div>
              </div>
            )}

            {/* Submitted Documents & Profile Summary */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                Attached Application Materials
              </h4>
              <div className="p-3 bg-white border border-slate-200 rounded-xl flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <FileText className="w-5 h-5 text-rose-500" />
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      {selectedApplication.resumeFileName || (activeResume ? activeResume.fileName : 'Uploaded Resume')}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      PDF Document • ATS {selectedApplication.atsScore || 96}% Verified
                    </p>
                  </div>
                </div>
                <Badge variant="success" size="sm">
                  Active in Review
                </Badge>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* Modal: Job Application Modal (Apply from Recommended Jobs) */}
      {/* --------------------------------------------------------------------- */}
      {isJobModalOpen && selectedRecommendedJob && (
        <JobApplicationModal
          isOpen={isJobModalOpen}
          onClose={() => {
            setIsJobModalOpen(false);
            setSelectedRecommendedJob(null);
          }}
          job={selectedRecommendedJob}
          activeResume={activeResume}
          onResumeUploaded={(uploaded) => setActiveResume(uploaded)}
          onApplicationSubmitted={(newApp) => {
            setApplications((prev) => [newApp, ...prev.filter((a) => a.jobId !== newApp.jobId)]);
            setActiveTab('applications');
          }}
        />
      )}
    </div>
  );
};
export default CandidateDashboardPage;
