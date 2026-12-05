"use client";

/**
 * Interactive 5-Tab A2UI v1.0 Agricultural Dispatch Workbench (`DispatchWorkbench.tsx`).
 *
 * Combines:
 * 1. Mode 1 Deterministic Fast Path (`fetchSurface` + `<50ms` `sendAction` patches)
 * 2. Mode 2 Natural-Language SSE Bar (`streamAgentPrompt` -> `/api/agent/a2ui`)
 * 3. Declarative WebMCP `<form toolname="simulate_agri_dispatch_roi" ...>` +
 *    Imperative `registerWorkforceWebMcpTools` (`document.modelContext ?? navigator.modelContext`)
 * 4. Triple-Layer NFKC Zero-PII pre-flight guard + FY2026 Minimum Wage statutory lock
 * 5. Zone 1 Isolated `LeadCaptureDrawer` (disabled automatically when `minWageViolation === true`)
 */

import {
  ALL_47_PREFECTURES,
  detectPiiInText,
  evaluateMinWageCompliance,
  FY2026_SUBSIDY_DISCLAIMER,
  getPrefectureMinWage2026,
  registerWorkforceWebMcpTools,
  ROSHI_KYOTEI_NOTICE,
  WORKFORCE_EXPERIENCE_PRESETS,
  WORKFORCE_PRESET_LIST,
  WorkforceA2uiClient,
  WorkforceA2uiHttpError,
  ZeroPiiViolationError,
  type A2uiWireMessage,
  type ActionPayload,
  type WorkforcePresetId,
} from "@sugukuru/workforce-a2ui-core";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LeadCaptureDrawer } from "./LeadCaptureDrawer";
import { WorkforceA2uiRenderer } from "./WorkforceA2uiRenderer";

const CROP_PRESET_OPTIONS = [
  { label: "施設園芸・トマト", crops: ["施設園芸", "トマト"] },
  { label: "冬春ピーマン・きゅうり", crops: ["ピーマン", "きゅうり"] },
  { label: "露地野菜・レタス", crops: ["露地野菜", "レタス"] },
  { label: "高原野菜・キャベツ", crops: ["高原野菜", "キャベツ"] },
  { label: "さつまいも・根菜", crops: ["さつまいも", "露地野菜"] },
  { label: "果樹・かんきつ・いちご", crops: ["果樹", "いちご"] },
  { label: "酪農・畜産（通年稼働）", crops: ["酪農", "畜産"] },
] as const;

const SAMPLE_EMPLOYER_PROMPTS = [
  "宮崎で冬ピーマン4名を3月から確保できる？補助金と単価も知りたい",
  "熊本で施設トマト時給1,200円・待機10日の農家ROIと推奨請求単価を試算して",
  "九州の冬野菜と茨城・長野の夏レタスを繋ぐ12ヶ月季節リレー派遣を最適化したい",
] as const;

function extractEconomicsSummaryFromMessages(messages: A2uiWireMessage[]): {
  recommendedBillingRateYen?: number;
  hourlyRateYen?: number;
  recommendedTrack?: string;
} {
  const out: {
    recommendedBillingRateYen?: number;
    hourlyRateYen?: number;
    recommendedTrack?: string;
  } = {};

  for (const msg of messages) {
    const updateDm = msg.updateDataModel as
      | { value?: Record<string, unknown> }
      | undefined;
    const val = updateDm?.value;
    if (!val || typeof val !== "object") continue;

    const result = val.result as Record<string, unknown> | undefined;
    const inputs = val.inputs as Record<string, unknown> | undefined;

    if (typeof result?.recommendedBillingRateYen === "number") {
      out.recommendedBillingRateYen = result.recommendedBillingRateYen;
    }
    if (typeof inputs?.hourlyRateYen === "number") {
      out.hourlyRateYen = inputs.hourlyRateYen;
    } else if (typeof result?.hourlyRateYen === "number") {
      out.hourlyRateYen = result.hourlyRateYen;
    }
    if (typeof result?.recommendedTrack === "string") {
      out.recommendedTrack = result.recommendedTrack;
    }
  }
  return out;
}

export function DispatchWorkbench(): React.JSX.Element {
  const clientRef = useRef<WorkforceA2uiClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = new WorkforceA2uiClient({ baseUrl: "" });
  }
  const requestGenRef = useRef<number>(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Active Mode & Tab State
  const [activePresetId, setActivePresetId] = useState<WorkforcePresetId>("pricing_roi");
  const [modeLabel, setModeLabel] = useState<"mode1" | "mode2">("mode1");

  // Shared Agricultural Employer Parameters
  const [prefecture, setPrefecture] = useState<string>("熊本県");
  const [hourlyRateYen, setHourlyRateYen] = useState<number>(1200);
  const [headcount, setHeadcount] = useState<number>(4);
  const [standbyDays, setStandbyDays] = useState<number>(12);
  const [cropIndex, setCropIndex] = useState<number>(0);
  const [track, setTrack] = useState<"all" | "lombok_lpk" | "domestic_transfer" | "internal_relay">("all");
  const [targetStartDate, setTargetStartDate] = useState<string>("2027-10-01");

  // Surface Rendering & Telemetry State
  const [resetGeneration, setResetGeneration] = useState<number>(1);
  const [messageBatches, setMessageBatches] = useState<A2uiWireMessage[][]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [webMcpRegistered, setWebMcpRegistered] = useState<boolean>(false);

  // Derived Snapshot Metrics from MCP DataModel
  const [recommendedBillingRateYen, setRecommendedBillingRateYen] = useState<number | undefined>(
    undefined,
  );
  const [recommendedTrack, setRecommendedTrack] = useState<string>("lombok_lpk");

  // Mode 2 Natural-Language Prompt State
  const [agentPrompt, setAgentPrompt] = useState<string>("");
  const [isStreamingPrompt, setIsStreamingPrompt] = useState<boolean>(false);

  // Zone 1 Lead Drawer State
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);

  const activePreset = WORKFORCE_EXPERIENCE_PRESETS[activePresetId];
  const selectedCropOption = CROP_PRESET_OPTIONS[cropIndex] ?? CROP_PRESET_OPTIONS[0];
  const minWage2026Yen = useMemo(
    () => getPrefectureMinWage2026(prefecture) ?? 1177,
    [prefecture],
  );
  const minWageEval = useMemo(
    () => evaluateMinWageCompliance(hourlyRateYen, minWage2026Yen),
    [hourlyRateYen, minWage2026Yen],
  );
  const promptPiiDetection = useMemo(
    () => (agentPrompt.trim() ? detectPiiInText(agentPrompt) : { detected: false }),
    [agentPrompt],
  );

  const buildPresetArguments = useCallback(
    (
      presetId: WorkforcePresetId,
      overrides?: Partial<{
        prefecture: string;
        hourlyRateYen: number;
        headcount: number;
        standbyDays: number;
        cropTypes: readonly string[];
        track: string;
        targetStartDate: string;
      }>,
    ): Record<string, unknown> => {
      const p = overrides?.prefecture ?? prefecture;
      const hr = overrides?.hourlyRateYen ?? hourlyRateYen;
      const hc = overrides?.headcount ?? headcount;
      const sb = overrides?.standbyDays ?? standbyDays;
      const crops = [...(overrides?.cropTypes ?? selectedCropOption.crops)];
      const tr = overrides?.track ?? track;
      const dt = overrides?.targetStartDate ?? targetStartDate;

      switch (presetId) {
        case "pricing_roi":
          return {
            ...WORKFORCE_EXPERIENCE_PRESETS.pricing_roi.defaultArguments,
            prefecture: p,
            cropTypes: crops,
            hourlyRateYen: hr,
            expectedAnnualStandbyDays: sb,
          };
        case "agri_crisis_map":
          return {
            industry: "農業",
          };
        case "seasonal_relay":
          return {
            ...WORKFORCE_EXPERIENCE_PRESETS.seasonal_relay.defaultArguments,
            standbyHeadcount: hc,
            avgHourlyRateYen: hr,
          };
        case "harvest_leadtime":
          return {
            ...WORKFORCE_EXPERIENCE_PRESETS.harvest_leadtime.defaultArguments,
            prefecture: p,
            requestedCount: hc,
            track: tr,
            targetStartDate: dt,
          };
        case "fy2026_subsidies":
          return {
            prefecture: p,
            industry: "農業",
            includeClosedSubsidies: false,
          };
      }
    },
    [prefecture, hourlyRateYen, headcount, standbyDays, selectedCropOption, track, targetStartDate],
  );

  const syncDerivedSnapshot = useCallback((messages: A2uiWireMessage[]) => {
    const summary = extractEconomicsSummaryFromMessages(messages);
    if (summary.recommendedBillingRateYen !== undefined) {
      setRecommendedBillingRateYen(summary.recommendedBillingRateYen);
    }
    if (summary.hourlyRateYen !== undefined && Number.isFinite(summary.hourlyRateYen)) {
      setHourlyRateYen(summary.hourlyRateYen);
    }
    if (summary.recommendedTrack) {
      setRecommendedTrack(summary.recommendedTrack);
    }
  }, []);

  const loadPresetSurface = useCallback(
    async (
      presetId: WorkforcePresetId,
      customArgs?: Record<string, unknown>,
    ) => {
      const client = clientRef.current;
      if (!client) return;

      client.abortAll();
      const gen = ++requestGenRef.current;

      const preset = WORKFORCE_EXPERIENCE_PRESETS[presetId];
      const args = customArgs ?? buildPresetArguments(presetId);

      setIsStreamingPrompt(false);
      setIsLoading(true);
      setErrorBanner(null);
      setModeLabel("mode1");
      const started = performance.now();

      try {
        const msgs = await client.fetchSurface(preset.toolName, args, {
          surfaceId: preset.surfaceId,
          concurrencyKey: "workbench-surface",
        });
        if (gen !== requestGenRef.current) return;
        if (msgs.length > 0) {
          setLastLatencyMs(Math.round(performance.now() - started));
          syncDerivedSnapshot(msgs);
          setResetGeneration((g) => g + 1);
          setMessageBatches([msgs]);
        }
      } catch (err) {
        if (gen !== requestGenRef.current) return;
        if (err instanceof ZeroPiiViolationError) {
          setErrorBanner(`【個人情報検知ブロック】${err.message}`);
        } else if (err instanceof WorkforceA2uiHttpError) {
          setErrorBanner(`サーバーエラー (HTTP ${err.status}): ${err.message}`);
        } else {
          setErrorBanner("サーフェス取得中に通信エラーが発生しました。");
        }
      } finally {
        if (gen === requestGenRef.current) {
          setIsLoading(false);
        }
      }
    },
    [buildPresetArguments, syncDerivedSnapshot],
  );

  // Register Imperative WebMCP tools on mount (excluding the declarative form's tool name to prevent collision)
  // + load initial Tab 1 surface
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;

    const registration = registerWorkforceWebMcpTools({
      client,
      excludeToolNames: ["simulate_agri_dispatch_roi"],
      onSurfaceMessages: (messages, meta) => {
        if (messages.length > 0) {
          requestGenRef.current++;
          syncDerivedSnapshot(messages);
          setResetGeneration((g) => g + 1);
          setMessageBatches([messages]);
          setIsLoading(false);
          setIsStreamingPrompt(false);
          const matchedPreset = WORKFORCE_PRESET_LIST.find(
            (p) => p.toolName === meta.mcpToolName,
          );
          if (matchedPreset) {
            setActivePresetId(matchedPreset.id);
          }
        }
      },
    });
    setWebMcpRegistered(registration.registered);

    void loadPresetSurface("pricing_roi");

    return () => {
      requestGenRef.current++;
      registration.dispose();
      client.abortAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dispatch <50ms incremental action patch to `/api/a2ui/action`
  const dispatchActionPatch = useCallback(
    async (
      actionName: string,
      surfaceId: string,
      context: Record<string, unknown>,
      sourceComponentId = "workbench-control",
    ) => {
      const client = clientRef.current;
      if (!client) return;

      const gen = requestGenRef.current;
      setErrorBanner(null);
      const started = performance.now();
      try {
        const patchMsgs = await client.sendAction(
          {
            version: "1.0",
            action: {
              name: actionName,
              surfaceId,
              sourceComponentId,
              context,
            },
          },
          { concurrencyKey: "workbench-action" },
        );
        if (gen !== requestGenRef.current) return;
        if (patchMsgs.length > 0) {
          setLastLatencyMs(Math.round(performance.now() - started));
          syncDerivedSnapshot(patchMsgs);
          setMessageBatches((prev) => [...prev, patchMsgs]);
        }
      } catch (err) {
        if (gen !== requestGenRef.current) return;
        if (err instanceof ZeroPiiViolationError) {
          setErrorBanner(`【個人情報検知ブロック】${err.message}`);
        } else if (err instanceof WorkforceA2uiHttpError) {
          setErrorBanner(`アクション更新エラー (HTTP ${err.status}): ${err.message}`);
        }
      }
    },
    [syncDerivedSnapshot],
  );

  // Callback invoked when user clicks an interactive Button inside <A2uiSurface>
  const handleSurfaceAction = useCallback(
    async (payload: ActionPayload) => {
      const client = clientRef.current;
      if (!client) return;
      const gen = requestGenRef.current;
      setErrorBanner(null);
      const started = performance.now();
      try {
        const patchMsgs = await client.sendAction(payload, {
          concurrencyKey: "surface-inline-action",
        });
        if (gen !== requestGenRef.current) return;
        if (patchMsgs.length > 0) {
          setLastLatencyMs(Math.round(performance.now() - started));
          syncDerivedSnapshot(patchMsgs);
          setMessageBatches((prev) => [...prev, patchMsgs]);
        }
      } catch (err) {
        if (gen !== requestGenRef.current) return;
        if (err instanceof ZeroPiiViolationError) {
          setErrorBanner(`【個人情報検知ブロック】${err.message}`);
        } else if (err instanceof WorkforceA2uiHttpError) {
          setErrorBanner(`サーフェス操作エラー (HTTP ${err.status})`);
        }
      }
    },
    [syncDerivedSnapshot],
  );

  const handleTabSelect = (presetId: WorkforcePresetId) => {
    setActivePresetId(presetId);
    const args = buildPresetArguments(presetId);
    void loadPresetSurface(presetId, args);
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = WORKFORCE_PRESET_LIST.length;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % count;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = count - 1;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      const targetPreset = WORKFORCE_PRESET_LIST[nextIndex];
      if (targetPreset) {
        tabRefs.current[nextIndex]?.focus();
        handleTabSelect(targetPreset.id);
      }
    }
  };

  const handleAutoFixMinWage = () => {
    const fixedWage = minWageEval.recommendedAutoFixYen;
    setHourlyRateYen(fixedWage);
    if (modeLabel === "mode1" && activePresetId === "pricing_roi") {
      void dispatchActionPatch(
        "auto_fix_min_wage",
        activePreset.surfaceId,
        {
          prefecture,
          minWage2026Yen,
          hourlyRateYen: fixedWage,
          cropTypes: [...selectedCropOption.crops],
          targetNetMarginRate: 0.18,
          expectedAnnualStandbyDays: standbyDays,
        },
        "sidebar-auto-fix-btn",
      );
    } else {
      setActivePresetId("pricing_roi");
      void loadPresetSurface(
        "pricing_roi",
        buildPresetArguments("pricing_roi", { hourlyRateYen: fixedWage }),
      );
    }
  };

  const handleRecalculateFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (modeLabel === "mode1") {
      const args = buildPresetArguments(activePresetId);
      if (
        activePreset.defaultActionName === "recalculate_economics" ||
        activePreset.defaultActionName === "optimize_relay" ||
        activePreset.defaultActionName === "plan_leadtime"
      ) {
        void dispatchActionPatch(
          activePreset.defaultActionName,
          activePreset.surfaceId,
          args,
          "mode1-form-submit",
        );
        return;
      }
      void loadPresetSurface(activePresetId, args);
    } else {
      void loadPresetSurface(activePresetId);
    }
  };

  const runAgentSseStream = async (promptText: string) => {
    const client = clientRef.current;
    const trimmed = promptText.trim();
    if (!client || !trimmed) return;

    const pii = detectPiiInText(trimmed);
    if (pii.detected) {
      setErrorBanner(
        `【Zero-PII Airlock】個人情報（${pii.pattern}）が検出されたため送信をブロックしました。法人名・個人名・電話番号・メールアドレスを含めずに入力してください。`,
      );
      return;
    }

    client.abortAll();
    const gen = ++requestGenRef.current;

    setErrorBanner(null);
    setIsStreamingPrompt(true);
    setIsLoading(true);
    setModeLabel("mode2");
    setResetGeneration((g) => g + 1);
    setMessageBatches([]);

    const started = performance.now();
    try {
      await client.streamAgentPrompt(
        trimmed,
        (batch) => {
          if (gen !== requestGenRef.current) return;
          if (batch.length > 0) {
            syncDerivedSnapshot(batch);
            setMessageBatches((prev) => [...prev, batch]);
          }
        },
        {
          prefecture,
          context: { prefecture, hourlyRateYen },
          concurrencyKey: "agent-sse",
        },
      );
      if (gen === requestGenRef.current) {
        setLastLatencyMs(Math.round(performance.now() - started));
      }
    } catch (err) {
      if (gen !== requestGenRef.current) return;
      if (err instanceof ZeroPiiViolationError) {
        setErrorBanner(`【個人情報検知ブロック】${err.message}`);
      } else if (err instanceof WorkforceA2uiHttpError) {
        if (err.status === 429) {
          setErrorBanner(
            "自然言語ストリームの利用上限（60秒あたり12回）に達しました。少し待ってから再度お試しください（Mode 1タブ操作は引き続き即時利用可能です）。",
          );
        } else {
          setErrorBanner(`AI構成エラー (HTTP ${err.status}): ${err.message}`);
        }
      } else {
        setErrorBanner("自然言語サーフェス生成中に通信エラーが発生しました。");
      }
    } finally {
      if (gen === requestGenRef.current) {
        setIsStreamingPrompt(false);
        setIsLoading(false);
      }
    }
  };

  const handleAgentFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void runAgentSseStream(agentPrompt);
  };

  return (
    <div className="workbench-shell" id="simulator">
      {/* Top Telemetry & Governance Bar */}
      <div className="workbench-topbar">
        <div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
            <span className="lp-badge-pill">A2UI v1.0 Live Surface</span>
            <span className="lp-badge-pill lp-badge-amber">
              Zero-PII NFKC Airlock 有効
            </span>
            <span className="lp-badge-pill">
              {webMcpRegistered ? "WebMCP Agent Bridge 接続中" : "WebMCP Declarative Form 対応"}
            </span>
            {lastLatencyMs !== null ? (
              <span style={{ fontSize: "0.75rem", color: "#475569", fontWeight: 600 }}>
                応答速度: {lastLatencyMs}ms ({modeLabel === "mode1" ? "Mode 1 決定論計算" : "Mode 2 並列SSE"})
              </span>
            ) : null}
          </div>
          <p style={{ margin: "0.3rem 0 0", fontSize: "0.82rem", color: "#475569" }}>
            個人情報（氏名・電話番号・メール・マイナンバー・在留カード番号等）は入力不要です。全数値は政府公開統計および法定式から決定論算出されます。
          </p>
        </div>

        <button
          type="button"
          className="btn-amber"
          disabled={minWageEval.minWageViolation}
          onClick={() => setIsDrawerOpen(true)}
          title={
            minWageEval.minWageViolation
              ? "令和8年度最低賃金未満のため相談フォームはロックされています"
              : "現在の試算スナップショットを添付して個別相談へ進む"
          }
        >
          {minWageEval.minWageViolation
            ? "最賃違反リスクあり（相談ロック中）"
            : "この試算結果で無料見積・受入相談"}
        </button>
      </div>

      {/* Mode 2 Natural-Language SSE Streaming Bar */}
      <div className="agent-sse-bar">
        <form onSubmit={handleAgentFormSubmit} aria-label="自然言語A2UI構成バー">
          <label
            htmlFor="agent-nl-prompt"
            style={{
              display: "block",
              fontSize: "0.82rem",
              fontWeight: 700,
              color: "#14532d",
              marginBottom: "0.4rem",
            }}
          >
            AIエージェント自然言語シミュレーター（Mode 2 SSEストリーミング — 複数ツール同時構成）
          </label>
          <div className="agent-sse-input-row">
            <input
              id="agent-nl-prompt"
              type="text"
              className="agent-sse-input"
              maxLength={2000}
              placeholder="例: 宮崎で冬ピーマン4名を3月から確保できる？補助金と単価も知りたい"
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
            />
            <button
              type="submit"
              className="btn-primary"
              disabled={isStreamingPrompt || promptPiiDetection.detected || !agentPrompt.trim()}
            >
              {isStreamingPrompt ? "A2UI生成中…" : "AIで画面構成"}
            </button>
          </div>
        </form>

        {promptPiiDetection.detected ? (
          <div className="compliance-box violation" style={{ marginTop: "0.6rem" }} role="alert">
            【個人情報入力ガード】入力欄に個人情報パターン（{promptPiiDetection.pattern}
            ）が含まれています。電話番号やメールアドレス等を削除してください。
          </div>
        ) : null}

        <div className="sample-chip-row" aria-label="質問サンプル">
          {SAMPLE_EMPLOYER_PROMPTS.map((sample) => (
            <button
              key={sample}
              type="button"
              className="sample-chip"
              onClick={() => {
                setAgentPrompt(sample);
                void runAgentSseStream(sample);
              }}
            >
              {sample}
            </button>
          ))}
        </div>
      </div>

      {/* 5 Curated Agricultural Dispatch Experience Tabs */}
      <div className="preset-tabs" role="tablist" aria-label="農業派遣インテリジェンス 5つの分析タブ">
        {WORKFORCE_PRESET_LIST.map((preset, index) => {
          const isSelected = modeLabel === "mode1" && activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              id={`preset-tab-${preset.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls="workbench-tabpanel"
              tabIndex={isSelected || (modeLabel === "mode2" && index === 0) ? 0 : -1}
              className="preset-tab-btn"
              onClick={() => handleTabSelect(preset.id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
            >
              <span className="preset-tab-title">
                {index + 1}. {preset.titleJa}
              </span>
              <span className="preset-tab-badge">{preset.badgeJa}</span>
            </button>
          );
        })}
      </div>

      {errorBanner ? (
        <div
          className="compliance-box violation"
          style={{ margin: "1rem 1.5rem 0" }}
          role="alert"
        >
          {errorBanner}
        </div>
      ) : null}

      {/* Split Body: Declarative WebMCP Controls + Genuine @a2ui/react Surface */}
      <div className="workbench-body">
        <aside className="controls-sidebar" aria-label="シミュレーション条件コントロール">
          <form
            toolname="simulate_agri_dispatch_roi"
            tooldescription="特定技能「農業」派遣の月次収支・推奨請求単価 B*・派遣法第23条第5項マージン率・労基法第26条休業手当・令和8年度（FY2026）地域別最低賃金適合性・農家ROIを試算します（個人情報入力厳禁）。"
            onSubmit={handleRecalculateFormSubmit}
            style={{ display: "flex", flexDirection: "column", gap: "0.95rem" }}
          >
            <div>
              <strong style={{ fontSize: "0.9rem", color: "#14532d" }}>
                即時パラメータ調整（Mode 1）
              </strong>
              <p style={{ margin: "0.2rem 0 0", fontSize: "0.75rem", color: "#64748b" }}>
                スライダー変更で 50ms 以内に A2UI DataModel パッチを反映します。
              </p>
            </div>

            {/* Prefecture Selector */}
            <div className="control-group">
              <label htmlFor="ctrl-prefecture">
                <span>配属都道府県</span>
                <span style={{ color: "#14532d" }}>
                  FY2026最賃 {minWage2026Yen.toLocaleString("ja-JP")}円
                </span>
              </label>
              <select
                id="ctrl-prefecture"
                name="prefecture"
                toolparamtitle="都道府県"
                toolparamdescription="配属先の都道府県名（例: 熊本県, 宮崎県, 茨城県, 北海道）"
                className="control-select"
                value={prefecture}
                onChange={(e) => {
                  const nextPref = e.target.value;
                  setPrefecture(nextPref);
                  if (modeLabel === "mode1") {
                    const nextArgs = buildPresetArguments(activePresetId, {
                      prefecture: nextPref,
                    });
                    if (activePresetId === "pricing_roi") {
                      void dispatchActionPatch(
                        "recalculate_economics",
                        activePreset.surfaceId,
                        nextArgs,
                        "ctrl-prefecture",
                      );
                    } else {
                      void loadPresetSurface(activePresetId, nextArgs);
                    }
                  }
                }}
              >
                {ALL_47_PREFECTURES.map((pref) => {
                  const mw = getPrefectureMinWage2026(pref) ?? 1177;
                  return (
                    <option key={pref} value={pref}>
                      {pref}（最賃 {mw.toLocaleString("ja-JP")}円）
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Hourly Wage Slider + Instant FY2026 Min Wage Check */}
            <div className="control-group">
              <label htmlFor="ctrl-hourly-rate">
                <span>派遣スタッフ時給</span>
                <strong>{hourlyRateYen.toLocaleString("ja-JP")}円 / 時</strong>
              </label>
              <input
                id="ctrl-hourly-rate"
                name="hourlyRateYen"
                type="range"
                min={980}
                max={1800}
                step={1}
                toolparamtitle="スタッフ時給（円）"
                toolparamdescription="派遣スタッフの基本時給（円/時）。令和8年度地域別最低賃金との適合性を自動検証します。"
                className="control-slider"
                value={hourlyRateYen}
                onChange={(e) => {
                  const nextWage = Number(e.target.value);
                  setHourlyRateYen(nextWage);
                  if (modeLabel === "mode1" && activePresetId === "pricing_roi") {
                    void dispatchActionPatch(
                      "recalculate_economics",
                      activePreset.surfaceId,
                      buildPresetArguments("pricing_roi", { hourlyRateYen: nextWage }),
                      "ctrl-hourly-rate",
                    );
                  } else if (modeLabel === "mode1" && activePresetId === "seasonal_relay") {
                    void dispatchActionPatch(
                      "optimize_relay",
                      activePreset.surfaceId,
                      buildPresetArguments("seasonal_relay", { hourlyRateYen: nextWage }),
                      "ctrl-hourly-rate",
                    );
                  }
                }}
              />
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", color: "#64748b" }}>
                <span>980円</span>
                <span>全国加重平均 1,177円</span>
                <span>1,800円</span>
              </div>
            </div>

            {/* Instant FY2026 Minimum Wage Status Box */}
            <div
              className={`compliance-box ${minWageEval.minWageViolation ? "violation" : "ok"}`}
              role={minWageEval.minWageViolation ? "alert" : "status"}
            >
              <div>{minWageEval.statusLabel}</div>
              {minWageEval.minWageViolation ? (
                <button
                  type="button"
                  className="btn-primary"
                  style={{ marginTop: "0.55rem", width: "100%", padding: "0.5rem 0.75rem", fontSize: "0.8rem" }}
                  onClick={handleAutoFixMinWage}
                >
                  令和8年度最低賃金（{minWage2026Yen.toLocaleString("ja-JP")}円）へ自動補正
                </button>
              ) : null}
            </div>

            {/* Headcount Selector */}
            <div className="control-group">
              <label htmlFor="ctrl-headcount">
                <span>受入・リレー希望人数</span>
                <strong>{headcount}名</strong>
              </label>
              <input
                id="ctrl-headcount"
                name="requestedCount"
                type="range"
                min={1}
                max={30}
                step={1}
                toolparamtitle="受入・リレー希望人数"
                toolparamdescription="受入または季節リレーを希望する派遣スタッフ人数（1〜30名）"
                className="control-slider"
                value={headcount}
                onChange={(e) => {
                  const nextHc = Number(e.target.value);
                  setHeadcount(nextHc);
                  if (modeLabel === "mode1" && activePresetId === "seasonal_relay") {
                    void dispatchActionPatch(
                      "optimize_relay",
                      activePreset.surfaceId,
                      buildPresetArguments("seasonal_relay", { headcount: nextHc }),
                      "ctrl-headcount",
                    );
                  } else if (modeLabel === "mode1" && activePresetId === "harvest_leadtime") {
                    void dispatchActionPatch(
                      "plan_leadtime",
                      activePreset.surfaceId,
                      buildPresetArguments("harvest_leadtime", { headcount: nextHc }),
                      "ctrl-headcount",
                    );
                  }
                }}
              />
            </div>

            {/* Standby Days Slider */}
            <div className="control-group">
              <label htmlFor="ctrl-standby">
                <span>年間想定待機日数（端境期）</span>
                <strong>{standbyDays}日 / 年</strong>
              </label>
              <input
                id="ctrl-standby"
                name="expectedAnnualStandbyDays"
                type="range"
                min={0}
                max={90}
                step={1}
                toolparamtitle="年間想定待機日数"
                toolparamdescription="天候や端境期による年間想定待機日数（労基法第26条休業手当引当に影響）"
                className="control-slider"
                value={standbyDays}
                onChange={(e) => {
                  const nextSb = Number(e.target.value);
                  setStandbyDays(nextSb);
                  if (modeLabel === "mode1" && activePresetId === "pricing_roi") {
                    void dispatchActionPatch(
                      "recalculate_economics",
                      activePreset.surfaceId,
                      buildPresetArguments("pricing_roi", { standbyDays: nextSb }),
                      "ctrl-standby",
                    );
                  }
                }}
              />
            </div>

            {/* Crop / Track Selector */}
            <div className="control-group">
              <label htmlFor="ctrl-crop">主力作目・営農類型</label>
              <select
                id="ctrl-crop"
                name="cropPreset"
                toolparamtitle="主力作目・営農類型"
                toolparamdescription="対象となる主力作目プリセットのインデックス（0〜6）"
                className="control-select"
                value={cropIndex}
                onChange={(e) => {
                  const idx = Number(e.target.value);
                  setCropIndex(idx);
                  const chosen = CROP_PRESET_OPTIONS[idx] ?? CROP_PRESET_OPTIONS[0];
                  if (modeLabel === "mode1" && activePresetId === "pricing_roi") {
                    void dispatchActionPatch(
                      "recalculate_economics",
                      activePreset.surfaceId,
                      buildPresetArguments("pricing_roi", { cropTypes: chosen.crops }),
                      "ctrl-crop",
                    );
                  }
                }}
              >
                {CROP_PRESET_OPTIONS.map((opt, idx) => (
                  <option key={opt.label} value={idx}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="ctrl-track">調達トラック（逆算リードタイム用）</label>
              <select
                id="ctrl-track"
                name="track"
                toolparamtitle="調達トラック"
                toolparamdescription="逆算リードタイム計算対象の調達トラック（all / lombok_lpk / domestic_transfer / internal_relay）"
                className="control-select"
                value={track}
                onChange={(e) => {
                  const nextTrack = e.target.value as
                    | "all"
                    | "lombok_lpk"
                    | "domestic_transfer"
                    | "internal_relay";
                  setTrack(nextTrack);
                  if (modeLabel === "mode1" && activePresetId === "harvest_leadtime") {
                    void dispatchActionPatch(
                      "plan_leadtime",
                      activePreset.surfaceId,
                      buildPresetArguments("harvest_leadtime", { track: nextTrack }),
                      "ctrl-track",
                    );
                  }
                }}
              >
                <option value="all">全3トラック一括比較</option>
                <option value="lombok_lpk">ロンボクLPK新卒育成（165〜245日）</option>
                <option value="domestic_transfer">国内転籍（75〜95日・許可前就労禁止）</option>
                <option value="internal_relay">社内季節リレー（7〜14日・開始後14日届出）</option>
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="ctrl-target-date">希望稼働開始日</label>
              <input
                id="ctrl-target-date"
                name="targetStartDate"
                type="date"
                toolparamtitle="希望稼働開始日"
                toolparamdescription="収穫・稼働開始を希望する日付（YYYY-MM-DD）"
                className="control-input"
                value={targetStartDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setTargetStartDate(nextDate);
                  if (modeLabel === "mode1" && activePresetId === "harvest_leadtime" && nextDate) {
                    void dispatchActionPatch(
                      "plan_leadtime",
                      activePreset.surfaceId,
                      buildPresetArguments("harvest_leadtime", { targetStartDate: nextDate }),
                      "ctrl-target-date",
                    );
                  }
                }}
              />
            </div>

            <button type="submit" className="btn-primary" style={{ width: "100%" }}>
              現在の条件でサーフェスを再計算
            </button>

            <p style={{ margin: 0, fontSize: "0.72rem", color: "#64748b", lineHeight: 1.45 }}>
              {ROSHI_KYOTEI_NOTICE}
            </p>
          </form>
        </aside>

        {/* Right Stage: Live @a2ui/react Surface + Locked Statutory Subsidy Disclaimer */}
        <div
          id="workbench-tabpanel"
          role="tabpanel"
          aria-labelledby={modeLabel === "mode1" ? `preset-tab-${activePresetId}` : undefined}
          tabIndex={0}
          className="surface-stage"
        >
          {activePreset.requiresSubsidyDisclaimer || modeLabel === "mode2" ? (
            <div
              className="subsidy-lock-banner"
              style={{ marginBottom: "1rem" }}
              data-statutory-lock="shakai-hoken-romushi-act"
            >
              <strong>【社労士法・行政書士法 法令遵守ロック表示】</strong>
              <div style={{ marginTop: "0.2rem" }}>{FY2026_SUBSIDY_DISCLAIMER}</div>
            </div>
          ) : null}

          <WorkforceA2uiRenderer
            resetGeneration={resetGeneration}
            messageBatches={messageBatches}
            onAction={handleSurfaceAction}
            isLoading={isLoading}
          />
        </div>
      </div>

      <LeadCaptureDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        snapshot={{
          prefecture,
          hourlyRateYen,
          minWage2026Yen,
          minWageViolation: minWageEval.minWageViolation,
          headcount,
          recommendedTrack,
          recommendedBillingRateYen,
          cropTypes: [...selectedCropOption.crops],
        }}
        onAutoFixMinWage={handleAutoFixMinWage}
      />
    </div>
  );
}
