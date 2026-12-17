import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Plus,
  RotateCw,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  ALLOWED_ATTACHMENT_ACCEPT,
  ALLOWED_ATTACHMENT_MIME_TYPES,
  RESOURCE_TYPES,
  type AttachmentDTO,
  type CategoryDTO,
  type ExtractedMetadataDTO,
  type ResourceDTO,
  type ResourceType,
  type StorageConfigDTO,
} from '../shared/types';
import { Button, Input, Modal, Select, Textarea } from './ui/Primitives';
import { formatShortDate } from './ResourceCard';
import { formatFileSize, isPdfAttachment } from './AttachmentPreviewModal';

interface PendingUploadItem {
  localId: string;
  file: File;
  status: 'queued' | 'uploading' | 'error';
  progress: number;
  error?: string;
}


async function compressImageFile(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) throw new Error('Only images can be compressed.');
  const bitmap = await createImageBitmap(file);
  try {
    const maxDimension = 2400;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image compression is not supported in this browser.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const outputType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Could not compress this image.')), outputType, outputType === 'image/png' ? undefined : 0.82);
    });
    if (blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, '') + (outputType === 'image/png' ? '.png' : '.jpg');
    return new File([blob], name, { type: outputType, lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
}

const ALLOWED_EXTENSIONS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp']);

function validateClientFile(file: File, maxBytes: number, maxMb: number): string | null {
  if (file.size === 0) {
    return 'File is empty.';
  }
  if (file.size > maxBytes) {
    return `Exceeds the ${maxMb} MB limit (${formatFileSize(file.size)}).`;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mimeAllowed = (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.type);
  const extAllowed = ALLOWED_EXTENSIONS.has(ext);
  if (!mimeAllowed && !extAllowed) {
    return 'Unsupported format. Use PDF, JPG, PNG, or WEBP.';
  }
  return null;
}

interface ResourceFormModalProps {
  open: boolean;
  onClose: () => void;
  categories: CategoryDTO[];
  aiConfigured: boolean;
  editingResource?: ResourceDTO | null;
  initialCategoryId?: number | null;
  onSaved: (resource: ResourceDTO, isNew: boolean) => void;
  onAttachmentsChanged?: (resourceId: number, attachments: AttachmentDTO[]) => void;
  onCategoryCreated: (category: CategoryDTO) => void;
  onOpenExisting?: (resourceId: number) => void;
  onOpenAISettings?: () => void;
}

export const ResourceFormModal: React.FC<ResourceFormModalProps> = ({
  open,
  onClose,
  categories,
  aiConfigured,
  editingResource,
  initialCategoryId,
  onSaved,
  onAttachmentsChanged,
  onCategoryCreated,
  onOpenExisting,
  onOpenAISettings,
}) => {
  const [url, setUrl] = useState('');
  const [relatedUrl, setRelatedUrl] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [resourceType, setResourceType] = useState<ResourceType>('website');
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<number[]>([]);
  const isPromptCategorySelected = selectedCategoryIds.some((id) =>
    categories.some((category) => category.id === id && category.name.trim().toLowerCase() === 'prompts')
  );
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [personalNotes, setPersonalNotes] = useState('');
  const [isFavourite, setIsFavourite] = useState(false);

  // Track which fields the user manually edited so AI never overwrites them without permission
  const dirtyRef = useRef<Set<string>>(new Set());

  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [extractResult, setExtractResult] = useState<ExtractedMetadataDTO | null>(null);
  const [duplicate, setDuplicate] = useState<{ id: number; title: string; createdAt: string } | null>(null);
  const [pendingAiSuggestion, setPendingAiSuggestion] = useState<ExtractedMetadataDTO['aiSuggested'] | null>(null);

  const [creatingCatName, setCreatingCatName] = useState('');
  const [showNewCatInput, setShowNewCatInput] = useState(false);
  const [creatingCat, setCreatingCat] = useState(false);

  // Attachments state
  const [activeResourceId, setActiveResourceId] = useState<number | null>(null);
  const [savedAttachments, setSavedAttachments] = useState<AttachmentDTO[]>([]);
  const [uploadQueue, setUploadQueue] = useState<PendingUploadItem[]>([]);
  const [deletingAttId, setDeletingAttId] = useState<number | null>(null);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [storageConfig, setStorageConfig] = useState<StorageConfigDTO>({
    provider: 'supabase',
    bucketName: 'resource-attachments',
    maxFileSizeBytes: 20 * 1024 * 1024,
    maxFileSizeMb: 20,
    allowedMimeTypes: [...ALLOWED_ATTACHMENT_MIME_TYPES],
    supabaseConfigured: true,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const savedAttachmentsRef = useRef<AttachmentDTO[]>([]);
  savedAttachmentsRef.current = savedAttachments;

  useEffect(() => {
    if (!open) return;
    dirtyRef.current = new Set();
    setError(null);
    setExtractResult(null);
    setDuplicate(null);
    setPendingAiSuggestion(null);
    setTagInput('');
    setShowNewCatInput(false);
    setCreatingCatName('');
    setUploadQueue([]);
    setAttachmentNotice(null);
    setDeletingAttId(null);
    setIsDraggingFiles(false);

    void api
      .getStorageConfig()
      .then((cfg) => setStorageConfig(cfg))
      .catch(() => {});

    if (editingResource) {
      setActiveResourceId(editingResource.id);
      setSavedAttachments(editingResource.attachments ?? []);
      setUrl(editingResource.url);
      setRelatedUrl(editingResource.relatedUrl ?? '');
      setTitle(editingResource.title);
      setDescription(editingResource.description);
      setResourceType(editingResource.resourceType);
      setSelectedCategoryIds(editingResource.categories.map((c) => c.id));
      setTags(editingResource.tags.map((t) => t.name));
      setPersonalNotes(editingResource.personalNotes);
      setIsFavourite(editingResource.isFavourite);
      dirtyRef.current = new Set(['title', 'description', 'resourceType', 'categories', 'tags']);

      // Refresh attachment list in case it changed elsewhere
      void api
        .listAttachments(editingResource.id)
        .then((res) => setSavedAttachments(res.attachments))
        .catch(() => {});
    } else {
      setActiveResourceId(null);
      setSavedAttachments([]);
      setUrl('');
      setRelatedUrl('');
      setTitle('');
      setDescription('');
      setResourceType('website');
      setSelectedCategoryIds(initialCategoryId ? [initialCategoryId] : []);
      setTags([]);
      setPersonalNotes('');
      setIsFavourite(false);
    }
  }, [open, editingResource, initialCategoryId]);

  // Debounced duplicate URL check
  useEffect(() => {
    if (!open || url.trim().length < 6) {
      setDuplicate(null);
      return;
    }
    const timer = setTimeout(() => {
      void api
        .checkDuplicateUrl(url.trim(), activeResourceId ?? editingResource?.id)
        .then((res) => setDuplicate(res.duplicate))
        .catch(() => {});
    }, 450);
    return () => clearTimeout(timer);
  }, [url, open, activeResourceId, editingResource?.id]);

  const uploadSingleItem = async (resourceId: number, item: PendingUploadItem): Promise<boolean> => {
    setUploadQueue((prev) =>
      prev.map((q) =>
        q.localId === item.localId ? { ...q, status: 'uploading', progress: 5, error: undefined } : q
      )
    );

    try {
      const uploaded = await api.uploadAttachment(resourceId, item.file, (pct) => {
        setUploadQueue((prev) =>
          prev.map((q) => (q.localId === item.localId ? { ...q, progress: pct } : q))
        );
      });

      const nextSaved = [...savedAttachmentsRef.current, uploaded];
      savedAttachmentsRef.current = nextSaved;
      setSavedAttachments(nextSaved);
      onAttachmentsChanged?.(resourceId, nextSaved);

      setUploadQueue((prev) => prev.filter((q) => q.localId !== item.localId));
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upload failed. Please retry.';
      setUploadQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId ? { ...q, status: 'error', progress: 0, error: message } : q
        )
      );
      return false;
    }
  };


  const handleCompressQueuedImage = async (item: PendingUploadItem) => {
    if (!item.file.type.startsWith('image/') || item.status === 'uploading') return;
    setUploadQueue((prev) => prev.map((q) => q.localId === item.localId ? { ...q, status: 'uploading', error: undefined } : q));
    try {
      const compressed = await compressImageFile(item.file);
      setUploadQueue((prev) => prev.map((q) => q.localId === item.localId ? {
        ...q, file: compressed, status: 'queued', progress: 0,
        error: compressed === item.file ? 'Already optimized — compression would not reduce this image.' : undefined,
      } : q));
    } catch (err) {
      setUploadQueue((prev) => prev.map((q) => q.localId === item.localId ? {
        ...q, status: 'error', error: err instanceof Error ? err.message : 'Image compression failed.',
      } : q));
    }
  };

  const handleFilesSelected = (fileList: FileList | File[]) => {
    setAttachmentNotice(null);
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const newItems: PendingUploadItem[] = files.map((file) => {
      const validationErr = validateClientFile(
        file,
        storageConfig.maxFileSizeBytes,
        storageConfig.maxFileSizeMb
      );
      return {
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        status: validationErr ? 'error' : 'queued',
        progress: 0,
        error: validationErr ?? undefined,
      };
    });

    setUploadQueue((prev) => [...prev, ...newItems]);

    // If we already have a resource ID (editing mode or post-save retry mode), upload valid files immediately
    if (activeResourceId) {
      const validItems = newItems.filter((item) => item.status === 'queued');
      void (async () => {
        for (const item of validItems) {
          await uploadSingleItem(activeResourceId, item);
        }
      })();
    }
  };

  const handleRetryUpload = (item: PendingUploadItem) => {
    const validationErr = validateClientFile(
      item.file,
      storageConfig.maxFileSizeBytes,
      storageConfig.maxFileSizeMb
    );
    if (validationErr) {
      setUploadQueue((prev) =>
        prev.map((q) => (q.localId === item.localId ? { ...q, status: 'error', error: validationErr } : q))
      );
      return;
    }

    if (activeResourceId) {
      void uploadSingleItem(activeResourceId, item);
    } else {
      setUploadQueue((prev) =>
        prev.map((q) => (q.localId === item.localId ? { ...q, status: 'queued', error: undefined } : q))
      );
    }
  };

  const handleDeleteSavedAttachment = async (attachment: AttachmentDTO) => {
    setDeletingAttId(attachment.id);
    setAttachmentNotice(null);
    try {
      await api.deleteAttachment(attachment.id);
      const nextSaved = savedAttachmentsRef.current.filter((a) => a.id !== attachment.id);
      savedAttachmentsRef.current = nextSaved;
      setSavedAttachments(nextSaved);
      if (activeResourceId) {
        onAttachmentsChanged?.(activeResourceId, nextSaved);
      }
    } catch (err) {
      setAttachmentNotice(err instanceof Error ? err.message : 'Failed to remove attachment.');
    } finally {
      setDeletingAttId(null);
    }
  };

  const handleExtract = async (targetUrl?: string, useAI = aiConfigured) => {
    const candidate = (targetUrl ?? url).trim();
    if (!candidate) {
      setError('Paste a URL first to extract its details.');
      return;
    }
    setError(null);
    setExtracting(true);
    setPendingAiSuggestion(null);

    try {
      const result = await api.extractMetadata(candidate, useAI);
      setExtractResult(result);
      if (result.duplicateResource && result.duplicateResource.id !== (activeResourceId ?? editingResource?.id)) {
        setDuplicate(result.duplicateResource);
      }

      const ai = result.aiSuggested;
      const suggestedTitle = ai?.title || result.title;
      const suggestedDesc = ai?.description || result.description;
      const suggestedType = ai?.resourceType || result.resourceType;

      let hadConflictWithManualEdit = false;

      if (!dirtyRef.current.has('title') && suggestedTitle) {
        setTitle(suggestedTitle);
      } else if (ai?.title && ai.title !== title) {
        hadConflictWithManualEdit = true;
      }

      if (!dirtyRef.current.has('description') && suggestedDesc) {
        setDescription(suggestedDesc);
      } else if (ai?.description && ai.description !== description) {
        hadConflictWithManualEdit = true;
      }

      if (!dirtyRef.current.has('resourceType')) {
        setResourceType(suggestedType);
      }

      if (ai) {
        if (!dirtyRef.current.has('categories') && ai.categoryIds.length > 0) {
          setSelectedCategoryIds(ai.categoryIds);
        }
        if (!dirtyRef.current.has('tags') && ai.tags.length > 0) {
          setTags(ai.tags);
        }
        if (hadConflictWithManualEdit) {
          setPendingAiSuggestion(ai);
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not extract metadata. You can enter the details manually below.'
      );
    } finally {
      setExtracting(false);
    }
  };

  const applyPendingSuggestion = () => {
    if (!pendingAiSuggestion) return;
    if (pendingAiSuggestion.title) setTitle(pendingAiSuggestion.title);
    if (pendingAiSuggestion.description) setDescription(pendingAiSuggestion.description);
    if (pendingAiSuggestion.resourceType) setResourceType(pendingAiSuggestion.resourceType);
    if (pendingAiSuggestion.categoryIds.length > 0) setSelectedCategoryIds(pendingAiSuggestion.categoryIds);
    if (pendingAiSuggestion.tags.length > 0) setTags(pendingAiSuggestion.tags);
    setPendingAiSuggestion(null);
  };

  const handleToggleCategory = (catId: number) => {
    dirtyRef.current.add('categories');
    setSelectedCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  const handleAddTag = (raw: string) => {
    const pieces = raw
      .split(',')
      .map((t) => t.trim().toLowerCase().replace(/^#/, ''))
      .filter((t) => t.length > 0);
    if (pieces.length === 0) return;
    dirtyRef.current.add('tags');
    setTags((prev) => Array.from(new Set([...prev, ...pieces])).slice(0, 15));
    setTagInput('');
  };

  const handleQuickCreateCategory = async (nameToCreate?: string) => {
    const name = (nameToCreate ?? creatingCatName).trim();
    if (!name) return;
    setCreatingCat(true);
    try {
      const created = await api.createCategory({ name });
      onCategoryCreated(created);
      setSelectedCategoryIds((prev) => Array.from(new Set([...prev, created.id])));
      dirtyRef.current.add('categories');
      setCreatingCatName('');
      setShowNewCatInput(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create category.');
    } finally {
      setCreatingCat(false);
    }
  };

  const isUploadingAny = uploadQueue.some((item) => item.status === 'uploading');
  const queuedCount = uploadQueue.filter((item) => item.status === 'queued').length;
  const failedCount = uploadQueue.filter((item) => item.status === 'error').length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || saving) return;
    setError(null);
    setAttachmentNotice(null);

    const trimmedUrl = url.trim();
    if (!trimmedUrl && !isPromptCategorySelected) {
      setError('URL is required for this category.');
      return;
    }
    const trimmedRelatedUrl = relatedUrl.trim();
    if (trimmedRelatedUrl.length > 2048) {
      setError('Related link is too long (maximum 2,048 characters).');
      return;
    }
    if (trimmedRelatedUrl) {
      try { new URL(trimmedRelatedUrl); } catch { setError('Enter a valid related link, including https://.'); return; }
      if (!/^https?:$/.test(new URL(trimmedRelatedUrl).protocol)) { setError('Related link must use http:// or https://.'); return; }
    }
    if (trimmedUrl.length > 2048) {
      setError('URL is too long (maximum 2,048 characters).');
      return;
    }

    // Flush any uncommitted tag text
    let finalTags = [...tags];
    if (tagInput.trim()) {
      const extra = tagInput
        .split(',')
        .map((t) => t.trim().toLowerCase().replace(/^#/, '').slice(0, 40))
        .filter(Boolean);
      finalTags = Array.from(new Set([...finalTags, ...extra])).slice(0, 15);
    }

    const fallbackHost = trimmedUrl ? (trimmedUrl.replace(/^https?:\/\//i, '').split('/')[0] || 'Saved Resource') : 'Prompt';
    const finalTitle = (title.trim() || fallbackHost).slice(0, 200);
    const finalDescription = description.trim().slice(0, 2000);
    const finalNotes = personalNotes.trim().slice(0, 10000);

    submittingRef.current = true;
    setSaving(true);
    try {
      const payload = {
        url: trimmedUrl,
        relatedUrl: trimmedRelatedUrl,
        title: finalTitle,
        description: finalDescription,
        resourceType,
        personalNotes: finalNotes,
        isFavourite,
        categoryIds: selectedCategoryIds,
        tags: finalTags,
        metadata: extractResult
          ? {
              siteName: extractResult.siteName,
              author: extractResult.author,
              limitedMetadata: extractResult.limitedMetadata,
            }
          : editingResource?.metadata ?? {},
      };

      const targetId = activeResourceId ?? editingResource?.id ?? null;
      const isNew = targetId === null;

      const saved = targetId
        ? await api.updateResource(targetId, payload)
        : await api.createResource(payload);

      setActiveResourceId(saved.id);
      const initialSavedAtts = saved.attachments ?? savedAttachmentsRef.current;
      savedAttachmentsRef.current = initialSavedAtts;
      setSavedAttachments(initialSavedAtts);
      onSaved(saved, isNew);

      // Upload any queued files sequentially now that the resource exists
      const toUpload = uploadQueue.filter((q) => q.status === 'queued');
      let anyFailed = uploadQueue.some((q) => q.status === 'error');

      for (const item of toUpload) {
        const ok = await uploadSingleItem(saved.id, item);
        if (!ok) anyFailed = true;
      }

      if (anyFailed) {
        setAttachmentNotice(
          'Your resource was saved, but one or more files failed to upload. You can retry them below or close.'
        );
        return;
      }

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save resource.');
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  const isEditing = Boolean(editingResource || activeResourceId);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (saving || isUploadingAny) return;
        onClose();
      }}
      title={isEditing ? 'Edit resource' : 'Save resource'}
      subtitle={
        isEditing
          ? 'Update details, categories, tags, notes, or attached files.'
          : 'Paste a URL to fetch details automatically, or enter manually.'
      }
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* URL + Extract */}
        <div>
          <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
            URL {isPromptCategorySelected ? <span className="text-neutral-400 font-normal">(optional for Prompts)</span> : <span className="text-red-500">*</span>}
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              type="text"
              placeholder={isPromptCategorySelected ? 'Optional — add a reference link if available' : 'https://github.com/...'}
              value={url}
              maxLength={2048}
              onChange={(e) => setUrl(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text').trim();
                if (!isEditing && /^https?:\/\//i.test(pasted) && !dirtyRef.current.has('title')) {
                  setTimeout(() => void handleExtract(pasted, aiConfigured), 60);
                }
              }}
              required={!isPromptCategorySelected}
              autoFocus={!isEditing}
            />
            <Button
              variant="secondary"
              onClick={() => void handleExtract(url, aiConfigured)}
              disabled={extracting || !url.trim()}
              title={aiConfigured ? 'Fetch metadata and automatically organize title, type, category and tags with AI' : 'Fetch basic page metadata; connect an AI key for automatic categorization'}
              className="shrink-0"
            >
              {aiConfigured ? (
                <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              <span>{extracting ? 'Analyzing…' : aiConfigured ? 'Auto-organize' : 'Fetch'}</span>
            </Button>
          </div>

          {duplicate && (
            <div className="mt-2.5 flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-xl text-xs bg-amber-50 text-amber-900 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-900/60">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0">
                  <p className="font-medium">Already saved in your library</p>
                  <p className="mt-0.5 text-amber-800/80 dark:text-amber-300/80 truncate">
                    “{duplicate.title}” · saved {formatShortDate(duplicate.createdAt)}
                  </p>
                </div>
              </div>
              {onOpenExisting && (
                <button
                  type="button"
                  onClick={() => onOpenExisting(duplicate.id)}
                  className="shrink-0 font-semibold underline cursor-pointer"
                >
                  View
                </button>
              )}
            </div>
          )}

          {aiConfigured && !extracting && !extractResult && !isEditing && (
            <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">AI will suggest a clean title, short description, resource type, best-fit categories and searchable tags. Review everything before saving.</p>
          )}

          {extractResult?.limitedMetadata && extractResult.limitedReason && (
            <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400 bg-neutral-100/80 dark:bg-[#161923] px-3.5 py-2.5 rounded-xl leading-relaxed">
              {extractResult.limitedReason}
            </p>
          )}

          {extractResult?.aiNotice && (
            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-400 bg-neutral-100/80 dark:bg-[#161923] px-3.5 py-2.5 rounded-xl">
              <span>{extractResult.aiNotice}</span>
              {!aiConfigured && onOpenAISettings && (
                <button
                  type="button"
                  onClick={() => onOpenAISettings()}
                  className="shrink-0 font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                >
                  Configure AI
                </button>
              )}
            </div>
          )}

          {pendingAiSuggestion && (
            <div className="mt-2 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-xs bg-violet-50 text-violet-900 border border-violet-200 dark:bg-violet-950/40 dark:text-violet-200 dark:border-violet-900/60">
              <span>AI generated alternative title/description suggestions. Your manual edits were preserved.</span>
              <button
                type="button"
                onClick={applyPendingSuggestion}
                className="shrink-0 font-semibold underline cursor-pointer"
              >
                Apply suggestions
              </button>
            </div>
          )}
        </div>

        {/* Title & Resource Type */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
              Title <span className="text-red-500">*</span>
            </label>
            <Input
              type="text"
              placeholder="Resource title"
              value={title}
              maxLength={200}
              onChange={(e) => {
                dirtyRef.current.add('title');
                setTitle(e.target.value);
              }}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
              Type
            </label>
            <Select
              aria-label="Resource type"
              value={resourceType}
              onChange={(e) => {
                dirtyRef.current.add('resourceType');
                setResourceType(e.target.value as ResourceType);
              }}
            >
              {RESOURCE_TYPES.map((rt) => (
                <option key={rt.value} value={rt.value}>
                  {rt.label}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Optional related link */}
        <div>
          <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
            Related link <span className="text-neutral-400 font-normal">(optional)</span>
          </label>
          <Input
            type="url"
            placeholder="https://youtube.com/... or https://instagram.com/..."
            value={relatedUrl}
            maxLength={2048}
            onChange={(e) => setRelatedUrl(e.target.value)}
          />
          <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">Add a tutorial video, Instagram reel, or any second reference link.</p>
        </div>

        {/* Description */}
        <div>
          <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
            Description
          </label>
          <Textarea
            rows={2}
            placeholder="What does this resource do or why is it useful?"
            value={description}
            maxLength={2000}
            onChange={(e) => {
              dirtyRef.current.add('description');
              setDescription(e.target.value);
            }}
          />
        </div>

        {/* Categories (multi-select) */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Categories
            </label>
            <button
              type="button"
              onClick={() => setShowNewCatInput((v) => !v)}
              className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>New category</span>
            </button>
          </div>

          {extractResult?.aiSuggested?.suggestedNewCategory && (
            <div className="mb-2 flex items-center justify-between gap-2 text-xs bg-neutral-100/90 dark:bg-[#161923] px-3.5 py-2 rounded-xl text-neutral-700 dark:text-neutral-300">
              <span>
                Suggested new category: <strong>{extractResult.aiSuggested.suggestedNewCategory}</strong>
              </span>
              <button
                type="button"
                disabled={creatingCat}
                onClick={() =>
                  void handleQuickCreateCategory(extractResult.aiSuggested?.suggestedNewCategory || '')
                }
                className="font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
              >
                Create &amp; select
              </button>
            </div>
          )}

          {showNewCatInput && (
            <div className="mb-2 flex gap-2">
              <Input
                type="text"
                placeholder="New category name"
                value={creatingCatName}
                onChange={(e) => setCreatingCatName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickCreateCategory();
                  }
                }}
              />
              <Button
                variant="secondary"
                disabled={creatingCat || !creatingCatName.trim()}
                onClick={() => void handleQuickCreateCategory()}
              >
                Add
              </Button>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => {
              const selected = selectedCategoryIds.includes(cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleToggleCategory(cat.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-violet-600 text-white border-violet-600 shadow-2xs dark:bg-violet-600 dark:border-violet-500'
                      : 'bg-white text-neutral-700 border-neutral-200/90 hover:border-neutral-300 hover:bg-neutral-50 dark:bg-[#161923] dark:text-neutral-300 dark:border-[#262B38] dark:hover:bg-[#1C202C]'
                  }`}
                >
                  {selected && <Check className="w-3 h-3" />}
                  <span>{cat.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tags */}
        <div>
          <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
            Tags
          </label>
          <div className="flex gap-2">
            <Input
              type="text"
              placeholder="Add tags separated by comma or Enter (e.g. video, free, agents)"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  handleAddTag(tagInput);
                }
              }}
            />
            <Button
              variant="secondary"
              onClick={() => handleAddTag(tagInput)}
              disabled={!tagInput.trim()}
              className="shrink-0"
            >
              Add
            </Button>
          </div>
          {tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => {
                    dirtyRef.current.add('tags');
                    setTags((prev) => prev.filter((t) => t !== tag));
                  }}
                  title="Remove tag"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-[#191D28] dark:text-neutral-300 dark:hover:bg-[#232838] transition-colors cursor-pointer"
                >
                  <span>#{tag}</span>
                  <X className="w-3 h-3 text-neutral-400" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Compact Attachments Section */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
              <Paperclip className="w-3.5 h-3.5 text-neutral-400" />
              <span>Attachments</span>
              <span className="text-neutral-400 font-normal">(optional)</span>
            </label>
            <span className="text-[11px] font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
              PDF, JPG, PNG, WEBP · max {storageConfig.maxFileSizeMb} MB
            </span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ALLOWED_ATTACHMENT_ACCEPT}
            onChange={(e) => {
              if (e.target.files) {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }
            }}
            className="sr-only"
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFiles(true);
            }}
            onDragLeave={() => setIsDraggingFiles(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
              if (e.dataTransfer.files?.length) {
                handleFilesSelected(e.dataTransfer.files);
              }
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`min-h-[48px] px-4 py-3 rounded-xl border border-dashed transition-colors flex items-center justify-between gap-3 cursor-pointer ${
              isDraggingFiles
                ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-500/12'
                : 'border-neutral-300 dark:border-[#2B3040] bg-neutral-50/70 dark:bg-[#141721] hover:border-violet-400/80 dark:hover:border-violet-500/40'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Upload className="w-4 h-4 shrink-0 text-neutral-500 dark:text-neutral-400" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-neutral-800 dark:text-neutral-200 truncate">
                  Drop files here or tap to browse
                </p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                  {activeResourceId
                    ? 'Files upload immediately to private cloud storage'
                    : 'Multiple PDFs and images supported'}
                </p>
              </div>
            </div>
            <span className="shrink-0 text-xs font-semibold text-violet-600 dark:text-violet-400">
              Choose files
            </span>
          </div>

          {attachmentNotice && (
            <div className="mt-2 flex items-start gap-2 px-3.5 py-2.5 rounded-xl text-xs bg-amber-50 text-amber-900 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-900/60">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>{attachmentNotice}</span>
            </div>
          )}

          {/* Saved & Pending Attachments List */}
          {(savedAttachments.length > 0 || uploadQueue.length > 0) && (
            <div className="mt-2 rounded-xl border border-neutral-200/85 dark:border-[#222633] divide-y divide-neutral-200/70 dark:divide-[#1F2330] bg-white dark:bg-[#141720] overflow-hidden">
              {savedAttachments.map((att) => {
                const isPdf = isPdfAttachment(att.fileType);
                const isDeleting = deletingAttId === att.id;
                return (
                  <div key={att.id} className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isPdf ? (
                        <FileText className="w-4 h-4 shrink-0 text-neutral-500 dark:text-neutral-400" />
                      ) : (
                        <ImageIcon className="w-4 h-4 shrink-0 text-neutral-500 dark:text-neutral-400" />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-neutral-800 dark:text-neutral-200 truncate">
                          {att.fileName}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
                          {formatFileSize(att.fileSize)} · Uploaded
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => void handleDeleteSavedAttachment(att)}
                      aria-label={`Remove ${att.fileName}`}
                      className="h-8 w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/40 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isDeleting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                );
              })}

              {uploadQueue.map((item) => {
                const isPdf =
                  item.file.type === 'application/pdf' || item.file.name.toLowerCase().endsWith('.pdf');
                return (
                  <div key={item.localId} className="px-3.5 py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isPdf ? (
                          <FileText className="w-4 h-4 shrink-0 text-neutral-500 dark:text-neutral-400" />
                        ) : (
                          <ImageIcon className="w-4 h-4 shrink-0 text-neutral-500 dark:text-neutral-400" />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-neutral-800 dark:text-neutral-200 truncate">
                            {item.file.name}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
                            {formatFileSize(item.file.size)} ·{' '}
                            {item.status === 'uploading'
                              ? `Uploading ${item.progress}%`
                              : item.status === 'error'
                                ? 'Failed'
                                : 'Ready on save'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {item.status === 'uploading' && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600 dark:text-violet-400 mr-1" />
                        )}
                        {item.status === 'error' && (
                          <button
                            type="button"
                            onClick={() => handleRetryUpload(item)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/40 cursor-pointer"
                          >
                            <RotateCw className="w-3 h-3" />
                            <span>Retry</span>
                          </button>
                        )}
                        {item.status !== 'uploading' && (
                          <button
                            type="button"
                            onClick={() =>
                              setUploadQueue((prev) => prev.filter((q) => q.localId !== item.localId))
                            }
                            aria-label={`Remove ${item.file.name}`}
                            className="h-8 w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 dark:hover:text-neutral-200 dark:hover:bg-[#1E212C] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {item.file.type.startsWith('image/') && item.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => void handleCompressQueuedImage(item)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-violet-600 hover:bg-violet-50 dark:text-violet-400 dark:hover:bg-violet-950/30"
                      >
                        <Wand2 className="w-3 h-3" /> Compress
                      </button>
                    )}

                    {item.status === 'uploading' && (
                      <progress
                        value={Math.max(item.progress, 6)}
                        max={100}
                        aria-label={`Uploading ${item.file.name}`}
                        className="block w-full h-1.5 rounded-full overflow-hidden appearance-none [&::-webkit-progress-bar]:bg-neutral-200 dark:[&::-webkit-progress-bar]:bg-[#23262F] [&::-webkit-progress-value]:bg-violet-600 dark:[&::-webkit-progress-value]:bg-violet-500 [&::-moz-progress-bar]:bg-violet-600"
                      />
                    )}

                    {item.status === 'error' && item.error && (
                      <p className="text-[11px] text-red-600 dark:text-red-400 leading-snug">
                        {item.error}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Personal Notes */}
        <div>
          <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
            Personal notes <span className="text-neutral-400 font-normal">(optional)</span>
          </label>
          <Textarea
            rows={2}
            placeholder="Context, who recommended this, or how you plan to use it…"
            value={personalNotes}
            maxLength={10000}
            onChange={(e) => setPersonalNotes(e.target.value)}
          />
        </div>

        {/* Favourite toggle */}
        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => setIsFavourite((v) => !v)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
              isFavourite
                ? 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-900/60'
                : 'bg-white text-neutral-600 border-neutral-200/90 hover:bg-neutral-50 dark:bg-[#161923] dark:text-neutral-300 dark:border-[#262B38]'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${isFavourite ? 'fill-amber-400 text-amber-500' : ''}`} />
            <span>{isFavourite ? 'Marked as favourite' : 'Mark as favourite'}</span>
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-xl px-3.5 py-2.5"
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-200/80 dark:border-[#222633]">
          <Button variant="ghost" onClick={onClose} disabled={saving || isUploadingAny}>
            {activeResourceId && !editingResource && failedCount > 0 ? 'Done' : 'Cancel'}
          </Button>
          <Button type="submit" variant="primary" disabled={saving || isUploadingAny}>
            {saving || isUploadingAny
              ? isUploadingAny
                ? 'Uploading files…'
                : 'Saving…'
              : isEditing
                ? 'Save changes'
                : queuedCount > 0
                  ? `Save & upload (${queuedCount})`
                  : 'Save resource'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
