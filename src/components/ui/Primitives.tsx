import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Code2,
  Cpu,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Instagram,
  Layers,
  Package,
  X,
  Youtube,
} from 'lucide-react';
import type { ResourceType } from '../../shared/types';

export const BrandMark: React.FC<{ size?: number }> = ({ size = 24 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className="shrink-0"
  >
    <rect width="64" height="64" rx="16" className="fill-[#111318] dark:fill-[#1D2029]" />
    <rect x="14" y="16" width="36" height="8" rx="3" className="fill-violet-500" />
    <rect x="14" y="28" width="28" height="8" rx="3" className="fill-[#F3F4F6]" />
    <rect x="14" y="40" width="20" height="8" rx="3" className="fill-[#9CA3AF]" />
  </svg>
);

export const ResourceTypeIcon: React.FC<{ type: ResourceType; className?: string }> = ({
  type,
  className = 'w-4 h-4',
}) => {
  switch (type) {
    case 'ai_tool':
      return <Cpu className={className} />;
    case 'github_repo':
      return <Code2 className={className} />;
    case 'youtube_video':
      return <Youtube className={className} />;
    case 'instagram_link':
      return <Instagram className={className} />;
    case 'article':
      return <FileText className={className} />;
    case 'tutorial':
      return <BookOpen className={className} />;
    case 'software':
      return <Package className={className} />;
    case 'other':
      return <Layers className={className} />;
    case 'website':
    default:
      return <Globe className={className} />;
  }
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}) => {
  const base =
    'inline-flex items-center justify-center gap-2 font-semibold rounded-xl transition-all duration-200 ease-out whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600/50 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0B0C0F] disabled:opacity-50 disabled:pointer-events-none cursor-pointer active:scale-[.98]';

  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary:
      'bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-[0_5px_14px_rgba(109,40,217,.2)] hover:shadow-[0_7px_20px_rgba(109,40,217,.28)] hover:-translate-y-px active:translate-y-0 dark:from-violet-500 dark:to-indigo-500',
    secondary:
      'bg-white/90 text-neutral-800 border border-neutral-200/80 shadow-sm hover:bg-white hover:border-violet-200 hover:shadow-md dark:bg-[#191c26] dark:text-neutral-200 dark:border-[#2a2e3b] dark:hover:bg-[#202432]',
    ghost:
      'text-neutral-600 hover:text-violet-700 hover:bg-violet-50 dark:text-neutral-400 dark:hover:text-violet-300 dark:hover:bg-violet-500/10',
    danger:
      'bg-gradient-to-br from-red-600 to-rose-600 text-white shadow-sm hover:shadow-md hover:-translate-y-px dark:from-red-500 dark:to-rose-500',
  };

  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'h-8 px-3 text-xs',
    md: 'h-10 px-4 text-sm',
    lg: 'h-11 px-5 text-sm',
  };

  return <button type={type} className={`${base} ${variants[variant]} ${sizes[size]} ${className}`} {...props} />;
};

export const Input: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({
  className = '',
  ...props
}) => (
  <input
    className={`w-full h-10 px-3.5 rounded-lg text-sm bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-200 focus:outline-none focus:border-violet-600 focus:ring-2 focus:ring-violet-600/15 dark:bg-[#12141A] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:border-[#262A35] dark:focus:border-violet-500 dark:focus:ring-violet-500/20 transition-colors ${className}`}
    {...props}
  />
);

export const PasswordInput: React.FC<
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
> = ({ className = '', disabled, ...props }) => {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        className={`w-full h-10 pl-3.5 pr-10 rounded-lg text-sm bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-200 focus:outline-none focus:border-violet-600 focus:ring-2 focus:ring-violet-600/15 dark:bg-[#12141A] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:border-[#262A35] dark:focus:border-violet-500 dark:focus:ring-violet-500/20 transition-colors ${className}`}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        onMouseDown={(e) => e.preventDefault()}
        disabled={disabled}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className="absolute right-1 top-1/2 -translate-y-1/2 h-8 w-8 flex items-center justify-center rounded-md text-neutral-400 hover:text-neutral-700 dark:text-neutral-500 dark:hover:text-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600/50 transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
      >
        {visible ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
      </button>
    </div>
  );
};

export const Textarea: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = ({
  className = '',
  ...props
}) => (
  <textarea
    className={`w-full px-3.5 py-2.5 rounded-lg text-sm bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-200 focus:outline-none focus:border-violet-600 focus:ring-2 focus:ring-violet-600/15 dark:bg-[#12141A] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:border-[#262A35] dark:focus:border-violet-500 dark:focus:ring-violet-500/20 transition-colors resize-y ${className}`}
    {...props}
  />
);

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, maxWidth = 'max-w-xl', children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`w-full ${maxWidth} max-h-[92vh] flex flex-col bg-white dark:bg-[#12141A] border border-neutral-200 dark:border-[#23262F] rounded-t-2xl sm:rounded-xl shadow-xl overflow-hidden`}
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700" />
        </div>

        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-neutral-200/80 dark:border-[#23262F]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-[#1D202A] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
};

export interface ToastItem {
  id: string;
  message: string;
  tone?: 'default' | 'error';
}

export const ToastStack: React.FC<{ toasts: ToastItem[]; onDismiss: (id: string) => void }> = ({
  toasts,
  onDismiss,
}) => {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-24 lg:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] sm:w-auto pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg text-sm shadow-lg border ${
            t.tone === 'error'
              ? 'bg-red-50 text-red-900 border-red-200 dark:bg-red-950/90 dark:text-red-100 dark:border-red-900'
              : 'bg-neutral-900 text-white border-neutral-800 dark:bg-[#1B1E27] dark:text-neutral-100 dark:border-[#2C303D]'
          }`}
        >
          <span className="leading-snug">{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss"
            className="opacity-70 hover:opacity-100 p-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
