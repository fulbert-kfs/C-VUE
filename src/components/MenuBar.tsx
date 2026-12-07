import { useEffect, useRef, useState } from 'react';
import { ChartLine, Copy, DownloadSimple, Folder, LinkSimple, Question, Sun, Moon } from '@phosphor-icons/react';

export type MenuAction =
  | 'new'
  | 'newFile'
  | 'newFolder'
  | 'examples'
  | 'copy'
  | 'share'
  | 'download'
  | 'downloadProject'
  | 'run'
  | 'step'
  | 'stepBack'
  | 'runToCursor'
  | 'checkGcc'
  | 'exercises'
  | 'reset'
  | 'panels'
  | 'explorer'
  | 'visualization'
  | 'theme'
  | 'help';

interface MenuBarProps {
  theme: 'light' | 'dark';
  onAction: (action: MenuAction) => void;
  running: boolean;
  panelsOpen: boolean;
  explorerVisible: boolean;
  visualOpen: boolean;
}

type MenuName = 'Fichier' | 'Exécution' | 'Affichage' | 'Aide';

const MENUS: Record<MenuName, Array<{ label: string; action: MenuAction; icon?: typeof Copy; hint?: string }>> = {
  Fichier: [
    { label: 'Nouveau programme', action: 'new', hint: '⌘N' },
    { label: 'Nouveau fichier', action: 'newFile' },
    { label: 'Nouveau dossier', action: 'newFolder' },
    { label: 'Choisir un exemple', action: 'examples' },
    { label: 'Copier le code', action: 'copy', icon: Copy, hint: '⌘C' },
    { label: 'Copier un lien de partage', action: 'share', icon: LinkSimple },
    { label: 'Télécharger le fichier .c', action: 'download', icon: DownloadSimple },
    { label: 'Télécharger le projet (.zip)', action: 'downloadProject', icon: DownloadSimple },
  ],
  Exécution: [
    { label: 'Exécuter / Pause', action: 'run', hint: '⌘↵' },
    { label: 'Pas suivant', action: 'step', hint: 'F10' },
    { label: 'Pas précédent', action: 'stepBack', hint: 'F9' },
    { label: "Exécuter jusqu'au curseur", action: 'runToCursor' },
    { label: 'Vérifier avec gcc', action: 'checkGcc' },
    { label: 'Réinitialiser', action: 'reset', hint: 'F8' },
  ],
  Affichage: [
    { label: 'Panneaux latéraux', action: 'panels', icon: ChartLine, hint: 'Alt+J' },
    { label: 'Explorateur de fichiers', action: 'explorer', icon: Folder },
    { label: 'Voir la visualisation', action: 'visualization', icon: ChartLine },
    { label: 'Basculer le thème', action: 'theme', icon: Sun },
  ],
  Aide: [
    { label: 'Exercices guidés', action: 'exercises' },
    { label: 'Raccourcis et limites', action: 'help', icon: Question },
  ],
};

export function MenuBar({ theme, onAction, running, panelsOpen, explorerVisible, visualOpen }: MenuBarProps) {
  const [open, setOpen] = useState<MenuName | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Partial<Record<MenuName, HTMLButtonElement | null>>>({});

  const focusItem = (name: MenuName, position: 'first' | 'last') => {
    setOpen(name);
    requestAnimationFrame(() => {
      const menu = document.getElementById(`menu-${name}`);
      const items = menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
      (position === 'first' ? items[0] : items[items.length - 1])?.focus();
    });
  };

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape') {
        setOpen(null);
        return;
      }
      if (event instanceof MouseEvent && !ref.current?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div className="menu-bar" ref={ref}>
      <div className="menu-brand">
        <img className="menu-brand-logo" src={`${import.meta.env.BASE_URL}c-vue-logo.svg`} alt="" aria-hidden="true" />
        C-VUE
      </div>
      <nav className="menu-list" aria-label="Menu principal">
        {(Object.keys(MENUS) as MenuName[]).map((name) => (
          <div className="menu-item" key={name}>
            <button
              type="button"
              className={`menu-trigger ${open === name ? 'is-open' : ''}`}
              aria-expanded={open === name}
              aria-haspopup="menu"
              aria-controls={open === name ? `menu-${name}` : undefined}
              ref={(element) => { triggerRefs.current[name] = element; }}
              onClick={() => setOpen(open === name ? null : name)}
              onMouseEnter={() => open && setOpen(name)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                event.preventDefault();
                focusItem(name, event.key === 'ArrowDown' ? 'first' : 'last');
              }}
            >
              {name}
            </button>
            {open === name ? (
              <div
                className="menu-dropdown"
                id={`menu-${name}`}
                role="menu"
                onKeyDown={(event) => {
                  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
                  const index = items.indexOf(document.activeElement as HTMLElement);
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    const next = event.key === 'ArrowDown'
                      ? items[(index + 1) % items.length]
                      : items[(index - 1 + items.length) % items.length];
                    next?.focus();
                  } else if (event.key === 'Home' || event.key === 'End') {
                    event.preventDefault();
                    (event.key === 'Home' ? items[0] : items[items.length - 1])?.focus();
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    setOpen(null);
                    triggerRefs.current[name]?.focus();
                  } else if (event.key === 'Tab') {
                    setOpen(null);
                  }
                }}
              >
                {MENUS[name].map((item) => {
                  const Icon = item.icon;
                  const label = item.action === 'theme'
                    ? (theme === 'light' ? 'Passer en sombre' : 'Passer en clair')
                    : item.action === 'panels'
                      ? (panelsOpen ? 'Masquer les panneaux' : 'Afficher les panneaux')
                      : item.action === 'explorer'
                        ? (explorerVisible ? 'Masquer l’explorateur' : 'Afficher l’explorateur')
                        : item.action === 'visualization'
                        ? (visualOpen ? 'Masquer la visualisation' : 'Voir la visualisation')
                        : item.label;
                  const ItemIcon = item.action === 'theme' ? (theme === 'light' ? Moon : Sun) : Icon;
                  return (
                    <button
                      type="button"
                      role="menuitem"
                      className="menu-option"
                      key={item.action}
                      onClick={() => {
                        setOpen(null);
                        onAction(item.action);
                      }}
                    >
                      {ItemIcon ? <ItemIcon size={13} weight="bold" aria-hidden="true" /> : <span className="menu-option-dot" aria-hidden="true" />}
                      <span>{label}</span>
                      {item.hint ? <span className="menu-hint">{item.hint}</span> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ))}
      </nav>
      <div className="menu-status" aria-live="polite">
        <span className={`menu-status-light ${running ? 'is-running' : ''}`} aria-hidden="true" />
        {running ? 'EXÉCUTION' : 'ARRÊT'}
      </div>
      <div className="menu-actions">
        <button
          type="button"
          className="menu-view-button menu-theme-button"
          aria-label={theme === 'light' ? 'Passer en sombre' : 'Passer en clair'}
          title={theme === 'light' ? 'Passer en sombre' : 'Passer en clair'}
          onClick={() => onAction('theme')}
        >
          {theme === 'light' ? <Moon size={14} weight="bold" aria-hidden="true" /> : <Sun size={14} weight="bold" aria-hidden="true" />}
          <span className="button-label">{theme === 'light' ? 'Sombre' : 'Clair'}</span>
        </button>
        <button
          type="button"
          className="menu-view-button"
          aria-pressed={visualOpen}
          aria-label={visualOpen ? 'Masquer la visualisation' : 'Voir la visualisation'}
          title={visualOpen ? 'Masquer la visualisation' : 'Voir la visualisation'}
          onClick={() => onAction('visualization')}
        >
          <ChartLine size={14} weight="bold" aria-hidden="true" />
          <span className="button-label">{visualOpen ? 'Masquer' : 'Voir la visualisation'}</span>
        </button>
      </div>
    </div>
  );
}
