"use client";

/**
 * Genuine `@a2ui/react@0.17.0` Surface Host backed by `@sugukuru/workforce-a2ui-core`'s
 * v1.0 `MessageProcessor` (`createWorkforceA2uiRuntime` + `applyWorkforceMessages`).
 *
 * - Injects `@a2ui/react/styles` and Sugukuru emerald/amber theme variables on mount.
 * - Avoids SSR `customElements` evaluation by mounting `<A2uiSurface>` cleanly on the client.
 * - Applies `[updateDataModel]` patches in-place without remounting surfaces so `<50ms`
 *   slider/button actions update reactively with zero flicker.
 */

import { A2uiSurface, type ReactCatalogComponent } from "@a2ui/react";
import { injectStyles } from "@a2ui/react/styles";
import {
  applySugukuruTheme,
  createWorkforceA2uiRuntime,
  type A2uiWireMessage,
  type ActionPayload,
  type SurfaceModel,
  type WorkforceA2uiRuntime,
} from "@sugukuru/workforce-a2ui-core";
import React, { useEffect, useRef, useState } from "react";

export interface WorkforceA2uiRendererProps {
  /**
   * Monotonic generation counter incremented whenever switching tabs or starting a fresh
   * Mode 2 natural-language SSE stream so previous surfaces are cleared cleanly.
   */
  resetGeneration: number;
  /**
   * Ordered list of A2UI v1.0 wire message batches (`[createSurface, updateComponents, updateDataModel]`
   * followed by zero or more `[updateDataModel]` incremental patches).
   */
  messageBatches: A2uiWireMessage[][];
  /**
   * Invoked whenever an interactive A2UI component (`Button`, etc.) inside `<A2uiSurface>`
   * dispatches an A2UI v1.0 action (`recalculate_economics`, `auto_fix_min_wage`, `optimize_relay`, `plan_leadtime`, `refresh_tool`).
   */
  onAction?: (payload: ActionPayload) => void;
  /**
   * Whether the parent workbench is currently fetching or streaming messages.
   */
  isLoading?: boolean;
}

export function WorkforceA2uiRenderer({
  resetGeneration,
  messageBatches,
  onAction,
  isLoading = false,
}: WorkforceA2uiRendererProps): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<WorkforceA2uiRuntime | null>(null);
  const onActionRef = useRef(onAction);
  const appliedGenerationRef = useRef<number>(-1);
  const appliedBatchCountRef = useRef<number>(0);

  const [isClientMounted, setIsClientMounted] = useState(false);
  const [surfaces, setSurfaces] = useState<SurfaceModel<ReactCatalogComponent>[]>([]);
  const [renderError, setRenderError] = useState<string | null>(null);

  onActionRef.current = onAction;

  // One-time browser initialization of @a2ui/react styles + v1.0 MessageProcessor
  // Resets applied generation/batch refs in both setup and cleanup so React 19 StrictMode
  // double-invocation never leaves the freshly created MessageProcessor blank.
  useEffect(() => {
    appliedGenerationRef.current = -1;
    appliedBatchCountRef.current = 0;

    try {
      injectStyles();
    } catch {
      // Safe fallback in non-DOM test environments
    }

    if (hostRef.current) {
      applySugukuruTheme(hostRef.current, "light");
    }

    const runtime = createWorkforceA2uiRuntime({
      onAction: (payload) => {
        onActionRef.current?.(payload);
      },
      targetRoot: typeof document !== "undefined" ? document : null,
    });
    runtimeRef.current = runtime;
    setIsClientMounted(true);

    return () => {
      runtime.dispose();
      runtimeRef.current = null;
      appliedGenerationRef.current = -1;
      appliedBatchCountRef.current = 0;
    };
  }, []);

  // Incrementally apply new A2UI v1.0 message batches into MessageProcessor
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!isClientMounted || !runtime) return;

    const blurFocusedHostChild = () => {
      if (
        typeof document !== "undefined" &&
        document.activeElement instanceof HTMLElement &&
        hostRef.current?.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
    };

    if (appliedGenerationRef.current !== resetGeneration) {
      blurFocusedHostChild();
      runtime.clearSurfaces();
      appliedGenerationRef.current = resetGeneration;
      appliedBatchCountRef.current = 0;
      setRenderError(null);
    }

    if (messageBatches.length < appliedBatchCountRef.current) {
      blurFocusedHostChild();
      runtime.clearSurfaces();
      appliedBatchCountRef.current = 0;
      setRenderError(null);
    }

    let nextSurfaces = runtime.getSurfaces();
    let batchError: string | null = null;
    for (let i = appliedBatchCountRef.current; i < messageBatches.length; i++) {
      const batch = messageBatches[i];
      if (batch && batch.length > 0) {
        const replacesSurface = batch.some(
          (msg) =>
            msg &&
            typeof msg === "object" &&
            ("createSurface" in msg || "deleteSurface" in msg),
        );
        if (replacesSurface) {
          blurFocusedHostChild();
        }
        try {
          nextSurfaces = runtime.applyMessages(batch);
        } catch (err) {
          batchError =
            err instanceof Error
              ? `A2UIサーフェスの描画更新に失敗しました: ${err.message}`
              : "A2UIサーフェスの描画更新に失敗しました。";
        }
      }
    }
    appliedBatchCountRef.current = messageBatches.length;
    setRenderError(batchError);
    setSurfaces([...(nextSurfaces as unknown as SurfaceModel<ReactCatalogComponent>[])]);
  }, [isClientMounted, resetGeneration, messageBatches]);

  return (
    <div
      ref={hostRef}
      className="sugukuru-a2ui-host a2ui-surface"
      data-testid="workforce-a2ui-host"
      aria-busy={isLoading}
    >
      {renderError ? (
        <div className="compliance-box violation" role="alert">
          {renderError}
        </div>
      ) : null}
      {!isClientMounted || (surfaces.length === 0 && isLoading) ? (
        <div className="sugukuru-a2ui-surface-card" role="status" aria-live="polite">
          <p style={{ margin: 0, fontWeight: 700, color: "#14532d" }}>
            A2UI v1.0 サーフェスを初期化・公的統計モデルを取得しています…
          </p>
          <p style={{ margin: "0.35rem 0 0", fontSize: "0.83rem", color: "#475569" }}>
            出入国在留管理庁・農林水産省2025年センサス・厚生労働省令和8年度地域別最低賃金データを検証中
          </p>
        </div>
      ) : surfaces.length === 0 ? (
        <div className="sugukuru-a2ui-surface-card">
          <p style={{ margin: 0, color: "#475569", fontSize: "0.9rem" }}>
            左側のシミュレーション条件または上部の自然言語バーからA2UIサーフェスを生成してください。
          </p>
        </div>
      ) : (
        surfaces.map((surface) => (
          <div
            key={`${resetGeneration}-${surface.id}`}
            className="sugukuru-a2ui-surface-card"
            data-surface-id={surface.id}
          >
            <A2uiSurface surface={surface} />
          </div>
        ))
      )}
    </div>
  );
}
