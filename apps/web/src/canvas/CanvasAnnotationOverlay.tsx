import type { CanvasImageAnnotation } from "@t3tools/contracts/canvas";
import { memo, type PointerEvent } from "react";
import { ANNOTATION_COLOR_HEX } from "./CanvasPresentation";
import {
  buildFreehandSvgPath,
  measureAnnotationTextUnits,
  wrapAnnotationTextLines,
} from "./canvas.logic";

const OVERLAY_HALO = "var(--color-white)";
const OVERLAY_SHADOW = "var(--color-black)";

export type AnnotationHandleKind = "nw" | "ne" | "sw" | "se" | "start" | "end";

interface CanvasAnnotationOverlayProps {
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly annotations: ReadonlyArray<CanvasImageAnnotation>;
  readonly draftAnnotation?: CanvasImageAnnotation | null;
  readonly selectedId?: string | null;
  readonly hoveredId?: string | null;
  readonly interactive?: boolean;
  readonly allowSelect?: boolean;
  readonly compact?: boolean;
  readonly idPrefix: string;
  readonly onHoverAnnotation?: (id: string | null) => void;
  readonly onSelectAnnotation?: (id: string) => void;
  readonly onAnnotationPointerDown?: (
    event: PointerEvent<SVGGElement>,
    annotation: CanvasImageAnnotation,
  ) => void;
  readonly onHandlePointerDown?: (
    event: PointerEvent<SVGCircleElement>,
    annotation: CanvasImageAnnotation,
    handle: AnnotationHandleKind,
  ) => void;
}

function annotationViewBox(imageWidth: number, imageHeight: number) {
  const safeW = imageWidth > 0 ? imageWidth : 1000;
  const safeH = imageHeight > 0 ? imageHeight : 750;
  const vbWidth = 1000;
  const vbHeight = Math.max(120, Math.round((safeH / safeW) * vbWidth));
  const scale = Math.max(0.85, Math.min(1.5, Math.hypot(vbWidth, vbHeight) / 1280));
  return { vbWidth, vbHeight, scale };
}

function badgeAnchor(
  annotation: CanvasImageAnnotation,
  vbWidth: number,
  vbHeight: number,
): { readonly x: number; readonly y: number } {
  switch (annotation.kind) {
    case "pin":
    case "text":
      return { x: annotation.x * vbWidth, y: annotation.y * vbHeight };
    case "rect":
      return { x: annotation.x * vbWidth, y: annotation.y * vbHeight };
    case "arrow":
      return { x: annotation.x * vbWidth, y: annotation.y * vbHeight };
    case "freehand": {
      const pt = annotation.points[0] ?? { x: 0.5, y: 0.5 };
      return { x: pt.x * vbWidth, y: pt.y * vbHeight };
    }
  }
}

export const CanvasAnnotationOverlay = memo(function CanvasAnnotationOverlay({
  imageWidth,
  imageHeight,
  annotations,
  draftAnnotation = null,
  selectedId = null,
  hoveredId = null,
  interactive = false,
  allowSelect = true,
  compact = false,
  idPrefix,
  onHoverAnnotation,
  onSelectAnnotation,
  onAnnotationPointerDown,
  onHandlePointerDown,
}: CanvasAnnotationOverlayProps) {
  const { vbWidth, vbHeight, scale } = annotationViewBox(imageWidth, imageHeight);
  const unitScale = compact ? scale * 1.18 : scale;
  const pinRadius = 15 * unitScale;
  const miniBadgeRadius = 11 * unitScale;
  const strokeWidth = 3.5 * unitScale;
  const fontSize = 15 * unitScale;
  const handleRadius = 7.5 * unitScale;
  const items = draftAnnotation ? [...annotations, draftAnnotation] : annotations;
  const shadowFilter = compact ? undefined : `url(#${idPrefix}-shadow)`;

  return (
    <svg
      viewBox={`0 0 ${vbWidth} ${vbHeight}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible select-none"
    >
      <defs>
        {!compact ? (
          <filter id={`${idPrefix}-shadow`} x="-25%" y="-25%" width="150%" height="150%">
            <feDropShadow
              dx="0"
              dy="1.5"
              stdDeviation="2"
              floodColor={OVERLAY_SHADOW}
              floodOpacity="0.35"
            />
          </filter>
        ) : null}
        {items.map((annotation) => {
          if (annotation.kind !== "arrow") return null;
          const colors = ANNOTATION_COLOR_HEX[annotation.color];
          return (
            <marker
              key={`marker-${annotation.id}`}
              id={`${idPrefix}-arrow-${annotation.id}`}
              viewBox="0 0 12 12"
              refX="9.5"
              refY="6"
              markerWidth={Math.round(7.5 * unitScale)}
              markerHeight={Math.round(7.5 * unitScale)}
              orient="auto"
              markerUnits="userSpaceOnUse"
            >
              <path d="M 1 1.5 L 11 6 L 1 10.5 L 3.4 6 z" fill={colors.stroke} />
            </marker>
          );
        })}
      </defs>

      {items.map((annotation, index) => {
        const isDraft = draftAnnotation?.id === annotation.id;
        const isSelected = !isDraft && selectedId === annotation.id;
        const isHovered = !isDraft && hoveredId === annotation.id;
        const colors = ANNOTATION_COLOR_HEX[annotation.color];
        const numberLabel = String(index + 1);
        const clickable = !isDraft && allowSelect && (interactive || Boolean(onSelectAnnotation));
        const pointerClass = clickable
          ? interactive
            ? "pointer-events-auto cursor-move"
            : "pointer-events-auto cursor-pointer"
          : "pointer-events-none";

        const handleGroupPointerDown = (event: PointerEvent<SVGGElement>) => {
          if (isDraft) return;
          if (interactive && onAnnotationPointerDown) {
            onAnnotationPointerDown(event, annotation);
          } else if (onSelectAnnotation) {
            event.stopPropagation();
            onSelectAnnotation(annotation.id);
          }
        };

        if (annotation.kind === "pin") {
          const cx = annotation.x * vbWidth;
          const cy = annotation.y * vbHeight;
          const r = isSelected || isHovered ? pinRadius * 1.15 : pinRadius;
          return (
            <g
              key={annotation.id}
              className={pointerClass}
              onMouseEnter={clickable ? () => onHoverAnnotation?.(annotation.id) : undefined}
              onMouseLeave={clickable ? () => onHoverAnnotation?.(null) : undefined}
              onPointerDown={handleGroupPointerDown}
              filter={shadowFilter}
            >
              {annotation.text.trim() ? <title>{annotation.text.trim()}</title> : null}
              {isSelected ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r={r + 5 * unitScale}
                  fill="none"
                  stroke={OVERLAY_HALO}
                  strokeWidth={2.5 * unitScale}
                  strokeDasharray={`${4 * unitScale} ${3 * unitScale}`}
                />
              ) : null}
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill={colors.stroke}
                stroke={OVERLAY_HALO}
                strokeWidth={2.6 * unitScale}
              />
              <text
                x={cx}
                y={cy}
                textAnchor="middle"
                dominantBaseline="central"
                fill={colors.textOnFill}
                fontSize={fontSize}
                fontWeight={700}
                fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
              >
                {numberLabel}
              </text>
            </g>
          );
        }

        if (annotation.kind === "rect") {
          const rx = annotation.x * vbWidth;
          const ry = annotation.y * vbHeight;
          const rw = annotation.width * vbWidth;
          const rh = annotation.height * vbHeight;
          const corners: ReadonlyArray<{
            readonly handle: "nw" | "ne" | "sw" | "se";
            readonly cx: number;
            readonly cy: number;
          }> = [
            { handle: "nw", cx: rx, cy: ry },
            { handle: "ne", cx: rx + rw, cy: ry },
            { handle: "sw", cx: rx, cy: ry + rh },
            { handle: "se", cx: rx + rw, cy: ry + rh },
          ];
          return (
            <g
              key={annotation.id}
              className={pointerClass}
              onMouseEnter={clickable ? () => onHoverAnnotation?.(annotation.id) : undefined}
              onMouseLeave={clickable ? () => onHoverAnnotation?.(null) : undefined}
              onPointerDown={handleGroupPointerDown}
            >
              {annotation.text.trim() ? <title>{annotation.text.trim()}</title> : null}
              <rect
                x={rx}
                y={ry}
                width={rw}
                height={rh}
                rx={6 * unitScale}
                fill={colors.stroke}
                fillOpacity={isSelected || isHovered ? 0.18 : 0.11}
                stroke={colors.stroke}
                strokeWidth={isSelected ? strokeWidth * 1.25 : strokeWidth}
              />
              {!isDraft ? (
                <g filter={shadowFilter}>
                  <circle
                    cx={rx}
                    cy={ry}
                    r={miniBadgeRadius}
                    fill={colors.stroke}
                    stroke={OVERLAY_HALO}
                    strokeWidth={2 * unitScale}
                  />
                  <text
                    x={rx}
                    y={ry}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={colors.textOnFill}
                    fontSize={fontSize * 0.78}
                    fontWeight={700}
                    fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
                  >
                    {numberLabel}
                  </text>
                </g>
              ) : null}
              {interactive && allowSelect && isSelected && onHandlePointerDown
                ? corners.map((corner) => (
                    <circle
                      key={corner.handle}
                      cx={corner.cx}
                      cy={corner.cy}
                      r={handleRadius}
                      fill={OVERLAY_HALO}
                      stroke={colors.stroke}
                      strokeWidth={2.5 * unitScale}
                      className="pointer-events-auto cursor-nwse-resize"
                      onPointerDown={(event) =>
                        onHandlePointerDown(event, annotation, corner.handle)
                      }
                    />
                  ))
                : null}
            </g>
          );
        }

        if (annotation.kind === "arrow") {
          const x1 = annotation.x * vbWidth;
          const y1 = annotation.y * vbHeight;
          const x2 = annotation.x2 * vbWidth;
          const y2 = annotation.y2 * vbHeight;
          return (
            <g
              key={annotation.id}
              className={pointerClass}
              onMouseEnter={clickable ? () => onHoverAnnotation?.(annotation.id) : undefined}
              onMouseLeave={clickable ? () => onHoverAnnotation?.(null) : undefined}
              onPointerDown={handleGroupPointerDown}
            >
              {annotation.text.trim() ? <title>{annotation.text.trim()}</title> : null}
              {/* Wider invisible hit target so thin arrows are easy to select and drag. */}
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="transparent"
                strokeWidth={18 * unitScale}
              />
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={OVERLAY_HALO}
                strokeWidth={(isSelected ? strokeWidth * 1.25 : strokeWidth) + 2.5 * unitScale}
                strokeLinecap="round"
                strokeOpacity={0.75}
              />
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={colors.stroke}
                strokeWidth={isSelected ? strokeWidth * 1.25 : strokeWidth}
                strokeLinecap="round"
                markerEnd={`url(#${idPrefix}-arrow-${annotation.id})`}
              />
              {!isDraft ? (
                <g filter={shadowFilter}>
                  <circle
                    cx={x1}
                    cy={y1}
                    r={miniBadgeRadius}
                    fill={colors.stroke}
                    stroke={OVERLAY_HALO}
                    strokeWidth={2 * unitScale}
                  />
                  <text
                    x={x1}
                    y={y1}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={colors.textOnFill}
                    fontSize={fontSize * 0.78}
                    fontWeight={700}
                    fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
                  >
                    {numberLabel}
                  </text>
                </g>
              ) : null}
              {interactive && allowSelect && isSelected && onHandlePointerDown ? (
                <>
                  <circle
                    cx={x1}
                    cy={y1}
                    r={handleRadius}
                    fill={OVERLAY_HALO}
                    stroke={colors.stroke}
                    strokeWidth={2.5 * unitScale}
                    className="pointer-events-auto cursor-grab"
                    onPointerDown={(event) => onHandlePointerDown(event, annotation, "start")}
                  />
                  <circle
                    cx={x2}
                    cy={y2}
                    r={handleRadius}
                    fill={OVERLAY_HALO}
                    stroke={colors.stroke}
                    strokeWidth={2.5 * unitScale}
                    className="pointer-events-auto cursor-grab"
                    onPointerDown={(event) => onHandlePointerDown(event, annotation, "end")}
                  />
                </>
              ) : null}
            </g>
          );
        }

        if (annotation.kind === "text") {
          const tx = annotation.x * vbWidth;
          const ty = annotation.y * vbHeight;
          const textFontSize = 15 * unitScale;
          const padX = 11 * unitScale;
          const padY = 7 * unitScale;
          const lineHeight = textFontSize * 1.35;
          const maxBoxWidth = vbWidth * 0.72;
          const maxLineUnits = Math.max(8, (maxBoxWidth - padX * 2) / textFontSize);
          const lines = wrapAnnotationTextLines(
            annotation.text,
            `#${numberLabel}`,
            maxLineUnits,
            16,
          );
          const widestUnits = Math.max(4, ...lines.map((line) => measureAnnotationTextUnits(line)));
          const boxWidth = Math.min(maxBoxWidth, widestUnits * textFontSize + padX * 2);
          const boxHeight = lines.length * lineHeight + padY * 2;
          const clampedX = Math.max(6, Math.min(vbWidth - boxWidth - 6, tx));
          const clampedY = Math.max(6, Math.min(vbHeight - boxHeight - 6, ty));

          const keyedLines = lines.map((line, i) => ({
            text: line,
            y: clampedY + padY + lineHeight * (i + 0.5),
            key: `${annotation.id}-${line}-${lines.slice(0, i).filter((prev) => prev === line).length}`,
          }));

          return (
            <g
              key={annotation.id}
              className={pointerClass}
              onMouseEnter={clickable ? () => onHoverAnnotation?.(annotation.id) : undefined}
              onMouseLeave={clickable ? () => onHoverAnnotation?.(null) : undefined}
              onPointerDown={handleGroupPointerDown}
              filter={shadowFilter}
            >
              <rect
                x={clampedX}
                y={clampedY}
                width={boxWidth}
                height={boxHeight}
                rx={7 * unitScale}
                fill={colors.stroke}
                stroke={OVERLAY_HALO}
                strokeOpacity={isSelected ? 1 : 0.85}
                strokeWidth={(isSelected ? 3 : 1.8) * unitScale}
              />
              {keyedLines.map((line) => (
                <text
                  key={line.key}
                  x={clampedX + padX}
                  y={line.y}
                  dominantBaseline="central"
                  fill={colors.textOnFill}
                  fontSize={textFontSize}
                  fontWeight={600}
                  fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
                >
                  {line.text || "\u00A0"}
                </text>
              ))}
            </g>
          );
        }

        // Freehand path
        const pathData = buildFreehandSvgPath(annotation.points, vbWidth, vbHeight);
        const anchor = badgeAnchor(annotation, vbWidth, vbHeight);
        return (
          <g
            key={annotation.id}
            className={pointerClass}
            onMouseEnter={clickable ? () => onHoverAnnotation?.(annotation.id) : undefined}
            onMouseLeave={clickable ? () => onHoverAnnotation?.(null) : undefined}
            onPointerDown={handleGroupPointerDown}
          >
            {annotation.text.trim() ? <title>{annotation.text.trim()}</title> : null}
            <path
              d={pathData}
              fill="none"
              stroke="transparent"
              strokeWidth={18 * unitScale}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d={pathData}
              fill="none"
              stroke={OVERLAY_HALO}
              strokeWidth={(isSelected ? strokeWidth * 1.3 : strokeWidth) + 2.4 * unitScale}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity={0.7}
            />
            <path
              d={pathData}
              fill="none"
              stroke={colors.stroke}
              strokeWidth={isSelected ? strokeWidth * 1.3 : strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {!isDraft ? (
              <g filter={shadowFilter}>
                <circle
                  cx={anchor.x}
                  cy={anchor.y}
                  r={miniBadgeRadius}
                  fill={colors.stroke}
                  stroke={OVERLAY_HALO}
                  strokeWidth={2 * unitScale}
                />
                <text
                  x={anchor.x}
                  y={anchor.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill={colors.textOnFill}
                  fontSize={fontSize * 0.78}
                  fontWeight={700}
                  fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
                >
                  {numberLabel}
                </text>
              </g>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
});

export async function renderAnnotatedImageToBlob(input: {
  readonly imageUrl: string;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly annotations: ReadonlyArray<CanvasImageAnnotation>;
}): Promise<Blob | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    const response = await fetch(input.imageUrl);
    if (!response.ok) return null;
    const sourceBlob = await response.blob();
    bitmap = await createImageBitmap(sourceBlob, { imageOrientation: "from-image" });
    const width = bitmap.width || Math.round(input.imageWidth);
    const height = bitmap.height || Math.round(input.imageHeight);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);

    const scale = Math.max(0.85, Math.min(2.4, Math.hypot(width, height) / 1150));
    const drawBadge = (
      x: number,
      y: number,
      label: string,
      fill: string,
      textColor: string,
      r: number,
    ) => {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.35)";
      ctx.shadowBlur = 4 * scale;
      ctx.shadowOffsetY = 1.5 * scale;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2.4 * scale;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = textColor;
      ctx.font = `700 ${Math.round(r * 1.05)}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, y);
    };

    input.annotations.forEach((annotation, index) => {
      const colors = ANNOTATION_COLOR_HEX[annotation.color];
      const num = String(index + 1);
      if (annotation.kind === "pin") {
        drawBadge(
          annotation.x * width,
          annotation.y * height,
          num,
          colors.stroke,
          colors.textOnFill,
          15 * scale,
        );
      } else if (annotation.kind === "rect") {
        const rx = annotation.x * width;
        const ry = annotation.y * height;
        const rw = annotation.width * width;
        const rh = annotation.height * height;
        ctx.save();
        ctx.fillStyle = `${colors.stroke}24`;
        ctx.strokeStyle = colors.stroke;
        ctx.lineWidth = 3.5 * scale;
        ctx.beginPath();
        ctx.roundRect(rx, ry, rw, rh, 6 * scale);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        drawBadge(rx, ry, num, colors.stroke, colors.textOnFill, 11 * scale);
      } else if (annotation.kind === "arrow") {
        const x1 = annotation.x * width;
        const y1 = annotation.y * height;
        const x2 = annotation.x2 * width;
        const y2 = annotation.y2 * height;
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const headLen = 18 * scale;
        ctx.save();
        ctx.lineCap = "round";
        ctx.strokeStyle = "rgba(255,255,255,0.8)";
        ctx.lineWidth = 6 * scale;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.strokeStyle = colors.stroke;
        ctx.lineWidth = 3.5 * scale;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.fillStyle = colors.stroke;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(
          x2 - headLen * Math.cos(angle - Math.PI / 6),
          y2 - headLen * Math.sin(angle - Math.PI / 6),
        );
        ctx.lineTo(
          x2 - headLen * Math.cos(angle + Math.PI / 6),
          y2 - headLen * Math.sin(angle + Math.PI / 6),
        );
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        drawBadge(x1, y1, num, colors.stroke, colors.textOnFill, 11 * scale);
      } else if (annotation.kind === "text") {
        const textFontSize = Math.round(15 * scale);
        const padX = 11 * scale;
        const padY = 7 * scale;
        const lineHeight = textFontSize * 1.35;
        const maxBoxW = width * 0.72;
        const maxLineUnits = Math.max(8, (maxBoxW - padX * 2) / textFontSize);
        const lines = wrapAnnotationTextLines(annotation.text, `#${num}`, maxLineUnits, 16);
        ctx.save();
        ctx.font = `600 ${textFontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
        const maxWidth = Math.max(40 * scale, ...lines.map((line) => ctx.measureText(line).width));
        const boxW = Math.min(maxBoxW, maxWidth + padX * 2);
        const boxH = lines.length * lineHeight + padY * 2;
        const bx = Math.max(6, Math.min(width - boxW - 6, annotation.x * width));
        const by = Math.max(6, Math.min(height - boxH - 6, annotation.y * height));
        ctx.shadowColor = "rgba(0,0,0,0.3)";
        ctx.shadowBlur = 4 * scale;
        ctx.fillStyle = colors.stroke;
        ctx.strokeStyle = "rgba(255,255,255,0.85)";
        ctx.lineWidth = 2 * scale;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 7 * scale);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = colors.textOnFill;
        ctx.font = `600 ${textFontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        lines.forEach((line, lineIndex) => {
          if (line.length > 0) {
            ctx.fillText(line, bx + padX, by + padY + lineHeight * (lineIndex + 0.5));
          }
        });
      } else if (annotation.kind === "freehand" && annotation.points.length >= 2) {
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const drawStroke = (strokeStyle: string, lineWidth: number) => {
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          ctx.beginPath();
          const first = annotation.points[0]!;
          ctx.moveTo(first.x * width, first.y * height);
          for (let i = 1; i < annotation.points.length; i += 1) {
            const pt = annotation.points[i]!;
            ctx.lineTo(pt.x * width, pt.y * height);
          }
          ctx.stroke();
        };
        drawStroke("rgba(255,255,255,0.75)", 6 * scale);
        drawStroke(colors.stroke, 3.5 * scale);
        ctx.restore();
        const first = annotation.points[0]!;
        drawBadge(
          first.x * width,
          first.y * height,
          num,
          colors.stroke,
          colors.textOnFill,
          11 * scale,
        );
      }
    });

    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}
