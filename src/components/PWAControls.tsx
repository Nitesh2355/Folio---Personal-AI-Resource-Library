import React, { useState } from 'react';
import { Download, Share, WifiOff } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { Button, Modal } from './ui/Primitives';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void install()}
        className={compact ? 'w-full justify-start' : ''}
      >
        <Download className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
        <span>Install app</span>
      </Button>
    );
  }

  if (isIOS) {
    return (
      <>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setShowIOSGuide(true)}
          className={compact ? 'w-full justify-start' : ''}
        >
          <Download className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
          <span>Install on iOS</span>
        </Button>

        <Modal
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title="Install Folio on iPhone or iPad"
          maxWidth="max-w-sm"
        >
          <div className="space-y-3 text-sm text-neutral-600 dark:text-neutral-300">
            <p className="flex items-start gap-2.5">
              <span className="font-mono text-xs text-neutral-400 mt-0.5">1.</span>
              <span>
                Tap the <Share className="inline w-3.5 h-3.5 mx-0.5 -mt-0.5" /> <strong>Share</strong>{' '}
                button in Safari’s toolbar.
              </span>
            </p>
            <p className="flex items-start gap-2.5">
              <span className="font-mono text-xs text-neutral-400 mt-0.5">2.</span>
              <span>
                Scroll down and choose <strong>Add to Home Screen</strong>.
              </span>
            </p>
            <div className="pt-2">
              <Button variant="primary" className="w-full" onClick={() => setShowIOSGuide(false)}>
                Done
              </Button>
            </div>
          </div>
        </Modal>
      </>
    );
  }

  return null;
};

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-amber-50 text-amber-900 border-b border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-900/60"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>You are offline - showing your previously loaded library. Saving changes will resume when reconnected.</span>
    </div>
  );
};
