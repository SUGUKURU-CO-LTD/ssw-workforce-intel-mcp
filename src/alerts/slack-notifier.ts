/**
 * データ取得失敗時の Slack 通知。#mcp-ops チャンネルに自動投稿。
 * Slack notification on data fetch failure. Auto-posts to #mcp-ops.
 * Notifikasi Slack saat pengambilan data gagal. Auto-post ke #mcp-ops.
 */

export interface SlackNotifierConfig {
  webhookUrl: string;
  channel?: string;
}

export interface FetchFailureParams {
  dataSource: string;
  error: string;
  timestamp: string;
  fallbackUsed?: string;
}

export class SlackNotifier {
  private readonly webhookUrl: string;
  private readonly channel: string;

  constructor(config: SlackNotifierConfig) {
    this.webhookUrl = config.webhookUrl;
    this.channel = config.channel ?? "#mcp-ops";
  }

  /**
   * データ取得失敗を Slack に通知する。
   * Notify Slack about a data fetch failure.
   * Mengirim notifikasi ke Slack tentang kegagalan pengambilan data.
   */
  async notifyFetchFailure(params: FetchFailureParams): Promise<void> {
    const payload = {
      channel: this.channel,
      text: "⚠️ データ取得失敗 / Data Fetch Failure / Kegagalan Pengambilan Data",
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: [
              `*データソース / Source:* ${params.dataSource}`,
              `*エラー / Error:* ${params.error}`,
              `*時刻 / Time:* ${params.timestamp}`,
              params.fallbackUsed ? `*フォールバック / Fallback:* ${params.fallbackUsed}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          },
        },
      ],
    };

    try {
      await fetch(this.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch {
      // 通知失敗は本処理を止めない。
      // Notification failures must not stop the main flow.
      // Kegagalan notifikasi tidak boleh menghentikan alur utama.
    }
  }
}

// シングルトン管理 / Singleton management / Manajemen singleton
let notifierInstance: SlackNotifier | null = null;

/**
 * SlackNotifier を初期化する（index.ts から呼び出す）。
 * Initialize the SlackNotifier (called from index.ts).
 * Inisialisasi SlackNotifier (dipanggil dari index.ts).
 */
export function initSlackNotifier(config: SlackNotifierConfig): SlackNotifier {
  notifierInstance = new SlackNotifier(config);
  return notifierInstance;
}

/**
 * 初期化済みの SlackNotifier を取得する。未初期化の場合は null。
 * Get the initialized SlackNotifier. Returns null if not initialized.
 * Mendapatkan SlackNotifier yang sudah diinisialisasi. Mengembalikan null jika belum diinisialisasi.
 */
export function getSlackNotifier(): SlackNotifier | null {
  return notifierInstance;
}
