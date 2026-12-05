/**
 * Bounded Zone 1 Isolated Lead Store (`api/leads/lead-store.ts`).
 *
 * Strictly isolated inside Zone 1 (CRM boundary). NEVER imports or invokes
 * `mcp-upstream`, `/api/a2ui/*`, or `/mcp`.
 *
 * Supports:
 * - Bounded in-memory FIFO store (`MAX_ZONE1_LEADS = 1000`) for dev / standalone preview
 * - Optional durable Supabase REST sync (`companies` + `deals`) when `SUPABASE_URL` and
 *   `SUPABASE_SERVICE_ROLE_KEY` are configured
 * - Fail-closed HTTP 503 enforcement when `REQUIRE_DURABLE_LEAD_STORE=true` and unconfigured
 */

export const MAX_ZONE1_LEADS = 1_000;

export interface Zone1LeadRecord {
  leadId: string;
  createdAt: string;
  companyName: string;
  contactName: string;
  email: string;
  phone: string | null;
  prefecture: string;
  notes: string | null;
  headcount: number;
  hourlyRateYen: number;
  recommendedBillingRateYen: number | null;
  fy2026MinWageYen: number;
  recommendedTrack: string;
  cropTypes: string[];
  persistedTo: "supabase" | "memory";
}

export type PersistLeadResult =
  | { ok: true; persistedTo: "supabase" | "memory" }
  | { ok: false; status: 503; error: string; message: string };

const zone1LeadStore = new Map<string, Zone1LeadRecord>();

export function resetZone1LeadStore(): void {
  zone1LeadStore.clear();
}

export function getZone1LeadRecord(leadId: string): Zone1LeadRecord | undefined {
  return zone1LeadStore.get(leadId);
}

export function getZone1LeadCount(): number {
  return zone1LeadStore.size;
}

function storeBoundedInMemory(record: Zone1LeadRecord): void {
  if (zone1LeadStore.has(record.leadId)) {
    zone1LeadStore.delete(record.leadId);
  }
  zone1LeadStore.set(record.leadId, record);
  while (zone1LeadStore.size > MAX_ZONE1_LEADS) {
    const oldestKey = zone1LeadStore.keys().next().value;
    if (oldestKey === undefined) break;
    zone1LeadStore.delete(oldestKey);
  }
}

async function syncToSupabaseCrm(
  supabaseUrl: string,
  serviceRoleKey: string,
  record: Zone1LeadRecord,
): Promise<boolean> {
  const base = supabaseUrl.replace(/\/+$/, "");
  const headers = {
    "Content-Type": "application/json",
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    Prefer: "return=representation",
  };

  const companyRes = await fetch(`${base}/rest/v1/companies`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: record.companyName,
      industry: "agriculture",
      prefecture: record.prefecture,
      contact_person: record.contactName,
      contact_email: record.email,
      contact_phone: record.phone,
    }),
  });
  if (!companyRes.ok) {
    return false;
  }

  let companyId: string | undefined;
  try {
    const rows = (await companyRes.json()) as Array<{ id?: string }>;
    companyId = rows[0]?.id;
  } catch {
    // Proceed even if representation body is empty
  }

  const dealRes = await fetch(`${base}/rest/v1/deals`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      ...(companyId ? { company_id: companyId } : {}),
      title: `【Web試算経由】${record.companyName}（${record.prefecture}・${record.headcount}名）`,
      stage: "lead",
      deal_type: "dispatch",
      expected_headcount: record.headcount,
      proposed_hourly_wage_yen: record.hourlyRateYen,
      proposed_billing_rate_yen: record.recommendedBillingRateYen,
      fy2026_min_wage_yen: record.fy2026MinWageYen,
      min_wage_compliant: true,
      recommended_track: record.recommendedTrack,
      crop_types: record.cropTypes,
      notes: record.notes,
    }),
  });
  return dealRes.ok;
}

export async function persistZone1Lead(
  recordInput: Omit<Zone1LeadRecord, "persistedTo">,
): Promise<PersistLeadResult> {
  const requireDurable =
    (process.env.REQUIRE_DURABLE_LEAD_STORE ?? "").trim().toLowerCase() === "true";
  const supabaseUrl = (process.env.SUPABASE_URL ?? "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  const hasSupabaseConfig = supabaseUrl.length > 0 && serviceRoleKey.length > 0;

  if (requireDurable && !hasSupabaseConfig) {
    return {
      ok: false,
      status: 503,
      error: "lead_store_unavailable",
      message:
        "現在、永続CRMストアへの接続が構成されていないため相談受付を一時停止しています。しばらく待ってから再度お試しください。",
    };
  }

  if (hasSupabaseConfig) {
    try {
      const record: Zone1LeadRecord = { ...recordInput, persistedTo: "supabase" };
      const synced = await syncToSupabaseCrm(supabaseUrl, serviceRoleKey, record);
      if (!synced) {
        if (requireDurable) {
          return {
            ok: false,
            status: 503,
            error: "lead_store_write_failed",
            message:
              "顧客管理ストアへの保存に失敗しました。時間をおいて再度お試しください。",
          };
        }
        storeBoundedInMemory({ ...recordInput, persistedTo: "memory" });
        return { ok: true, persistedTo: "memory" };
      }
      storeBoundedInMemory(record);
      return { ok: true, persistedTo: "supabase" };
    } catch {
      if (requireDurable) {
        return {
          ok: false,
          status: 503,
          error: "lead_store_write_failed",
          message:
            "顧客管理ストアへの通信に失敗しました。時間をおいて再度お試しください。",
        };
      }
    }
  }

  storeBoundedInMemory({ ...recordInput, persistedTo: "memory" });
  return { ok: true, persistedTo: "memory" };
}
