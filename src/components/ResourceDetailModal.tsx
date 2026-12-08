import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Pencil,
  Star,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AttachmentDTO, ResourceDTO } from '../shared/types';
import { Button, Modal, ResourceTypeIcon } from './ui/Primitives';
import { formatShortDate, getResourceTypeLabel, getSafeExternalHref } from './ResourceCard';
import {
  AttachmentPreviewModal,
  formatFileSize,
  getAttachmentTypeLabel,
  isPdfAttachment,
  triggerAttachmentDownload,
} from './AttachmentPreviewModal';

interface ResourceDetailModalProps {
  resource: ResourceDTO | null;
  onClose: () => void;
  onEdit: (resource: ResourceDTO) => void;
  onDelete: (resourceId: number) => Promise<void>;
  onToggleFavourite: (resource: ResourceDTO) => Promise<void>;
  onAttachmentsChanged?: (resourceId: number, attachments: AttachmentDTO[]) => void;
  onToast?: (message: string, tone?: 'default' | 'error') => void;
}

export const ResourceDetailModal: React.FC<ResourceDetailModalProps> = ({
  resource,
  onClose,
  onEdit,
  onDelete,
  onToggleFavourite,
  onAttachmentsChanged,
  onToast,
}) => {
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [attachments, setAttachments] = useState<AttachmentDTO[]>([]);
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentDTO | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [confirmDeleteAttId, setConfirmDeleteAttId] = useState<number | null>(null);
  const [deletingAttId, setDeletingAttId] = useState<number | null>(null);

  useEffect(() => {
    if (!resource) {
      setAttachments([]);
      setPreviewAttachment(null);
      setConfirmDelete(false);
      setConfirmDeleteAttId(null);
      return;
    }

    setAttachments(resource.attachments ?? []);
    setConfirmDeleteAttId(null);

    let cancelled = false;
    void api
      .listAttachments(resource.id)
      .then((res) => {
        if (!cancelled) {
          setAttachments(res.attachments);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [resource]);

  if (!resource) return null;

  const safeHref = getSafeExternalHref(resource.url);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(resource.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(resource.id);
      setConfirmDelete(false);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const handleDownloadAttachment = async (att: AttachmentDTO) => {
    setDownloadingId(att.id);
    try {
      await triggerAttachmentDownload(att);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Could not download attachment.', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeleteAttachment = async (att: AttachmentDTO) => {
    setDeletingAttId(att.id);
    try {
      await api.deleteAttachment(att.id);
      const next = attachments.filter((a) => a.id !== att.id);
      setAttachments(next);
      setConfirmDeleteAttId(null);
      if (previewAttachment?.id === att.id) {
        setPreviewAttachment(null);
      }
      onAttachmentsChanged?.(resource.id, next);
      onToast?.('Attachment deleted');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Could not delete attachment.', 'error');
    } finally {
      setDeletingAttId(null);
    }
  };

  return (
    <>
      <Modal
        open={Boolean(resource)}
        onClose={() => {
          if (previewAttachment) return;
          setConfirmDelete(false);
          setConfirmDeleteAttId(null);
          onClose();
        }}
        title={resource.title}
        subtitle={`${resource.domain} · ${getResourceTypeLabel(resource.resourceType)} · Saved ${formatShortDate(resource.createdAt)}`}
        maxWidth="max-w-xl"
      >
        <div className="space-y-5">
          {/* Primary Actions Strip */}
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium bg-violet-600 text-white hover:bg-violet-700 transition-colors"
            >
              <span>Open link</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>

            <Button variant="secondary" size="sm" onClick={() => void handleCopy()}>
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy URL'}</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => void onToggleFavourite(resource)}
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  resource.isFavourite ? 'fill-amber-400 text-amber-500' : ''
                }`}
              />
              <span>{resource.isFavourite ? 'Favourited' : 'Favourite'}</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onClose();
                onEdit({ ...resource, attachments, attachmentCount: attachments.length });
              }}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit</span>
            </Button>
          </div>

          {/* Original URL */}
          <div>
            <h3 className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mb-1">URL</h3>
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="block font-mono text-xs text-violet-700 dark:text-violet-400 hover:underline break-all"
            >
              {resource.url}
            </a>
          </div>

          {/* Description */}
          <div>
            <h3 className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mb-1">
              Description
            </h3>
            <p className="text-sm text-neutral-800 dark:text-neutral-200 leading-relaxed whitespace-pre-wrap">
              {resource.description || 'No description saved yet.'}
            </p>
          </div>

          {/* Metadata Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-neutral-200/70 dark:border-[#23262F]">
            <div>
              <h3 className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mb-1">
                Type
              </h3>
              <div className="flex items-center gap-2 text-sm text-neutral-800 dark:text-neutral-200">
                <ResourceTypeIcon type={resource.resourceType} className="w-4 h-4 text-neutral-500" />
                <span>{getResourceTypeLabel(resource.resourceType)}</span>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mb-1">
                Categories
              </h3>
              <p className="text-sm text-neutral-800 dark:text-neutral-200">
                {resource.categories.length > 0
                  ? resource.categories.map((c) => c.name).join(' · ')
                  : 'Uncategorized'}
              </p>
            </div>

            <div className="sm:col-span-2">
              <h3 className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mb-1">
                Tags
              </h3>
              <p className="text-sm text-neutral-700 dark:text-neutral-300">
                {resource.tags.length > 0
                  ? resource.tags.map((t) => `#${t.name}`).join('  ')
                  : 'No tags'}
              </p>
            </div>
          </div>

          {/* Attachments */}
          <div className="pt-3 border-t border-neutral-200/70 dark:border-[#23262F]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                <Paperclip className="w-3.5 h-3.5" />
                <span>Attachments</span>
                {attachments.length > 0 && (
                  <span className="font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
                    ({attachments.length})
                  </span>
                )}
              </h3>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit({ ...resource, attachments, attachmentCount: attachments.length });
                }}
                className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
              >
                {attachments.length > 0 ? 'Add files' : 'Attach files'}
              </button>
            </div>

            {attachments.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                No PDFs or images attached to this resource.
              </p>
            ) : (
              <div className="rounded-lg border border-neutral-200 dark:border-[#23262F] divide-y divide-neutral-200/70 dark:divide-[#23262F] bg-neutral-50/50 dark:bg-[#151821] overflow-hidden">
                {attachments.map((att) => {
                  const isPdf = isPdfAttachment(att.fileType);
                  const isDownloading = downloadingId === att.id;
                  const isConfirming = confirmDeleteAttId === att.id;
                  const isDeleting = deletingAttId === att.id;

                  return (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-2.5 px-3 py-2.5 hover:bg-white dark:hover:bg-[#191D28] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewAttachment(att)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <div className="w-8 h-8 rounded-md flex items-center justify-center shrink-0 bg-white dark:bg-[#1E2230] border border-neutral-200/80 dark:border-[#292E3E] text-neutral-500 dark:text-neutral-400 group-hover:text-violet-600 dark:group-hover:text-violet-400 transition-colors">
                          {isPdf ? (
                            <FileText className="w-4 h-4" />
                          ) : (
                            <ImageIcon className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100 truncate group-hover:text-violet-700 dark:group-hover:text-violet-300 transition-colors">
                            {att.fileName}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-neutral-400 dark:text-neutral-500 truncate">
                            {getAttachmentTypeLabel(att.fileType)} · {formatFileSize(att.fileSize)} ·{' '}
                            {formatShortDate(att.createdAt)}
                          </p>
                        </div>
                      </button>

                      {isConfirming ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={isDeleting}
                            onClick={() => void handleDeleteAttachment(att)}
                          >
                            {isDeleting ? 'Removing…' : 'Delete'}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteAttId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPreviewAttachment(att)}
                            aria-label={`Preview ${att.fileName}`}
                            title="Preview"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-[#222634] transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isDownloading}
                            onClick={() => void handleDownloadAttachment(att)}
                            aria-label={`Download ${att.fileName}`}
                            title="Download"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-[#222634] transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isDownloading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAttId(att.id)}
                            aria-label={`Delete ${att.fileName}`}
                            title="Delete"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-neutral-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Personal Notes */}
          {resource.personalNotes && (
            <div className="pt-3 border-t border-neutral-200/70 dark:border-[#23262F]">
              <h3 className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mb-1.5">
                Personal notes
              </h3>
              <div className="text-sm text-neutral-800 dark:text-neutral-200 bg-neutral-50 dark:bg-[#171921] border border-neutral-200/70 dark:border-[#23262F] rounded-lg p-3.5 whitespace-pre-wrap leading-relaxed">
                {resource.personalNotes}
              </div>
            </div>
          )}

          {/* Delete Confirmation Footer */}
          <div className="pt-4 border-t border-neutral-200/80 dark:border-[#23262F] flex items-center justify-between gap-3">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete resource</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-xs text-red-700 dark:text-red-300">
                  {attachments.length > 0
                    ? 'Delete resource & files?'
                    : 'Delete permanently?'}
                </span>
                <Button variant="danger" size="sm" onClick={() => void handleDelete()} disabled={deleting}>
                  {deleting ? 'Deleting…' : 'Confirm'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Cancel
                </Button>
              </div>
            )}

            <span className="font-mono text-[11px] tabular-nums text-neutral-400 dark:text-neutral-500">
              Updated {formatShortDate(resource.updatedAt)}
            </span>
          </div>
        </div>
      </Modal>

      <AttachmentPreviewModal
        attachment={previewAttachment}
        onClose={() => setPreviewAttachment(null)}
      />
    </>
  );
};
