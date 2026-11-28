import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  GRID_ORIGIN,
  GRID_STEP,
  resolveNodePosition,
  type Point,
} from '../engine/layoutGrid';
import { targetAnchor, slotAnchor, type VisualNode, type VisualScene } from '../engine/visual';

interface StructureViewProps {
  scene: VisualScene;
  canvas: { width: number; height: number };
  zoom: number;
  onNodeMove: (nodeId: string, position: Point) => void;
  onResetLayout: () => void;
}

interface DragState {
  id: string;
  pointerId: number;
  offsetX: number;
  offsetY: number;
}

function edgePath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const bend = Math.max(28, Math.min(90, (to.x - from.x) / 2));
  return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
}

function nodeLabel(node: VisualNode): string {
  if (node.kind === 'root') return `Accès ${node.title}, ${node.subtitle}`;
  if (node.kind === 'null') return 'Marqueur NULL';
  return `Case ${node.title}, ${node.subtitle}`;
}

export function StructureView({ scene, canvas, zoom, onNodeMove, onResetLayout }: StructureViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [preview, setPreview] = useState<{ id: string; position: Point } | null>(null);

  const displayScene = preview
    ? {
        ...scene,
        nodes: scene.nodes.map((node) =>
          node.id === preview.id ? { ...node, ...preview.position } : node),
      }
    : scene;

  const svgPoint = (event: PointerEvent<SVGGElement>): Point | null => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  };

  const onPointerDown = (event: PointerEvent<SVGGElement>, node: VisualNode) => {
    if (event.button !== 0) return;
    const point = svgPoint(event);
    if (!point) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({
      id: node.id,
      pointerId: event.pointerId,
      offsetX: point.x - node.x,
      offsetY: point.y - node.y,
    });
    setPreview({ id: node.id, position: { x: node.x, y: node.y } });
  };

  const onPointerMove = (event: PointerEvent<SVGGElement>, node: VisualNode) => {
    if (!drag || drag.id !== node.id || drag.pointerId !== event.pointerId) return;
    const point = svgPoint(event);
    if (!point) return;
    const position = resolveNodePosition(
      scene.nodes,
      node.id,
      { x: point.x - drag.offsetX, y: point.y - drag.offsetY },
      canvas,
    );
    setPreview({ id: node.id, position });
  };

  const onPointerEnd = (event: PointerEvent<SVGGElement>, node: VisualNode) => {
    if (!drag || drag.id !== node.id || drag.pointerId !== event.pointerId) return;
    const position = preview?.id === node.id ? preview.position : { x: node.x, y: node.y };
    onNodeMove(node.id, position);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDrag(null);
    setPreview(null);
  };

  const onKeyDown = (event: KeyboardEvent<SVGGElement>, node: VisualNode) => {
    const step = event.shiftKey ? GRID_STEP * 4 : GRID_STEP;
    const deltas: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const position = resolveNodePosition(
      scene.nodes,
      node.id,
      { x: node.x + delta.x, y: node.y + delta.y },
      canvas,
    );
    onNodeMove(node.id, position);
  };

  const draggableProps = (node: VisualNode) => ({
    tabIndex: 0,
    role: 'button' as const,
    'aria-label': `${nodeLabel(node)}. Déplaçable avec les flèches.`,
    className: `svg-node ${drag?.id === node.id ? 'is-dragging' : ''}`,
    onPointerDown: (event: PointerEvent<SVGGElement>) => onPointerDown(event, node),
    onPointerMove: (event: PointerEvent<SVGGElement>) => onPointerMove(event, node),
    onPointerUp: (event: PointerEvent<SVGGElement>) => onPointerEnd(event, node),
    onPointerCancel: (event: PointerEvent<SVGGElement>) => onPointerEnd(event, node),
    onKeyDown: (event: KeyboardEvent<SVGGElement>) => onKeyDown(event, node),
  });

  return (
    <div className="structure-view">
      <div
        className="structure-canvas"
        role={zoom > 1 ? 'region' : undefined}
        tabIndex={zoom > 1 ? 0 : undefined}
        aria-label={zoom > 1 ? 'Zone de schéma défilante' : undefined}
      >
      <svg
        ref={svgRef}
        className={`structure-svg ${drag ? 'is-dragging' : ''}`}
        viewBox={`0 0 ${displayScene.width} ${displayScene.height}`}
        role="group"
        aria-labelledby="structure-title structure-desc"
      >
        <title id="structure-title">Visualisation de la mémoire</title>
        <desc id="structure-desc">
          {scene.summary}.{scene.chain ? ` Chaîne : ${scene.chain}.` : ''} Les flèches représentent les pointeurs et les cases affichent les valeurs.
          Les nœuds peuvent être déplacés sur la grille sans se superposer.
        </desc>
        <defs>
          <pattern id="snap-grid" width={GRID_STEP} height={GRID_STEP} patternUnits="userSpaceOnUse">
            <circle
              className="snap-dot"
              cx={GRID_ORIGIN % GRID_STEP}
              cy={GRID_ORIGIN % GRID_STEP}
              r="1.2"
            />
          </pattern>
          <pattern id="heap-dots" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill="var(--paper)" />
            <circle cx="2" cy="2" r="1" fill="var(--border-strong)" />
          </pattern>
          <pattern id="freed-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" fill="var(--paper)" />
            <line x1="0" y1="0" x2="0" y2="8" stroke="var(--ink-muted)" strokeWidth="2" />
          </pattern>
          <marker id="arrow-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--border-strong)" />
          </marker>
        </defs>

        <rect className="svg-grid" x="0" y="0" width={displayScene.width} height={displayScene.height} />

        <g className="edges" aria-hidden="true">
          {displayScene.edges.map((edge) => {
            const fromNode = displayScene.nodes.find((node) => node.id === edge.fromNodeId);
            const toNode = displayScene.nodes.find((node) => node.id === edge.toNodeId);
            if (!fromNode || !toNode) return null;
            const from = slotAnchor(fromNode, edge.fromSlotKey);
            const to = targetAnchor(toNode);
            const labelX = (from.x + to.x) / 2;
            const labelY = (from.y + to.y) / 2 - 8;
            return (
              <g key={edge.id} className={`svg-edge ${edge.dashed ? 'is-dashed' : ''}`}>
                <path d={edgePath(from, to)} markerEnd="url(#arrow-head)" />
                {edge.label ? (
                  <g className="edge-label">
                    <rect x={labelX - 18} y={labelY - 11} width="36" height="16" rx="4" />
                    <text x={labelX} y={labelY + 1} textAnchor="middle">{edge.label}</text>
                  </g>
                ) : null}
              </g>
            );
          })}
        </g>

        <g className="nodes">
          {displayScene.nodes.map((node) => {
            if (node.kind === 'root') {
              return (
                <g key={node.id} {...draggableProps(node)}>
                  <g className="svg-node is-root">
                    <rect x={node.x} y={node.y} width={node.width} height={node.height} rx="8" />
                    <text className="root-name" x={node.x + node.width / 2} y={node.y + 18} textAnchor="middle">{node.title}</text>
                    <text className="root-type" x={node.x + node.width / 2} y={node.y + 32} textAnchor="middle">{node.subtitle}</text>
                  </g>
                </g>
              );
            }

            if (node.kind === 'null') {
              return (
                <g key={node.id} {...draggableProps(node)}>
                  <g className="svg-node is-null">
                    <rect x={node.x} y={node.y} width={node.width} height={node.height} rx="8" />
                    <text x={node.x + node.width / 2} y={node.y + 22} textAnchor="middle">{node.title}</text>
                  </g>
                </g>
              );
            }

            return (
              <g key={node.id} {...draggableProps(node)}>
                <g className={`svg-node is-record is-${node.region} ${node.changed ? 'is-changed' : ''} ${node.freed ? 'is-freed' : ''}`}>
                  <rect className="node-body" x={node.x} y={node.y} width={node.width} height={node.height} rx="8" />
                  <rect className="node-header" x={node.x} y={node.y} width={node.width} height={HEADER_HEIGHT} rx="8" />
                  <rect className="node-header" x={node.x} y={node.y + HEADER_HEIGHT - 8} width={node.width} height="8" />
                  <text className="node-title" x={node.x + 12} y={node.y + 18}>{node.title}</text>
                  <text className="node-subtitle" x={node.x + 12} y={node.y + 34}>{node.subtitle}</text>
                  {node.slots.length === 0 ? (
                    <text className="node-empty" x={node.x + 12} y={node.y + 62}>vide</text>
                  ) : null}
                  {node.slots.map((slot, index) => {
                    const y = node.y + HEADER_HEIGHT + index * SLOT_HEIGHT;
                    return (
                      <g key={slot.key} className={`node-slot ${slot.isPointer ? 'is-pointer' : ''}`}>
                        <line x1={node.x} y1={y} x2={node.x + node.width} y2={y} />
                        <text className="slot-label" x={node.x + 12} y={y + 17}>{slot.label}</text>
                        <text className="slot-value" x={node.x + 74} y={y + 17}>{slot.valueText}</text>
                        {slot.isPointer ? <text className="slot-arrow" x={node.x + node.width - 12} y={y + 17} textAnchor="end">→</text> : null}
                      </g>
                    );
                  })}
                  {node.changed ? (
                    <g className="change-badge">
                      <rect x={node.x + node.width - 18} y={node.y - 10} width="20" height="20" rx="6" />
                      <text x={node.x + node.width - 8} y={node.y + 5} textAnchor="middle">!</text>
                    </g>
                  ) : null}
                </g>
              </g>
            );
          })}
        </g>
      </svg>
      </div>

      <div className="structure-legend" role="group" aria-label="Légende du schéma">
        <span><i className="legend-pattern legend-heap" aria-hidden="true" /> Tas</span>
        <span><i className="legend-pattern legend-stack" aria-hidden="true" /> Pile</span>
        <span><i className="legend-outline" aria-hidden="true" /> Modifié</span>
        <span><i className="legend-pattern legend-freed" aria-hidden="true" /> Libéré</span>
        <span className="legend-hint">Glissez les nœuds sur les points</span>
        <span className="legend-summary">{scene.summary}</span>
        <button type="button" className="legend-action" onClick={onResetLayout}>
          Réinitialiser la disposition
        </button>
      </div>
    </div>
  );
}

const HEADER_HEIGHT = 40;
const SLOT_HEIGHT = 24;
