import React, { useEffect, useId, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  ChevronDown,
  Cpu,
  Eye,
  EyeOff,
  FileText,
  FolderGit2,
  Globe,
  Instagram,
  Play,
  Sparkles,
  X,
} from 'lucide-react';
import type { ResourceType } from '../../shared/types';

export const Button: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'sm' | 'md' | 'lg';
  }
> = ({ variant = 'secondary', size = 'md', className = '', type = 'button', ...props }) => {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#0A0B0F] disabled:opacity-50 disabled:pointer-events-none cursor-pointer select-none whitespace-nowrap active:scale-[0.985]';

  const sizes: Record<string, string> = {
    sm: 'h-8.5 px-3 text-xs rounded-lg',
    md: 'h-10 px-4 text-sm rounded-xl',
    lg: 'h-11 px-5 text-sm rounded-xl',
  };

  const variants: Record<string, string> = {
    primary:
      'bg-violet-600 text-white hover:bg-violet-700 active:bg-violet-800 shadow-[0_1px_2px_rgba(109,40,217,0.28),inset_0_1px_0_rgba(255,255,255,0.14)] dark:bg-violet-600 dark:hover:bg-violet-500',
    secondary:
      'bg-white text-neutral-800 border border-neutral-200/90 hover:bg-neutral-50 hover:border-neutral-300 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:bg-[#161923] dark:text-neutral-100 dark:border-[#262B38] dark:hover:bg-[#1C202C] dark:hover:border-[#32384A]',
    ghost:
      'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100/90 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-[#191C26]',
    danger:
      'bg-red-600 text-white hover:bg-red-700 shadow-[0_1px_2px_rgba(220,38,38,0.25)] dark:bg-red-600 dark:hover:bg-red-500',
  };

  return <button type={type} className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...props} />;
};

const FIELD_BASE =
  'w-full text-sm bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-neutral-300 focus:outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/18 dark:bg-[#11131A] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:border-[#252936] dark:hover:border-[#32384A] dark:focus:border-violet-500 dark:focus:ring-violet-500/20 transition-all duration-150';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className = '', ...props }, ref) => (
    <input ref={ref} className={`${FIELD_BASE} h-10 px-3.5 rounded-xl ${className}`} {...props} />
  )
);
Input.displayName = 'Input';

export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
>(({ className = '', disabled, ...props }, ref) => {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        ref={ref}
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        className={`${FIELD_BASE} h-10 pl-3.5 pr-10 rounded-xl ${className}`}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        disabled={disabled}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 dark:text-neutral-500 dark:hover:text-neutral-200 dark:hover:bg-[#1E222E] transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
});
PasswordInput.displayName = 'PasswordInput';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className = '', children, ...props }, ref) => (
    <div className="relative">
      <select
        ref={ref}
        className={`${FIELD_BASE} h-10 pl-3.5 pr-9 rounded-xl appearance-none cursor-pointer ${className}`}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="w-4 h-4 text-neutral-400 dark:text-neutral-500 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
      />
    </div>
  )
);
Select.displayName = 'Select';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className = '', ...props }, ref) => (
  <textarea
    ref={ref}
    className={`${FIELD_BASE} px-3.5 py-2.5 rounded-xl resize-y ${className}`}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const ResourceTypeIcon: React.FC<{ type: ResourceType; className?: string }> = ({
  type,
  className = 'w-4 h-4',
}) => {
  switch (type) {
    case 'ai_tool':
      return <Sparkles className={className} />;
    case 'youtube_video':
      return <Play className={className} />;
    case 'github_repo':
      return <FolderGit2 className={className} />;
    case 'instagram_link':
      return <Instagram className={className} />;
    case 'article':
      return <FileText className={className} />;
    case 'tutorial':
      return <BookOpen className={className} />;
    case 'software':
      return <Cpu className={className} />;
    case 'other':
      return <Bookmark className={className} />;
    default:
      return <Globe className={className} />;
  }
};

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, maxWidth = 'max-w-lg', children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-neutral-950/55 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} max-h-[92dvh] sm:max-h-[88dvh] flex flex-col bg-white dark:bg-[#12141B] border border-neutral-200/90 dark:border-[#242836] rounded-t-2xl sm:rounded-2xl shadow-[0_24px_64px_-12px_rgba(15,23,42,0.28)] dark:shadow-[0_24px_64px_-12px_rgba(0,0,0,0.65)] overflow-hidden`}
      >
        <div className="flex items-start justify-between gap-4 px-5 sm:px-6 py-4 border-b border-neutral-200/80 dark:border-[#222633] shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50 leading-snug break-words">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="h-9 w-9 -mr-1.5 -mt-1 flex items-center justify-center rounded-xl text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-[#1B1F2B] transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 sm:px-6 py-5 pb-safe sm:pb-6">{children}</div>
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
    <div className="fixed bottom-28 md:bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-[60] flex flex-col gap-2 max-w-sm sm:w-full pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`pointer-events-auto flex items-center justify-between gap-3 px-4 py-3 rounded-xl text-xs font-medium shadow-[0_12px_32px_-8px_rgba(15,23,42,0.3)] border ${
            t.tone === 'error'
              ? 'bg-red-950 text-red-50 border-red-800/80'
              : 'bg-neutral-900 text-neutral-50 border-neutral-800 dark:bg-[#1A1E2A] dark:text-neutral-100 dark:border-[#2B3142]'
          }`}
        >
          <span className="leading-snug">{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
            className="h-6 w-6 flex items-center justify-center rounded-md text-neutral-400 hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};

export const BrandMark: React.FC<{ size?: number }> = ({ size = 28 }) => {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="8.5" fill={`url(#${gradId})`} />
      <path
        d="M9.5 10.2C9.5 9.53726 10.0373 9 10.7 9H19.8C20.4627 9 21 9.53726 21 10.2V22.4C21 22.8418 20.4939 23.0928 20.1434 22.8235L15.7929 19.4796C15.4737 19.2342 15.0263 19.2342 14.7071 19.4796L10.3566 22.8235C10.0061 23.0928 9.5 22.8418 9.5 22.4V10.2Z"
        fill="white"
        fillOpacity="0.96"
      />
      <circle cx="22.8" cy="10.2" r="2" fill="#DDD6FE" />
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7C3AED" />
          <stop offset="1" stopColor="#5B21B6" />
        </linearGradient>
      </defs>
    </svg>
  );
};
