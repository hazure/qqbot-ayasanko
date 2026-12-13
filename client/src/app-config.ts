// 由 scripts/configure.mjs 从 config.json 生成，请勿手改；改 config.json 后重跑 configure。
export const APP_CONFIG = {
  "api": {
    "defaultBaseUrl": "https://api.deepseek.com/v1",
    "defaultModel": "deepseek-chat",
    "defaultTemperature": 0.8,
    "defaultMaxTokens": 800,
    "timeoutMs": 90000,
    "testMaxTokens": 128,
    "summaryTemperature": 0.2,
    "summaryMinMaxTokens": 1200
  },
  "chat": {
    "contextMessages": 40,
    "loreScanMessages": 12,
    "historyLoadLimit": 400,
    "slotCap": 6,
    "defaultStrategy": "natural",
    "defaultCardMode": "swap",
    "includeNames": true,
    "defaultTalkativeness": 50,
    "summaryKeepRecent": 6,
    "summaryMinMessages": 4,
    "maxMessageChars": 2000
  },
  "client": {
    "watchIntervalMs": 5000,
    "noticeMs": 4200,
    "longPressMs": 520,
    "draftDebounceMs": 300
  }
} as const;
