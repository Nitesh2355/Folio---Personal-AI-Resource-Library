import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  RotateCw,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AttachmentDTO } from '../shared/types';
import { Button } from './ui/Primitives';
import { formatShortDate } from './ResourceCard';

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
}

export function isImageAttachment(fileType: string): boolean {
  return fileType.startsWith('image/');
}

export function isPdfAttachment(fileType: string): boolean {
  return fileType === 'application/pdf';
}

export function getAttachmentTypeLabel(fileType: string): string {
  if (fileType === 'application/pdf') return 'PDF';
  if (fileType === 'image/jpeg') return 'JPG';
  if (fileType === 'image/png') return 'PNG';
  if (fileType === 'image/webp') return 'WEBP';
  return 'FILE';
}

export async function triggerAttachmentDownload(attachment: AttachmentDTO): Promise<void> {
  const { url } = await api.getAttachmentSignedUrl(attachment.id, true);
  const link = document.createElement('a');
  link.href = url;
  link.download = attachment.fileName;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

interface AttachmentPreviewModalProps {
  attachment: AttachmentDTO | null;
  onClose: () => void;
}

export const AttachmentPreviewModal: React.FC<AttachmentPreviewModalProps> = ({
  attachment,
  onClose,
}) => {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSignedUrl = useCallback(async (att: AttachmentDTO) => {
    setLoading(true);
    setError(null);
    setSignedUrl(null);
    try {
      const res = await api.getAttachmentSignedUrl(att.id, false);
      setSignedUrl(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load attachment preview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!attachment) {
      setSignedUrl(null);
      setError(null);
      return;
    }
    void loadSignedUrl(attachment);
  }, [attachment, loadSignedUrl]);

  useEffect(() => {
    if (!attachment) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [attachment, onClose]);

  if (!attachment) return null;

  const isImg = isImageAttachment(attachment.fileType);
  const isPdf = isPdfAttachment(attachment.fileType);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await triggerAttachmentDownload(attachment);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start download.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[55] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-neutral-950/65 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${attachment.fileName}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl h-[100dvh] sm:h-auto sm:max-h-[97dvh] flex flex-col bg-white dark:bg-[#12141B] border border-neutral-200/90 dark:border-[#242836] rounded-none sm:rounded-2xl shadow-[0_24px_64px_-12px_rgba(15,23,42,0.35)] overflow-hidden">
        {/* Minimal top bar: keep the image as the focus. */}
        <div className="flex items-center justify-end px-3 sm:px-4 py-2 border-b border-neutral-200/80 dark:border-[#222633] shrink-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="h-9 w-9 flex items-center justify-center rounded-xl text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-[#1B1F2B] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto p-2 sm:p-4 bg-neutral-50/80 dark:bg-[#0A0B0F] flex flex-col items-center justify-center">
          {loading && (
            <div className="flex flex-col items-center gap-2.5 py-16 text-neutral-500 dark:text-neutral-400">
              <Loader2 className="w-5 h-5 animate-spin text-violet-600 dark:text-violet-400" />
              <p className="text-xs">Generating secure access link…</p>
            </div>
          )}

          {!loading && error && (
            <div className="max-w-sm text-center py-12 space-y-3">
              <AlertCircle className="w-6 h-6 text-red-500 mx-auto" />
              <p className="text-xs text-red-700 dark:text-red-300 leading-relaxed">{error}</p>
              <Button variant="secondary" size="sm" onClick={() => void loadSignedUrl(attachment)}>
                <RotateCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </Button>
            </div>
          )}

          {!loading && !error && signedUrl && isImg && (
            <img
              src={signedUrl}
              alt={attachment.fileName}
              className="w-full h-full max-h-[calc(100dvh-150px)] sm:max-h-[calc(97dvh-150px)] object-contain rounded-lg bg-white dark:bg-[#12141A]"
            />
          )}

          {!loading && !error && signedUrl && isPdf && (
            <div className="w-full space-y-3">
              <iframe
                src={signedUrl}
                title={attachment.fileName}
                className="w-full h-[calc(100dvh-170px)] sm:h-[calc(97dvh-170px)] rounded-lg border border-neutral-200 dark:border-[#23262F] bg-white"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                <span>Inline PDF viewer powered by a temporary private link.</span>
                <a
                  href={signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-violet-600 dark:text-violet-400 hover:underline"
                >
                  <span>Open in new tab</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          )}
        </div>

        {/* File details and actions stay below the preview. */}
        <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-3 border-t border-neutral-200/80 dark:border-[#222633] bg-white dark:bg-[#12141B]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-neutral-100 text-neutral-600 dark:bg-[#191D28] dark:text-neutral-300">
              {isPdf ? <FileText className="w-4 h-4" /> : <ImageIcon className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate" title={attachment.fileName}>
                {attachment.fileName}
              </h3>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                {getAttachmentTypeLabel(attachment.fileType)} · {formatFileSize(attachment.fileSize)} · {formatShortDate(attachment.createdAt)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {signedUrl && (
              <a
                href={signedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium bg-white text-neutral-700 border border-neutral-200/90 hover:bg-neutral-50 dark:bg-[#161923] dark:text-neutral-200 dark:border-[#262B38] dark:hover:bg-[#1C202C] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open</span>
              </a>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleDownload()}
              disabled={downloading}
            >
              {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Download</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
