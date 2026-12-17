import React, { useEffect, useState } from 'react';
import { ChevronRight, Folder, Pencil, Plus, Trash2, Grid2X2, List, LayoutGrid } from 'lucide-react';
import { api } from '../lib/api';
import type { CategoryDTO } from '../shared/types';
import { Button, Input, Modal, Textarea } from './ui/Primitives';

interface CategoriesViewProps {
  categories: CategoryDTO[];
  onSelectCategory: (categoryId: number) => void;
  onCategoriesChanged: (next: CategoryDTO[]) => void;
  onToast: (message: string, tone?: 'default' | 'error') => void;
}

export const CategoriesView: React.FC<CategoriesViewProps> = ({
  categories,
  onSelectCategory,
  onCategoriesChanged,
  onToast,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CategoryDTO | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  type CategoryViewStyle = 'grid' | 'list' | 'compact';
  const [viewStyle, setViewStyle] = useState<CategoryViewStyle>(() => {
    try {
      const saved = window.localStorage.getItem('folio-category-view-style');
      return saved === 'list' || saved === 'compact' ? saved : 'grid';
    } catch { return 'grid'; }
  });

  useEffect(() => {
    try { window.localStorage.setItem('folio-category-view-style', viewStyle); } catch {}
  }, [viewStyle]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (cat: CategoryDTO) => {
    setEditing(cat);
    setName(cat.name);
    setDescription(cat.description || '');
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Category name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        const updated = await api.updateCategory(editing.id, {
          name: name.trim(),
          description: description.trim(),
        });
        onCategoriesChanged(categories.map((c) => (c.id === updated.id ? updated : c)));
        onToast('Category updated');
      } else {
        const created = await api.createCategory({
          name: name.trim(),
          description: description.trim(),
        });
        onCategoriesChanged([...categories, created]);
        onToast('Category created');
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save category.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (cat: CategoryDTO) => {
    setDeletingId(cat.id);
    try {
      await api.deleteCategory(cat.id);
      onCategoriesChanged(categories.filter((c) => c.id !== cat.id));
      setConfirmDeleteId(null);
      onToast(`Deleted "${cat.name}"`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete category.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
              Categories
            </h1>
            <span className="font-mono text-xs tabular-nums font-medium text-neutral-400 dark:text-neutral-500">
              {categories.length}
            </span>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
            Organize your resources into clear collections. Deleting a category keeps its saved links intact.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
          <div className="inline-flex items-center gap-0.5 p-1 rounded-xl border border-neutral-200/80 dark:border-[#292E3E] bg-neutral-100/80 dark:bg-[#171A24]" role="group" aria-label="Category viewing style">
            <button type="button" onClick={() => setViewStyle('grid')} aria-label="Grid view" aria-pressed={viewStyle === 'grid'} title="Grid view" className={`h-8 w-8 rounded-lg flex items-center justify-center ${viewStyle === 'grid' ? 'bg-white text-violet-700 shadow-sm dark:bg-[#292438] dark:text-violet-300' : 'text-neutral-500'}`}><Grid2X2 className="w-4 h-4" /></button>
            <button type="button" onClick={() => setViewStyle('list')} aria-label="List view" aria-pressed={viewStyle === 'list'} title="List view" className={`h-8 w-8 rounded-lg flex items-center justify-center ${viewStyle === 'list' ? 'bg-white text-violet-700 shadow-sm dark:bg-[#292438] dark:text-violet-300' : 'text-neutral-500'}`}><List className="w-4 h-4" /></button>
            <button type="button" onClick={() => setViewStyle('compact')} aria-label="Compact view" aria-pressed={viewStyle === 'compact'} title="Compact view" className={`h-8 w-8 rounded-lg flex items-center justify-center ${viewStyle === 'compact' ? 'bg-white text-violet-700 shadow-sm dark:bg-[#292438] dark:text-violet-300' : 'text-neutral-500'}`}><LayoutGrid className="w-4 h-4" /></button>
          </div>
          <Button variant="primary" onClick={openCreate} className="flex-1 sm:flex-none"><Plus className="w-4 h-4" /><span>New category</span></Button>
        </div>
      </div>

      {/* Category Grid */}
      {categories.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-300/90 dark:border-[#282D3B] bg-white/80 dark:bg-[#12141B]/80 p-8 sm:p-12 text-center">
          <div className="w-11 h-11 rounded-xl bg-violet-50 dark:bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center mx-auto mb-4">
            <Folder className="w-5 h-5" />
          </div>
          <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            No categories yet
          </p>
          <p className="mt-1.5 text-xs sm:text-sm text-neutral-500 dark:text-neutral-400 max-w-sm mx-auto leading-relaxed">
            Create custom categories to group your AI tools, repos, prompts, and tutorials.
          </p>
          <div className="mt-5">
            <Button variant="primary" onClick={openCreate}>
              <Plus className="w-4 h-4" />
              <span>Create category</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className={viewStyle === "grid" ? "grid grid-cols-1 sm:grid-cols-2 gap-3" : viewStyle === "list" ? "flex flex-col gap-2" : "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2"}>
          {categories.map((cat) => {
            const isConfirming = confirmDeleteId === cat.id;
            return (
              <div
                key={cat.id}
                className={`group flex ${viewStyle === "list" ? "flex-row items-center gap-3 p-3" : "flex-col justify-between"} ${viewStyle === "compact" ? "p-3 min-h-[132px]" : viewStyle === "grid" ? "p-4 sm:p-5" : ""} rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-violet-300/90 hover:shadow-[0_8px_24px_-10px_rgba(109,40,217,0.12)] dark:hover:border-violet-500/35 dark:hover:bg-[#151822] transition-all`}
              >
                <div className={`flex items-start justify-between gap-3 ${viewStyle === "list" ? "flex-1 min-w-0 items-center" : ""}`}>
                  <button
                    type="button"
                    onClick={() => onSelectCategory(cat.id)}
                    className={`flex ${viewStyle === "list" ? "items-center" : "items-start"} gap-3 min-w-0 flex-1 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35 rounded-lg`}
                  >
                    <div className="w-9 h-9 rounded-xl bg-neutral-100/90 text-neutral-500 group-hover:bg-violet-50 group-hover:text-violet-600 dark:bg-[#181C26] dark:text-neutral-400 dark:group-hover:bg-violet-500/15 dark:group-hover:text-violet-300 flex items-center justify-center shrink-0 transition-colors">
                      <Folder className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <div className="text-[14.5px] font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-violet-700 dark:group-hover:text-violet-300 truncate transition-colors">
                        {cat.name}
                      </div>
                      <p className={`text-xs text-neutral-500 dark:text-neutral-400 ${viewStyle === "list" ? "truncate" : "line-clamp-2"} mt-0.5 leading-relaxed ${viewStyle === "list" ? "hidden sm:block" : ""}`}>
                        {cat.description || 'No description added.'}
                      </p>
                    </div>
                  </button>

                  {!isConfirming && (
                    <div className="flex items-center gap-0.5 shrink-0 -mr-1.5 -mt-1">
                      <button
                        type="button"
                        onClick={() => openEdit(cat)}
                        aria-label={`Edit ${cat.name}`}
                        className="h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-neutral-900 hover:bg-neutral-100 dark:hover:text-neutral-100 dark:hover:bg-[#1E2230] transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(cat.id)}
                        aria-label={`Delete ${cat.name}`}
                        className="h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className={`flex items-center justify-between gap-3 ${viewStyle === "list" ? "mt-0 pt-0 border-0 w-auto shrink-0" : "mt-3 pt-3 border-t border-neutral-100 dark:border-[#1E222E]"} ${viewStyle === "compact" ? "mt-2 pt-2" : ""}` }>
                  {isConfirming ? (
                    <div className="w-full flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-red-700 dark:text-red-300">
                        Delete category?
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={deletingId === cat.id}
                          onClick={() => void handleDelete(cat)}
                        >
                          {deletingId === cat.id ? 'Deleting…' : 'Delete'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectCategory(cat.id)}
                      className="w-full min-w-0 flex items-center justify-between gap-3 text-xs text-neutral-500 dark:text-neutral-400 hover:text-violet-600 dark:hover:text-violet-400 transition-colors cursor-pointer"
                    >
                      <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
                        {cat.resourceCount}{' '}
                        {cat.resourceCount === 1 ? 'resource' : 'resources'}
                      </span>
                      <span className="inline-flex items-center gap-0.5 font-medium whitespace-nowrap shrink-0">
                        <span>Open</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Category Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit category' : 'New category'}
        subtitle={
          editing
            ? 'Rename or update the description for this category.'
            : 'Create a collection to organize related resources.'
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label
              htmlFor="category-name-input"
              className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
            >
              Name <span className="text-red-500">*</span>
            </label>
            <Input
              id="category-name-input"
              type="text"
              placeholder="e.g. AI Video Tools"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              autoFocus
              required
            />
          </div>

          <div>
            <label
              htmlFor="category-desc-input"
              className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
            >
              Description <span className="text-neutral-400 font-normal">(optional)</span>
            </label>
            <Textarea
              id="category-desc-input"
              rows={2}
              placeholder="Short note about what belongs here"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={200}
            />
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
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create category'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
