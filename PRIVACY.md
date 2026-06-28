# Privacy Policy

This Model Context Protocol (MCP) server processes public statistical data regarding Specified Skilled Workers (SSW) in Japan. 

## Data Collection
- This server does not collect, log, or transmit any Personally Identifiable Information (PII) or user data.
- Input validation filters (PII guard) are implemented locally on the server to prevent processing queries that resemble phone numbers, card numbers, passport numbers, or individual IDs.
- Connection logs are processed entirely within your local execution environment or your hosted instance (e.g. Cloud Run).

## External Services
- When configured with `ESTAT_APP_ID`, this server fetches public, aggregated, non-PII census statistics from the official e-Stat API (Portal Site of Official Statistics of Japan).
- When configured with a Slack webhook, it sends notifications regarding system health (such as data fetch errors).
- No analytical telemetry or usage patterns are collected by the developers.
