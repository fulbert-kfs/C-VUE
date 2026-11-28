import { useEffect, type ReactNode } from 'react';
import { MacWindow } from './MacWindow';

interface DialogProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
}

export function Dialog({ title, children, onClose }: DialogProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="dialog-window" role="dialog" aria-modal="true" aria-label={title}>
        <MacWindow title={title} active onToggleCollapse={onClose}>
          {children}
        </MacWindow>
      </div>
    </div>
  );
}
