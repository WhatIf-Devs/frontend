import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { FutureEvent, FutureGoal } from "../../types/future";
import { addMonths, monthDiff } from "../../lib/simulate";
import { formatMoney, formatSignedMoney, formatYearMonth } from "../../lib/format";

interface AssetChartProps {
  series: number[]; // series[0] = 시작 월 자산, series[i] = i개월 뒤 자산(만원)
  startMonth: string; // YYYY-MM
  goal?: FutureGoal;
  height?: number;
  /** 결과 화면용 자세한 그래프: 범례·단위·이벤트 마커·끝점 값을 같이 표시. 입력 화면 미리보기는 끔 */
  detailed?: boolean;
  /** [RES-07] 그래프에 점으로 찍을 이벤트 (detailed일 때만) */
  events?: FutureEvent[];
  /** 지금 보고 있는 선의 이름 (범례용, 예: "V2 월 50만원"). 비교 중이 아니면 "총자산" */
  seriesName?: string;
  /** [CHT-08] 비교용 기존 플랜(V1) 선. 연한 색으로 같이 그림. V1을 보고 있으면 안 넘겨요 */
  baseSeries?: number[];
  /** [RES-11] 슬라이더를 움직이는 동안의 미리보기 선 (점선) */
  previewSeries?: number[];
}

const COLOR = {
  line: "#0f3a5f",
  base: "#8fb4dc", // V1 비교선: 연한 파랑 (정책표 7장)
  goal: "#1f2f9e",
  income: "#0b7a55",
  expense: "#b92c2c",
} as const;

// ---------- 이벤트 마커 ----------

interface EventMarker {
  index: number; // 몇 개월 뒤인지 (series의 칸 번호)
  net: number; // 그 달 이벤트 합계. 양수면 수입(초록), 음수면 지출(빨강)
  label: string;
  level: number; // 옆 라벨과 겹치면 한 칸씩 더 멀리
}

const signedAmount = (ev: FutureEvent) => (ev.type === "income" ? ev.amount : -ev.amount);

/** 긴 이름은 줄여서 라벨이 그래프를 덮지 않게 */
const shorten = (name: string) => (name.length > 8 ? `${name.slice(0, 7)}…` : name);

/** 같은 달 이벤트는 점 하나로 묶고, 가까운 라벨끼리는 높이를 다르게 */
function toMarkers(events: FutureEvent[], startMonth: string, length: number): EventMarker[] {
  const byIndex = new Map<number, FutureEvent[]>();
  for (const ev of events) {
    const index = monthDiff(startMonth, ev.month);
    if (index < 1 || index >= length) continue; // 보고 있는 기간 밖
    byIndex.set(index, [...(byIndex.get(index) ?? []), ev]);
  }

  const near = length * 0.14; // 라벨 하나의 폭쯤 되는 간격
  const last: Record<"up" | "down", { index: number; level: number } | null> = { up: null, down: null };

  return [...byIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, evs]) => {
      const net = evs.reduce((sum, ev) => sum + signedAmount(ev), 0);
      const first = evs[0];
      const label =
        evs.length === 1
          ? `${shorten(first.name)} ${formatSignedMoney(signedAmount(first)).replace("만원", "")}${first.repeat === "monthly" ? "/월" : ""}`
          : `${shorten(first.name)} 외 ${evs.length - 1}개`;
      const side = net >= 0 ? "up" : "down";
      const prev = last[side];
      const level = prev && index - prev.index < near ? (prev.level + 1) % 3 : 0;
      last[side] = { index, level };
      return { index, net, label, level };
    });
}

/** 수입 라벨은 점 위, 지출 라벨은 점 아래 (아래 자리가 없으면 위) */
function MarkerLabel({
  viewBox,
  marker,
  bottom,
}: {
  viewBox?: { x?: number; y?: number; width?: number; height?: number };
  marker: EventMarker;
  bottom: number; // 그래프 바닥(X축) 위치. 여기를 넘어가면 라벨을 점 위로
}) {
  if (viewBox?.x === undefined || viewBox.y === undefined) return null;
  const cx = viewBox.x + (viewBox.width ?? 0) / 2;
  const cy = viewBox.y + (viewBox.height ?? 0) / 2;
  const distance = 22 + marker.level * 18;
  const income = marker.net >= 0;
  const up = income || cy + distance > bottom;
  return (
    <text
      x={cx}
      // 점이 그래프 맨 위에 가까워도 라벨이 잘리지 않게 최소 14px은 남김
      y={up ? Math.max(cy - distance + 8, 14) : cy + distance}
      textAnchor="middle"
      fontSize={12}
      fontWeight={700}
      fill={income ? COLOR.income : COLOR.expense}
      // 선 위에 겹쳐도 읽히게 글자 둘레를 흰색으로
      stroke="#fff"
      strokeWidth={4}
      paintOrder="stroke"
    >
      {marker.label}
    </text>
  );
}

// ---------- 축 ----------

/** X축 눈금: 1년은 3개월마다, 3년 이상은 12개월마다 (정책표 7장) */
function toTicks(months: string[]): string[] {
  const period = months.length - 1;
  const gap = period <= 12 ? 3 : period < 36 ? 6 : 12;
  return months.filter((_, i) => i % gap === 0);
}

/**
 * Y축 눈금: 보이는 값과 목표를 모두 담고 위아래 10% 여백 (정책표 7장).
 * 눈금 간격은 1·2·5 × 10ⁿ 중에서 골라서 500, 1,000처럼 읽기 쉬운 숫자만 나오게 함.
 */
function toYTicks(values: number[]): number[] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.1, 10);
  const low = min >= 0 ? Math.max(min - pad, 0) : min - pad;
  const high = max + pad;

  const rough = (high - low) / 5;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * unit).find((n) => n >= rough) ?? 10 * unit;

  const start = Math.floor(low / step);
  const end = Math.ceil(high / step);
  return Array.from({ length: end - start + 1 }, (_, i) => (start + i) * step);
}

// ---------- 그래프 ----------

interface ChartRow {
  month: string; // YYYY-MM
  amount?: number;
  base?: number;
  preview?: number;
}

/** 마우스를 올린 달의 자산·V1 대비 차이·이벤트 */
function ChartTooltip({
  row,
  events,
  names,
}: {
  row: ChartRow;
  events: FutureEvent[];
  names: { amount: string };
}) {
  const hits = events.filter((ev) =>
    ev.repeat === "monthly" ? monthDiff(ev.month, row.month) >= 0 : ev.month === row.month,
  );
  return (
    <div className="asset-chart__tooltip">
      <strong>{formatYearMonth(row.month)}</strong>
      {row.amount !== undefined && (
        <span>
          {names.amount} {formatMoney(row.amount)}
        </span>
      )}
      {row.base !== undefined && row.amount !== undefined && (
        <span>V1 대비 {formatSignedMoney(row.amount - row.base)}</span>
      )}
      {row.preview !== undefined && <span>미리보기 {formatMoney(row.preview)}</span>}
      {hits.map((ev) => (
        <span key={ev.id} className={`asset-chart__tooltip-${ev.type}`}>
          {ev.name} {formatSignedMoney(signedAmount(ev))}
        </span>
      ))}
    </div>
  );
}

// 총자산 선 + (있으면) 목표 점선 + V1 비교선 + 슬라이더 미리보기 점선.
// detailed를 켜면 결과 화면용으로 범례·이벤트 점·끝점 값까지 보여 줌.
export function AssetChart({
  series,
  startMonth,
  goal,
  height = 280,
  detailed = false,
  events = [],
  seriesName = "총자산",
  baseSeries,
  previewSeries,
}: AssetChartProps) {
  // 선마다 길이가 다를 수 있어서(기간이 다른 버전) 가장 긴 길이에 맞춰 달을 만들어요
  const length = Math.max(series.length, baseSeries?.length ?? 0, previewSeries?.length ?? 0);
  const data: ChartRow[] = Array.from({ length }, (_, i) => ({
    month: addMonths(startMonth, i),
    amount: series[i],
    base: baseSeries?.[i],
    preview: previewSeries?.[i],
  }));
  const months = data.map((d) => d.month);
  const yTicks = toYTicks([
    ...series,
    ...(baseSeries ?? []),
    ...(previewSeries ?? []),
    ...(goal ? [goal.amount] : []),
  ]);
  const domain = [yTicks[0], yTicks[yTicks.length - 1]];
  const markers = detailed ? toMarkers(events, startMonth, series.length) : [];

  const lastIndex = series.length - 1;
  const lastValue = series[lastIndex];
  const baseLastIndex = (baseSeries?.length ?? 0) - 1;
  const baseLast = baseSeries?.[baseLastIndex];
  // 끝점 값 두 개가 겹치지 않게: 큰 값은 위, 작은 값은 아래
  const lastOnTop = baseLast === undefined || lastValue >= baseLast;

  return (
    <div className="asset-chart">
      {detailed && (
        <div className="asset-chart__legend">
          <ul>
            <li className="asset-chart__key asset-chart__key--line">{seriesName}</li>
            {baseSeries && <li className="asset-chart__key asset-chart__key--base">V1 기존 플랜</li>}
            {previewSeries && <li className="asset-chart__key asset-chart__key--preview">미리보기</li>}
            {goal && (
              <li className="asset-chart__key asset-chart__key--goal">목표 {formatMoney(goal.amount)}</li>
            )}
            {markers.some((m) => m.net >= 0) && (
              <li className="asset-chart__key asset-chart__key--income">수입</li>
            )}
            {markers.some((m) => m.net < 0) && (
              <li className="asset-chart__key asset-chart__key--expense">지출</li>
            )}
          </ul>
          <span>단위: 만원 · 이자 미반영</span>
        </div>
      )}

      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={data} margin={{ top: 24, right: detailed ? 40 : 20, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#dce5ee" />
          <XAxis
            dataKey="month"
            ticks={toTicks(months)}
            interval="preserveStartEnd"
            tickFormatter={formatYearMonth}
            tick={{ fontSize: 12, fill: "#52667a" }}
          />
          <YAxis
            domain={domain}
            ticks={yTicks}
            interval={0}
            tickFormatter={(v: number) => v.toLocaleString("ko-KR")}
            tick={{ fontSize: 12, fill: "#52667a" }}
          />
          <Tooltip
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as ChartRow | undefined;
              if (!active || !row) return null;
              return <ChartTooltip row={row} events={events} names={{ amount: seriesName }} />;
            }}
          />
          {detailed && (
            <Area
              type="linear"
              dataKey="amount"
              stroke="none"
              fill={COLOR.line}
              fillOpacity={0.08}
              baseValue={domain[0]}
              isAnimationActive={false}
              activeDot={false}
            />
          )}
          {/* 자산이 음수로 내려가면 0원 선을 강조 (RES-15) */}
          {domain[0] < 0 && <ReferenceLine y={0} stroke={COLOR.expense} strokeWidth={1.5} />}
          {goal && (
            <ReferenceLine
              y={goal.amount}
              stroke={COLOR.goal}
              strokeWidth={1.5}
              strokeDasharray="6 4"
              label={{
                value: `${goal.name || "내 목표"} ${goal.amount.toLocaleString("ko-KR")}`,
                position: "insideBottomLeft",
                fill: COLOR.goal,
                fontSize: 12,
                fontWeight: 700,
              }}
            />
          )}
          {baseSeries && (
            <Line type="linear" dataKey="base" stroke={COLOR.base} strokeWidth={2} dot={false} isAnimationActive={false} />
          )}
          <Line type="linear" dataKey="amount" stroke={COLOR.line} strokeWidth={2.5} dot={false} isAnimationActive={false} />
          {previewSeries && (
            <Line
              type="linear"
              dataKey="preview"
              stroke={COLOR.line}
              strokeWidth={2}
              strokeDasharray="6 4"
              dot={false}
              isAnimationActive={false}
            />
          )}
          {markers.map((m) => (
            <ReferenceDot
              key={m.index}
              x={months[m.index]}
              y={series[m.index]}
              r={5}
              fill="#fff"
              stroke={m.net >= 0 ? COLOR.income : COLOR.expense}
              strokeWidth={2.5}
              label={<MarkerLabel marker={m} bottom={height - 34} />}
            />
          ))}
          {detailed && baseLast !== undefined && (
            <ReferenceDot
              x={months[baseLastIndex]}
              y={baseLast}
              r={4}
              fill={COLOR.base}
              stroke="#fff"
              label={{ value: baseLast.toLocaleString("ko-KR"), position: lastOnTop ? "bottom" : "top", fill: "#52667a", fontSize: 13 }}
            />
          )}
          {detailed && (
            <ReferenceDot
              x={months[lastIndex]}
              y={lastValue}
              r={4}
              fill={COLOR.line}
              stroke="#fff"
              label={{
                value: lastValue.toLocaleString("ko-KR"),
                position: lastOnTop ? "top" : "bottom",
                fill: COLOR.line,
                fontSize: 13,
                fontWeight: 700,
              }}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
