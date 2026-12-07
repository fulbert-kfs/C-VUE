import { ArrowBendDownRight, ArrowBendUpLeft, ArrowCounterClockwise, Pause, Play, SkipBack, SkipForward } from '@phosphor-icons/react';

interface ControlsProps {
  index: number;
  total: number;
  playing: boolean;
  speed: number;
  onPlayPause: () => void;
  onStep: () => void;
  onStepBack: () => void;
  onStepInto: () => void;
  onStepOver: () => void;
  onStepOut: () => void;
  onReset: () => void;
  onSeek: (index: number) => void;
  onSpeed: (speed: number) => void;
}

const SPEEDS = [0.5, 1, 2, 4];

export function Controls({
  index, total, playing, speed, onPlayPause, onStep, onStepBack, onStepInto, onStepOver, onStepOut, onReset, onSeek, onSpeed,
}: ControlsProps) {
  const atEnd = index >= total - 1;
  return (
    <div className="controls" role="group" aria-label="Commandes d’exécution">
      <div className="control-buttons">
        <button type="button" className="pixel-button primary" onClick={onPlayPause} aria-label={playing ? 'Mettre en pause' : 'Exécuter'}>
          {playing ? <Pause size={14} weight="fill" aria-hidden="true" /> : <Play size={14} weight="fill" aria-hidden="true" />}
          {playing ? 'Pause' : 'Exécuter'}
        </button>
        <button type="button" className="pixel-button" onClick={onStepBack} disabled={index === 0} title="Pas précédent (F9)">
          <SkipBack size={14} weight="bold" aria-hidden="true" />
          <span className="button-label">Précédent</span>
        </button>
        <button type="button" className="pixel-button" onClick={onStep} disabled={atEnd} title="Pas suivant (F10)">
          <SkipForward size={14} weight="bold" aria-hidden="true" />
          <span className="button-label">Suivant</span>
        </button>
        <button type="button" className="pixel-button" onClick={onStepOver} disabled={atEnd} title="Passer (step over)">
          <span className="button-label">Passer</span>
        </button>
        <button type="button" className="pixel-button" onClick={onStepInto} disabled={atEnd} title="Entrer (step into)">
          <ArrowBendDownRight size={14} weight="bold" aria-hidden="true" />
          <span className="button-label">Entrer</span>
        </button>
        <button type="button" className="pixel-button" onClick={onStepOut} disabled={atEnd} title="Sortir (step out)">
          <ArrowBendUpLeft size={14} weight="bold" aria-hidden="true" />
          <span className="button-label">Sortir</span>
        </button>
        <button type="button" className="pixel-button" onClick={onReset} disabled={index === 0} title="Réinitialiser (F8)">
          <ArrowCounterClockwise size={14} weight="bold" aria-hidden="true" />
          <span className="button-label">Réinitialiser</span>
        </button>
      </div>

      <div className="timeline">
        <label htmlFor="timeline-range">Étape</label>
        <input
          id="timeline-range"
          type="range"
          min={0}
          max={Math.max(total - 1, 0)}
          value={index}
          onChange={(event) => onSeek(Number(event.target.value))}
          aria-valuetext={`Étape ${index} sur ${total - 1}`}
        />
        <output htmlFor="timeline-range">{index} / {total - 1}</output>
      </div>

      <div className="speed-control">
        <label htmlFor="speed-select">Vitesse</label>
        <select
          id="speed-select"
          value={speed}
          onChange={(event) => onSpeed(Number(event.target.value))}
        >
          {SPEEDS.map((value) => <option key={value} value={value}>{value}×</option>)}
        </select>
      </div>
    </div>
  );
}
