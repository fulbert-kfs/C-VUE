import type { ReactNode } from 'react';

interface MacWindowProps {
  title: string;
  children: ReactNode;
  className?: string;
  active?: boolean;
  toolbar?: ReactNode;
  collapsed?: boolean;
  hideCloseButton?: boolean;
  closeLabel?: string;
  onToggleCollapse?: () => void;
}

export function MacWindow({
  title, children, className = '', active = false, toolbar, collapsed = false, hideCloseButton = false, closeLabel, onToggleCollapse,
}: MacWindowProps) {
  return (
    <section className={`mac-window ${active ? 'is-active' : ''} ${collapsed ? 'is-collapsed' : ''} ${className}`}>
      <header className="window-titlebar">
        {hideCloseButton ? <span className="window-box-spacer" aria-hidden="true" /> : (
          <button
            type="button"
            className="window-box window-box-close"
            onClick={onToggleCollapse}
            aria-label={closeLabel ?? `${collapsed ? 'Rouvrir' : 'Réduire'} la fenêtre ${title}`}
            title={closeLabel ?? (collapsed ? 'Rouvrir' : 'Réduire')}
          />
        )}
        <span className="window-title">{title}</span>
        <span className="window-box window-box-zoom" aria-hidden="true" />
      </header>
      {!collapsed && toolbar ? <div className="window-toolbar">{toolbar}</div> : null}
      {!collapsed ? <div className="window-content" tabIndex={0}>{children}</div> : null}
      {!collapsed ? <span className="window-resize" aria-hidden="true" /> : null}
    </section>
  );
}
