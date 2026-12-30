import { useEffect, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { Header } from "../components/layout/Header";
import { AssetChart } from "../components/charts/AssetChart";
import { AIChatPanel } from "../components/result/AIChatPanel";
import { ConfirmModal } from "../components/common/ConfirmModal";
import { fetchFutureById } from "../api/futures";
import {
  addVersion,
  getViewingVersion,
  loadWorking,
  MAX_VERSIONS,
  removeVersion,
  setGoalVisible,
  setViewing,
  startWorking,
  toCondition,
  updateViewingCondition,
} from "../state/workingScenario";
import { addMonths, monthDiff, simulate } from "../lib/simulate";
import { formatMoney, formatSignedMoney, moneyTone, type MoneyTone } from "../lib/format";
import { useToast } from "../state/toast";
import type { ScenarioCondition } from "../types/future";
import type { EditRequest, WorkingScenario } from "../types/version";

// [RES-10] 목표가 없을 때(또는 껐을 때) 고를 수 있는 기간
const PERIODS = [12, 36, 60];

/** 12 → "1년", 18 → "1년 6개월", 6 → "6개월" (정책표 6장) */
function periodText(months: number): string {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y > 0 && `${y}년`, m > 0 && `${m}개월`].filter(Boolean).join(" ");
}

/** "2027-05" → "2027년 5월" (본문 표기, COM-11) */
function monthText(yyyyMm: string): string {
  const [y, m] = yyyyMm.split("-").map(Number);
  return `${y}년 ${m}월`;
}

// W07(목표 있음) · W08(목표 없음) 결과 화면 + AI 패널
// 두 가지 경로로 들어옴:
//  - /result       : 입력을 막 마친 상황 (sessionStorage의 '지금 보고 있는 상황')
//  - /futures/:id  : W03에서 '열기'로 연 저장된 상황 → 불러와서 V1로 시작 (LST-05)
export function FutureResultPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [working, setWorking] = useState<WorkingScenario | null>(() => (id ? null : loadWorking()));
  const [loadFailed, setLoadFailed] = useState(false);
  const [showAIPanel, setShowAIPanel] = useState(false);
  const [pendingEditStep, setPendingEditStep] = useState<EditRequest["step"] | null>(null); // 버전이 사라진다는 확인 중
  // [RES-11] 슬라이더를 움직이는 중인 값 (null이면 움직이는 중 아님)
  const [draftSaving, setDraftSaving] = useState<number | null>(null);
  // [RES-10] 화면에서만 바꿔 보는 기간 (null이면 입력한 기간). 저장되는 조건은 안 바뀜
  const [viewMonths, setViewMonths] = useState<number | null>(null);
  const showToast = useToast();

  useEffect(() => {
    if (!id) return;
    let ignored = false; // 다른 상황으로 이동했으면 이전 응답은 버림
    fetchFutureById(id)
      .then((f) => {
        if (ignored) return;
        if (!f) {
          setLoadFailed(true);
          return;
        }
        setWorking(startWorking(toCondition(f), { id: f.id, name: f.name }));
        // 주소를 /result로 바꿔 둠. /futures/:id에 머물면 새로고침이나 저장 화면에서 '뒤로 가기' 때
        // 저장본을 다시 열면서 만들어 둔 버전(V2~)이 사라지기 때문 (정책표 10장: 새로고침해도 유지)
        navigate("/result", { replace: true });
      })
      .catch(() => {
        if (!ignored) setLoadFailed(true);
      });
    return () => {
      ignored = true;
    };
  }, [id, navigate]);

  if (loadFailed) {
    return (
      <div className="page">
        <Header />
        <main className="future-result">
          <p>결과를 불러오지 못했어요.</p>
          <Link to="/futures">내 미래로 돌아가기</Link>
        </main>
      </div>
    );
  }

  if (!working) {
    // /result로 바로 들어왔는데 계산된 상황이 없을 때 (새 탭 등)
    if (!id) {
      return (
        <div className="page">
          <Header />
          <main className="future-result">
            <p>아직 계산한 결과가 없어요.</p>
            <Link to="/futures/new">새 상황 만들기</Link>
          </main>
        </div>
      );
    }
    return <p>불러오는 중...</p>;
  }

  const viewing = getViewingVersion(working);
  const condition = viewing.condition;
  const goal = condition.goalVisible === false ? undefined : condition.goal;
  const hasGoal = Boolean(goal);
  // 목표를 보는 중에는 입력한 기간 그대로, 목표가 없을 때만 1·3·5년 전환 (RES-10)
  const months = hasGoal ? condition.periodMonths : (viewMonths ?? condition.periodMonths);
  const seriesFor = (c: ScenarioCondition) => simulate({ ...c, periodMonths: months }).series;
  const { summary } = viewing.result;
  const series = seriesFor(condition);
  const finalAsset = series[series.length - 1] ?? condition.currentAsset;
  const diffFromNow = finalAsset - condition.currentAsset;
  const base = working.versions[0]; // V1 기존 플랜 (비교선, 정책표 10장)
  const isViewingBase = viewing.no === base.no;
  const latest = working.versions[working.versions.length - 1];

  // [RES-11] 슬라이더 미리보기: 움직이는 동안 바뀐 월 저축으로 다시 계산해서 점선으로
  const previewSeries =
    draftSaving !== null && draftSaving !== condition.monthlySaving
      ? seriesFor({ ...condition, monthlySaving: draftSaving })
      : undefined;

  // 버전 추가 (10개가 넘으면 안내). 만들어지면 그 버전을 바로 보여 줌
  const createVersion = (title: string, next: ScenarioCondition): boolean => {
    const added = addVersion(working, title, next);
    if (!added) {
      showToast(`버전은 ${MAX_VERSIONS}개까지 만들 수 있어요. 안 쓰는 버전을 지우거나 저장해 주세요.`, "error");
      return false;
    }
    setWorking(added);
    return true;
  };

  // 손을 떼면
  // - V1(비교 기준)을 보는 중: V1은 그대로 두고 새 버전을 만듦
  // - V2~를 보는 중: 새로 만들지 않고 그 버전을 고침 → 움직일 때마다 버전이 쌓이지 않음
  const commitSaving = () => {
    if (draftSaving === null) return;
    const next = draftSaving;
    setDraftSaving(null);
    if (next === condition.monthlySaving) return;
    const title = `월 ${formatMoney(next)}`;
    if (isViewingBase) {
      createVersion(title, { ...condition, monthlySaving: next });
      return;
    }
    // AI 질문으로 만든 버전은 질문에서 나온 이름을 그대로 둠
    setWorking(updateViewingCondition(working, { monthlySaving: next }, viewing.question ? undefined : title));
  };

  // '+ 버전 추가': 지금 보는 버전을 복사해서 새 버전으로. 그 뒤 슬라이더를 움직이면 새 버전만 바뀜
  const copyVersion = () => {
    if (createVersion(viewing.title, condition)) {
      showToast("새 버전을 만들었어요. 슬라이더를 움직여 바꿔 보세요.");
    }
  };

  const deleteVersion = (no: number) => {
    setWorking(removeVersion(working, no));
    showToast(`V${no} 버전을 삭제했어요.`);
  };

  // [CHT-06] 버전 칩을 누르면 그 버전을 그래프에 표시
  const viewVersion = (no: number) => setWorking(setViewing(working, no));

  const periodLabel = periodText(months);
  const periodOptions = [...new Set([...PERIODS, condition.periodMonths])].sort((a, b) => a - b);
  // 목표 X 핵심 숫자: 늘어난 돈에서 저축으로 모은 돈을 빼면 나머지가 이벤트 합계
  const savedTotal = condition.monthlySaving * months;
  const eventTotal = diffFromNow - savedTotal;
  const fiveYears = simulate({ ...condition, periodMonths: 60 }).series;
  // 계산에서 빠진 이벤트 수 (정책표 3장: 빼고 알려 주기). 계산은 시작 다음 달(1)부터 마지막 달까지라서
  // 기간 뒤의 이벤트와, 시작월을 늦춰서 지나가 버린 '한 번' 이벤트가 빠짐. '매달'은 시작 전 것도 계속 계산됨
  const hiddenEvents = condition.events.filter((ev) => {
    const index = monthDiff(condition.startMonth, ev.month);
    return index > months || (index < 1 && ev.repeat !== "monthly");
  }).length;
  // [RES-15] 자산이 처음으로 0 아래가 되는 달
  const minusIndex = series.findIndex((v) => v < 0);
  // 월 저축이 100만원을 넘으면 슬라이더 최대를 2배로 (정책표 8장)
  const sliderMax = condition.monthlySaving > 100 ? condition.monthlySaving * 2 : 100;

  // RES-13: 이벤트·목표 수정 → 입력 화면(W05·W06)으로, 지금 조건을 채운 채로 이동
  const goEdit = (step: EditRequest["step"]) => {
    const request: EditRequest = {
      condition,
      base: working.baseScenarioId
        ? { id: working.baseScenarioId, name: working.baseScenarioName ?? condition.name }
        : undefined,
      step,
    };
    navigate("/futures/new", { state: { edit: request } });
  };

  // RES-02: AI 대화·슬라이더로 만든 버전(V2~)이 있으면 사라진다고 한 번 더 확인
  const requestEdit = (step: EditRequest["step"]) => {
    if (working.versions.length > 1) setPendingEditStep(step);
    else goEdit(step);
  };

  const goalName = goal?.name || "내 목표"; // 이름을 비우면 '내 목표' (정책표 2장)
  let headline: string;
  if (goal && summary.shortfall !== undefined) {
    headline =
      summary.shortfall > 0
        ? `${goalName}까지 ${formatMoney(summary.shortfall)} 부족해요`
        : summary.shortfall === 0
          ? `${goalName} 목표를 딱 맞게 달성해요`
          : `${goalName} 목표를 ${formatMoney(-summary.shortfall)} 넘겨요`;
  } else {
    headline = `지금처럼 모으면 ${periodLabel} 뒤 ${formatMoney(finalAsset)}이 돼요`;
  }

  return (
    <div className="page">
      <Header />
      <main className="future-result">
        <div className="future-result__top">
          <div className="future-result__breadcrumb">
            <Link to="/futures">내 미래</Link> / <strong>{condition.name}</strong>
            <span className="scenario-card__badge">{hasGoal ? "목표 o" : "목표 x"}</span>
          </div>
          <div className="future-result__top-actions">
            {/* [RES-09] 끄면 같은 계획을 목표 없는 그래프로 봄 (목표 값은 그대로). 목표가 아예 없으면 못 켬 */}
            <button
              type="button"
              role="switch"
              className="goal-switch"
              aria-checked={hasGoal}
              disabled={!condition.goal}
              onClick={() => {
                setViewMonths(null);
                setWorking(setGoalVisible(working, !hasGoal));
              }}
            >
              목표 표시
              <span className="goal-switch__track" aria-hidden="true" />
            </button>
            <button type="button" className="future-result__edit" onClick={() => requestEdit(1)}>
              입력 수정
            </button>
            {/* W10 저장 화면으로 이동. 저장할 버전은 getSaveTarget()으로 W10이 직접 읽음 */}
            <button type="button" className="button--primary" onClick={() => navigate("/save")}>
              상황 저장하기
            </button>
          </div>
        </div>

        <section className="future-result__main">
          {goal ? (
            <div className="future-result__goal-tag">
              {goalName}
              {goal.deadline && ` · ${monthText(goal.deadline)}까지`}
            </div>
          ) : (
            <div className="future-result__goal-tag future-result__goal-tag--period">
              {periodLabel} 뒤 · {monthText(addMonths(condition.startMonth, months))}
            </div>
          )}

          <h1>{headline}</h1>

          <div className="future-result__stats">
            {hasGoal && goal ? (
              <>
                <StatCard label={`${condition.periodMonths}개월 뒤 예상 자산`} value={formatMoney(finalAsset)} />
                <StatCard label="목표 금액" value={formatMoney(goal.amount)} />
                <StatCard label="목표 달성률" value={summary.achievementRate !== undefined ? `${summary.achievementRate}%` : "—"} />
                <StatCard
                  label="매달 더 모으면 도달"
                  value={summary.extraSavingNeeded !== undefined ? `약 ${formatMoney(summary.extraSavingNeeded)}` : "—"}
                />
              </>
            ) : (
              <>
                <StatCard label="지금보다" value={formatSignedMoney(diffFromNow)} tone={moneyTone(diffFromNow)} />
                <StatCard
                  label={`월 ${formatMoney(condition.monthlySaving)} × ${months}회`}
                  value={formatSignedMoney(savedTotal)}
                />
                <StatCard label="이벤트 합계" value={formatSignedMoney(eventTotal)} tone={moneyTone(eventTotal)} />
                <StatCard
                  label="1년 뒤 / 5년 뒤"
                  value={`${fiveYears[12].toLocaleString("ko-KR")} / ${formatMoney(fiveYears[60])}`}
                />
              </>
            )}
          </div>

          {/* [RES-16] 최신이 아닌 버전(V1 포함)을 보는 중이면 안내 + 최신으로 (CodeRabbit 리뷰 반영)
              비교선 안내는 V1이 아닐 때만 (V1을 볼 땐 비교선이 없으니까) */}
          {viewing.no !== latest.no && (
            <div className="future-result__version-banner">
              V{viewing.no} 보는 중 · 최신은 V{latest.no}
              {!isViewingBase && " · 기존 플랜(V1) 선과 함께 비교 중"}
              <button type="button" onClick={() => viewVersion(latest.no)}>
                최신(V{latest.no})으로
              </button>
            </div>
          )}

          {/* [CHT-05·06] 버전 칩: 누르면 그 버전이 그래프에 표시됨 */}
          {working.versions.length > 1 && (
            <div className="future-result__versions" role="group" aria-label="버전 선택">
              {working.versions.map((v) => (
                <span
                  key={v.no}
                  className={`future-result__version${v.no === viewing.no ? " future-result__version--active" : ""}`}
                >
                  <button type="button" aria-pressed={v.no === viewing.no} onClick={() => viewVersion(v.no)}>
                    V{v.no} {v.title}
                  </button>
                  {/* V1은 비교 기준이라 못 지움 */}
                  {v.no !== base.no && (
                    <button
                      type="button"
                      className="future-result__version-delete"
                      aria-label={`V${v.no} ${v.title} 삭제`}
                      onClick={() => deleteVersion(v.no)}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {/* V1에서는 슬라이더만 움직여도 새 버전이 생기니까 V2~를 볼 때만 */}
              {!isViewingBase && (
                <button type="button" className="future-result__version-add" onClick={copyVersion}>
                  + 버전 추가
                </button>
              )}
            </div>
          )}

          {/* [RES-15] 자산이 0 아래로 내려가면 첫 달과 금액을 경고 */}
          {minusIndex >= 0 && (
            <p className="future-result__warning" role="alert">
              {monthText(addMonths(condition.startMonth, minusIndex))}에 자산이 {formatMoney(series[minusIndex])}이 돼요.
              지출 시점을 확인해 보세요.
            </p>
          )}

          {/* [RES-10] 기간 전환 (목표 없을 때만). 그래프와 핵심 숫자가 같이 바뀜 */}
          {!hasGoal && (
            <div className="future-result__periods" role="group" aria-label="기간 선택">
              {periodOptions.map((m) => (
                <button key={m} type="button" aria-pressed={m === months} onClick={() => setViewMonths(m)}>
                  {periodText(m)}
                </button>
              ))}
            </div>
          )}

          <AssetChart
            series={series}
            startMonth={condition.startMonth}
            goal={goal}
            height={320}
            detailed
            events={condition.events}
            seriesName={isViewingBase ? undefined : `V${viewing.no} ${viewing.title}`}
            baseSeries={isViewingBase ? undefined : seriesFor(base.condition)}
            previewSeries={previewSeries}
          />

          {hiddenEvents > 0 && (
            <p className="future-result__note">이벤트 {hiddenEvents}개는 이 기간 밖이라 계산에서 뺐어요.</p>
          )}
          {/* [COM-05] 모든 결과 화면에 항상 표시 */}
          <p className="future-result__note">이자·세금 미반영 · 가정 기반 시뮬레이션이에요.</p>

          {/* [RES-11] 월 저축 슬라이더: 움직이는 중에는 점선 미리보기, 손을 떼면 새 버전으로 결과 갱신 */}
          <div className="future-result__saving">
            <label htmlFor="saving-slider">매달 저축액</label>
            <input
              id="saving-slider"
              type="range"
              min={0}
              max={sliderMax}
              step={1}
              value={draftSaving ?? condition.monthlySaving}
              onChange={(e) => setDraftSaving(Number(e.target.value))}
              onPointerUp={commitSaving}
              // 키보드(←→)는 누를 때마다 버전이 생기지 않게, Enter나 칸을 벗어날 때(blur) 확정
              onKeyUp={(e) => {
                if (e.key === "Enter") commitSaving();
              }}
              onBlur={commitSaving}
              aria-valuetext={`${(draftSaving ?? condition.monthlySaving).toLocaleString()}만원`}
            />
            <span>{(draftSaving ?? condition.monthlySaving).toLocaleString()}만원</span>
            <small>0 ~ {formatMoney(sliderMax)} · 움직이면 점선으로 보이고, 손을 떼면 {isViewingBase ? "새 버전이 생겨요" : `V${viewing.no} 버전이 바뀌어요`}</small>
          </div>

          <div className="future-result__actions">
            <button type="button">조건에 맞는 예·적금 보기 (정보 제공)</button>
            <button type="button" onClick={() => requestEdit(2)}>
              이벤트·목표 수정
            </button>
            {!condition.goal && (
              <button type="button" onClick={() => requestEdit(3)}>
                + 목표 추가하기
              </button>
            )}
            <button type="button" onClick={() => setShowAIPanel((v) => !v)}>
              AI에게 물어보기
            </button>
          </div>
        </section>

        {showAIPanel && <AIChatPanel onClose={() => setShowAIPanel(false)} />}
      </main>

      {pendingEditStep && (
        <ConfirmModal
          title="입력을 수정할까요?"
          description="수정하면 AI 대화나 슬라이더로 만든 버전은 사라지고, 지금 보고 있는 버전을 기준으로 다시 시작해요."
          confirmLabel="수정하기"
          onConfirm={() => goEdit(pendingEditStep)}
          onCancel={() => setPendingEditStep(null)}
        />
      )}
    </div>
  );
}

function StatCard({ label, value, tone = "flat" }: { label: string; value: string; tone?: MoneyTone }) {
  return (
    <div className="stat-card">
      <span className="stat-card__label">{label}</span>
      <strong className={`stat-card__value stat-card__value--${tone}`}>{value}</strong>
    </div>
  );
}
