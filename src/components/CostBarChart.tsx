import { formatCents } from '../engine/money.ts';
import type { CurrencyCode, RecostLineResult } from '../engine/types.ts';

interface CategoryBucket {
  category: string;
  baselineCents: number;
  revisedCents: number;
}

interface CostBarChartProps {
  lines: RecostLineResult[];
  currency: CurrencyCode;
}

export function CostBarChart({ lines, currency }: CostBarChartProps) {
  const buckets = new Map<string, CategoryBucket>();
  for (const line of lines) {
    const current = buckets.get(line.category) ?? {
      category: line.category,
      baselineCents: 0,
      revisedCents: 0,
    };
    current.baselineCents += line.baselineCostCents;
    current.revisedCents += line.revisedCostCents;
    buckets.set(line.category, current);
  }

  const ordered = [...buckets.values()].sort(
    (a, b) => Math.max(b.baselineCents, b.revisedCents) - Math.max(a.baselineCents, a.revisedCents),
  );

  const maxVal = Math.max(
    100,
    ...ordered.map((b) => Math.max(b.baselineCents, b.revisedCents)),
  );

  const rowHeight = 44;
  const topPad = 26;
  const labelWidth = 112;
  const valueWidth = 224;
  const barAreaWidth = 360;
  const svgWidth = labelWidth + barAreaWidth + valueWidth;
  const svgHeight = topPad + ordered.length * rowHeight + 12;

  return (
    <figure className="chart-card" aria-label="Baseline versus revised cost by category">
      <div className="chart-head">
        <h3>Cost Exposure by Category</h3>
        <div className="chart-legend" aria-hidden="true">
          <span className="legend-item">
            <span className="legend-swatch swatch-base" />
            Baseline cost
          </span>
          <span className="legend-item">
            <span className="legend-swatch swatch-rev" />
            Revised cost
          </span>
          <span className="legend-item">
            <span className="legend-swatch swatch-alert" />
            Cost increase
          </span>
        </div>
      </div>
      <div
        className="chart-scroll"
        tabIndex={0}
        role="region"
        aria-label="Cost exposure chart scrollable region"
      >
        <svg
          className="cost-svg"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="img"
          aria-label={`Horizontal bar chart comparing baseline and revised costs across ${ordered.length} categories in ${currency}`}
        >
          <line x1={labelWidth} y1={topPad - 8} x2={labelWidth} y2={svgHeight - 6} stroke="#b9b1a3" strokeWidth="1" />
          <line
            x1={labelWidth + barAreaWidth}
            y1={topPad - 8}
            x2={labelWidth + barAreaWidth}
            y2={svgHeight - 6}
            stroke="#e4dfd5"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          {ordered.map((bucket, idx) => {
            const y = topPad + idx * rowHeight;
            const baseW = Math.max(bucket.baselineCents > 0 ? 2 : 0, (bucket.baselineCents / maxVal) * barAreaWidth);
            const revW = Math.max(bucket.revisedCents > 0 ? 2 : 0, (bucket.revisedCents / maxVal) * barAreaWidth);
            const isIncrease = bucket.revisedCents > bucket.baselineCents;
            const delta = bucket.revisedCents - bucket.baselineCents;

            return (
              <g key={bucket.category}>
                <text
                  x={labelWidth - 10}
                  y={y + 20}
                  textAnchor="end"
                  fill="#171c22"
                  fontSize="12"
                  fontFamily="system-ui, -apple-system, sans-serif"
                  fontWeight="600"
                >
                  {bucket.category}
                </text>
                <rect x={labelWidth} y={y + 4} width={baseW} height={11} rx="1.5" fill="#9a9183" />
                <rect
                  x={labelWidth}
                  y={y + 18}
                  width={revW}
                  height={11}
                  rx="1.5"
                  fill={isIncrease ? '#982627' : '#144537'}
                />
                <text
                  x={labelWidth + barAreaWidth + 12}
                  y={y + 13}
                  fill="#4b5563"
                  fontSize="11"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  Base: {formatCents(bucket.baselineCents, currency)}
                </text>
                <text
                  x={labelWidth + barAreaWidth + 12}
                  y={y + 28}
                  fill={isIncrease ? '#982627' : '#144537'}
                  fontSize="11"
                  fontWeight="700"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  Rev: {formatCents(bucket.revisedCents, currency)} ({formatCents(delta, currency, true)})
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}
