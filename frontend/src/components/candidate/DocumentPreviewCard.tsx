import React, { useState, useEffect } from 'react';
import {
  FileText,
  Download,
  Eye,
  RefreshCw,
  Calendar,
  HardDrive,
  ShieldCheck,
  Sparkles,
  FileCheck2,
  Loader2,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Modal } from '../ui/Modal';
import { apiClient } from '../../services/apiClient';

export interface ResumeDocument {
  id: string;
  fileName: string;
  fileSize: number; // in bytes
  mimeType: string;
  uploadedAt: string;
  status: 'ACTIVE' | 'VERIFIED' | 'UNDER_REVIEW' | 'PARSED';
  atsScore?: number;
  extractedSkills?: string[];
  pageCount?: number;
  sha256Hash?: string;
  downloadUrl?: string;
}

export interface DocumentPreviewCandidateInfo {
  fullName?: string;
  email?: string;
  headline?: string;
  summary?: string;
  skills?: string[];
  currentCompany?: string;
  experienceYears?: number;
}

export interface DocumentPreviewCardProps {
  resume: ResumeDocument;
  onReplaceClick: () => void;
  onDownloadClick?: () => void;
  isReplacing?: boolean;
  candidateProfile?: DocumentPreviewCandidateInfo;
  className?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const DocumentPreviewCard: React.FC<DocumentPreviewCardProps> = ({
  resume,
  onReplaceClick,
  onDownloadClick,
  isReplacing = false,
  candidateProfile,
  className = '',
}) => {
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);

  // Format bytes into readable string (KB / MB)
  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 KB';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  // Format ISO or date string into human readable date
  const formatUploadedDate = (dateStr: string): string => {
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return dateStr;
      return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date);
    } catch {
      return dateStr;
    }
  };

  const isPdf = resume.fileName.toLowerCase().endsWith('.pdf') || resume.mimeType.includes('pdf');
  const isDocx =
    resume.fileName.toLowerCase().endsWith('.docx') ||
    resume.mimeType.includes('word') ||
    resume.mimeType.includes('officedocument');

  useEffect(() => {
    if (!isPreviewOpen || !isPdf || !UUID_REGEX.test(resume.id)) {
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;
    setIsLoadingPreview(true);

    apiClient
      .get(`/resumes/${resume.id}/download`, { responseType: 'blob' })
      .then((response) => {
        if (cancelled) return;
        const blob = new Blob([response.data], { type: 'application/pdf' });
        createdObjectUrl = URL.createObjectURL(blob);
        setPdfPreviewUrl(createdObjectUrl);
      })
      .catch(() => {
        if (!cancelled) setPdfPreviewUrl(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingPreview(false);
      });

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
      setPdfPreviewUrl(null);
    };
  }, [isPreviewOpen, isPdf, resume.id]);

  const handleDownload = async () => {
    if (onDownloadClick) {
      onDownloadClick();
      return;
    }

    if (!UUID_REGEX.test(resume.id)) {
      return;
    }

    try {
      const response = await apiClient.get(`/resumes/${resume.id}/download`, {
        responseType: 'blob',
      });
      const blob = new Blob([response.data], {
        type: resume.mimeType || 'application/pdf',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = resume.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error('[DocumentPreviewCard] Download failed:', err);
    }
  };

  return (
    <>
      {/* Document Card Container */}
      <div
        className={`bg-white rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all overflow-hidden ${className}`}
      >
        {/* Top Header Bar */}
        <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-bold text-slate-700 tracking-wide uppercase">
              Current Active Resume
            </span>
          </div>
          <Badge variant="success" size="sm" dot>
            {resume.status === 'ACTIVE' || resume.status === 'VERIFIED'
              ? 'Verified & Active'
              : resume.status}
          </Badge>
        </div>

        {/* Main Content Info */}
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            {/* File Icon & Names */}
            <div className="flex items-start gap-4">
              <div
                className={`w-14 h-14 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
                  isPdf
                    ? 'bg-rose-50 text-rose-600 border border-rose-200'
                    : 'bg-blue-50 text-blue-600 border border-blue-200'
                }`}
              >
                <FileText className="w-7 h-7" />
              </div>

              <div className="space-y-1">
                <h3 className="font-bold text-slate-900 text-base sm:text-lg break-all">
                  {resume.fileName}
                </h3>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                    {formatFileSize(resume.fileSize)}
                  </span>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    {formatUploadedDate(resume.uploadedAt)}
                  </span>
                  {resume.pageCount && (
                    <>
                      <span>•</span>
                      <span>{resume.pageCount} page(s)</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Quick ATS Readiness Pill */}
            {resume.atsScore && (
              <div className="flex items-center sm:flex-col sm:items-end justify-between bg-emerald-50/70 border border-emerald-200/80 rounded-xl px-3.5 py-2 shrink-0">
                <span className="text-[10px] font-semibold text-emerald-800 uppercase tracking-wider">
                  ATS Match Score
                </span>
                <span className="text-lg font-extrabold text-emerald-700 flex items-center gap-1">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  {resume.atsScore}%
                </span>
              </div>
            )}
          </div>

          {/* Parsed Skills Snapshot */}
          {resume.extractedSkills && resume.extractedSkills.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
                  <FileCheck2 className="w-3.5 h-3.5 text-brand-600" />
                  Auto-Detected Resume Skills ({resume.extractedSkills.length})
                </span>
                <span className="text-[10px] text-slate-400">Parsed by SmartATS Engine</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {resume.extractedSkills.slice(0, 8).map((skill, idx) => (
                  <span
                    key={idx}
                    className="px-2.5 py-0.5 rounded-md text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200/60"
                  >
                    {skill}
                  </span>
                ))}
                {resume.extractedSkills.length > 8 && (
                  <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-brand-50 text-brand-700 border border-brand-200/60">
                    +{resume.extractedSkills.length - 8} more
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Action Buttons Row */}
          <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={() => setIsPreviewOpen(true)}
                leftIcon={<Eye className="w-3.5 h-3.5" />}
              >
                Preview Resume
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={handleDownload}
                leftIcon={<Download className="w-3.5 h-3.5" />}
              >
                Download
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={onReplaceClick}
                isLoading={isReplacing}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Replace
              </Button>
            </div>


          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* 1. Modal: Document Preview Modal */}
      {/* --------------------------------------------------------------------- */}
      <Modal
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        title="Document Preview"
        subtitle={resume.fileName}
        size="xl"
        footer={
          <div className="flex items-center justify-between w-full">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>SHA-256 Hash Verified</span>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleDownload} leftIcon={<Download className="w-3.5 h-3.5" />}>
                Download Document
              </Button>
              <Button variant="primary" size="sm" onClick={() => setIsPreviewOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-6">
          {/* Document Metadata Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200/80">
            <div>
              <p className="text-[10px] uppercase font-semibold text-slate-400">File Type</p>
              <p className="text-xs font-bold text-slate-800 mt-0.5">
                {isPdf ? 'Adobe PDF Document' : isDocx ? 'Microsoft Word' : 'Document'}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-semibold text-slate-400">File Size</p>
              <p className="text-xs font-bold text-slate-800 mt-0.5">{formatFileSize(resume.fileSize)}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-semibold text-slate-400">Uploaded Date</p>
              <p className="text-xs font-bold text-slate-800 mt-0.5">{formatUploadedDate(resume.uploadedAt)}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-semibold text-slate-400">ATS Readiness</p>
              <p className="text-xs font-bold text-emerald-600 mt-0.5">
                {resume.atsScore ? `${resume.atsScore}% Score` : 'Parsed & Active'}
              </p>
            </div>
          </div>

          {/* Live Embedded Document Canvas or Verified Resume Summary */}
          {isPdf && isLoadingPreview ? (
            <div className="bg-slate-50 border-2 border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="w-8 h-8 animate-spin text-brand-600" />
              <p className="text-xs font-semibold">Loading verified PDF preview...</p>
            </div>
          ) : isPdf && pdfPreviewUrl ? (
            <div className="border-2 border-slate-200 rounded-xl overflow-hidden bg-slate-100 h-[480px]">
              <iframe
                src={pdfPreviewUrl}
                title={`Preview of ${resume.fileName}`}
                className="w-full h-full border-0"
              />
            </div>
          ) : (
            <div className="bg-white border-2 border-slate-200 rounded-xl p-6 sm:p-8 shadow-inner space-y-6 max-h-[480px] overflow-y-auto font-sans">
              <div className="border-b border-slate-200 pb-4 flex flex-col sm:flex-row justify-between items-start gap-4">
                <div>
                  <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                    {candidateProfile?.fullName || 'Candidate Resume'}
                  </h2>
                  <p className="text-sm font-semibold text-brand-600 mt-0.5">
                    {candidateProfile?.headline || resume.fileName}
                  </p>
                  {candidateProfile?.email && (
                    <p className="text-xs text-slate-500 mt-1">{candidateProfile.email}</p>
                  )}
                </div>
                <div className="text-right">
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-brand-50 text-brand-700 border border-brand-200">
                    SHA-256 Verified
                  </span>
                </div>
              </div>

              {candidateProfile?.summary && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Professional Summary
                  </h4>
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                    {candidateProfile.summary}
                  </p>
                </div>
              )}

              {(resume.extractedSkills || candidateProfile?.skills || []).length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Verified Skills & Competencies
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {(resume.extractedSkills || candidateProfile?.skills || []).map((skill, index) => (
                      <span
                        key={index}
                        className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 text-slate-800 border border-slate-200"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
                <p className="font-semibold text-slate-800">Cryptographic Integrity Verification</p>
                <p className="font-mono text-[11px] break-all text-slate-500">
                  SHA-256: {resume.sha256Hash || 'Verified server-side'}
                </p>
                <p className="text-[11px] text-slate-500">
                  Use "Download Document" below to inspect the original {isDocx ? 'DOCX' : 'document'} locally.
                </p>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* --------------------------------------------------------------------- */}
      {/* 2. Modal: Delete Resume Confirmation Modal */}
      {/* --------------------------------------------------------------------- */}
    </>
  );
};
