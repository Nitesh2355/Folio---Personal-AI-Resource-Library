import React, { useState } from 'react';
import { ChevronRight, Folder, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import type { CategoryDTO, ResourceDTO } from '../shared/types';
import { Button, Input, Modal, Textarea } from './ui/Primitives';
import { ResourceListView } from './ResourceListView';

interface CategoriesViewProps {
  categories: CategoryDTO[];
  resources: ResourceDTO[];
  loading: boolean;
  activeCategoryId: number | null;
  onSelectCategory: (categoryId: number | null) => void;
  onCategoriesChanged: () => Promise<void>;
  onAddResource: (presetCategoryId?: number | null) => void;
  onSelectResource: (resource: ResourceDTO) => void;
  onToggleFavourite: (resource: ResourceDTO) => void;
  onToast: (message: string, tone?: 'default' | 'error') => void;
}

export const CategoriesView: React.FC<CategoriesViewProps> = ({
  categories,
  resources,
  loading,
  activeCategoryId,
  onSelectCategory,
  onCategoriesChanged,
  onAddResource,
  onSelectResource,
  onToggleFavourite,
  onToast,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<CategoryDTO | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const openCreate = () => {
    setEditingCat(null);
    setName('');
    setDescription('');
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (cat: CategoryDTO) => {
    setEditingCat(cat);
    setName(cat.name);
    setDescription(cat.description || '');
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Category name is required.');
      return;
    }
    setSaving(true);
    try {
      if (editingCat) {
        await api.updateCategory(editingCat.id, {
          name: name.trim(),
          description: description.trim() || null,
        });
        onToast('Category updated');
      } else {
        await api.createCategory({
          name: name.trim(),
          description: description.trim() || null,
        });
        onToast('Category created');
      }
      await onCategoriesChanged();
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save category.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (cat: CategoryDTO) => {
    try {
      await api.deleteCategory(cat.id);
      setDeletingId(null);
      await onCategoriesChanged();
      onToast(`Removed category “${cat.name}”`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete category.', 'error');
    }
  };

  // Drill-down view into a single category
  if (activeCategoryId !== null) {
    const activeCat = categories.find((c) => c.id === activeCategoryId);
    if (activeCat) {
      return (
        <ResourceListView
          title={activeCat.name}
          subtitle={activeCat.description || undefined}
          resources={resources}
          categories={categories}
          loading={loading}
          lockedCategoryId={activeCat.id}
          onBack={() => onSelectCategory(null)}
          onAddResource={onAddResource}
          onSelectResource={onSelectResource}
          onToggleFavourite={onToggleFavourite}
        />
      );
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.035em] text-neutral-950 dark:text-white">
            Categories
          </h1>
          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            Organize your library into custom collections. Resources can belong to multiple categories.
          </p>
        </div>

        <Button variant="primary" size="sm" onClick={openCreate}>
          <Plus className="w-4 h-4" />
          <span>New category</span>
        </Button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-24 rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] animate-pulse"
            />
          ))}
        </div>
      ) : categories.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] px-6 py-12 text-center">
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            No categories yet
          </p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Create categories to keep your saved links structured.
          </p>
          <div className="mt-4">
            <Button variant="primary" size="sm" onClick={openCreate}>
              <Plus className="w-4 h-4" />
              <span>Create category</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-neutral-200/80 dark:border-[#292d3a] bg-white/90 dark:bg-[#12151d] divide-y divide-neutral-100 dark:divide-[#242837] overflow-hidden shadow-[0_8px_28px_rgba(15,23,42,.035)]">
          {categories.map((cat) => (
            <div
              key={cat.id}
              className="group flex items-center justify-between gap-4 px-4 py-4 hover:bg-violet-50/55 dark:hover:bg-violet-500/[0.045] transition-all"
            >
              <button
                type="button"
                onClick={() => onSelectCategory(cat.id)}
                className="flex items-start gap-3 min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="mt-0.5 w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-gradient-to-br from-violet-100 to-indigo-50 text-violet-700 ring-1 ring-violet-200/70 dark:from-violet-500/15 dark:to-indigo-500/10 dark:text-violet-300 dark:ring-violet-400/15">
                  <Folder className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate group-hover:text-violet-700 dark:group-hover:text-violet-300 transition-colors">
                      {cat.name}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-neutral-400 dark:text-neutral-500">
                      {cat.resourceCount}
                    </span>
                  </div>
                  {cat.description && (
                    <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400 line-clamp-1">
                      {cat.description}
                    </p>
                  )}
                </div>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                {deletingId === cat.id ? (
                  <div className="flex items-center gap-1.5">
                    <Button variant="danger" size="sm" onClick={() => void handleDelete(cat)}>
                      Delete
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDeletingId(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => openEdit(cat)}
                      aria-label={`Rename ${cat.name}`}
                      className="h-8 w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-neutral-900 hover:bg-neutral-100 dark:hover:text-neutral-100 dark:hover:bg-[#1F2330] transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingId(cat.id)}
                      aria-label={`Delete ${cat.name}`}
                      className="h-8 w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectCategory(cat.id)}
                      aria-label={`Open ${cat.name}`}
                      className="h-8 w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCat ? 'Edit category' : 'New category'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
              Name <span className="text-red-500">*</span>
            </label>
            <Input
              type="text"
              placeholder="e.g. Prompt Engineering"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              autoFocus
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
              Description <span className="text-neutral-400 font-normal">(optional)</span>
            </label>
            <Textarea
              rows={2}
              placeholder="What types of resources belong here?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={240}
            />
          </div>

          {error && (
            <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editingCat ? 'Save changes' : 'Create category'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
