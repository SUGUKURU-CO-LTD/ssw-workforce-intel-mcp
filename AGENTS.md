# Guidelines for AI Agents

Welcome! You are an AI agent utilizing the `ssw-workforce-intel-mcp` server. This server provides multidimensional analysis of Japan's Specified Skilled Worker (SSW) labor market, combining government official statistics (e-Stat) with local indices.

## Core Capabilities & Tools

1. **Labor Market Demographics**:
   - `intel_get_ssw_stats`: Retrieve regional/prefectural statistics on the count of active SSW residents by industry.
   - `intel_get_regional_dashboard`: Summarize overall labor statistics, resident counts, and branch scores for a prefecture.

2. **Supply & Demand Analysis**:
   - `intel_find_underserved_regions`: Find regions where there is a high gap between agricultural output and available support/SSWs.
   - `intel_forecast_ssw_demand`: Predict future SSW resident count and quota utilization rates.

3. **Competitive Landscape**:
   - `intel_get_competition_density`: Look up support organization count and density relative to active SSWs in a prefecture.
   - `intel_find_branch_candidates` / `intel_find_branch_candidates_v2`: Compute strategic fitness score for establishing new offices or support operations.

4. **Wage & Financials**:
   - `intel_get_wage_by_industry`: Analyze average monthly wages of foreign workers by industry.
   - `intel_get_wage_by_visa_status`: Historical wage progression of foreign workers by visa status.
   - `intel_get_minimum_wage_premium`: Calculate the premium of foreign worker wages relative to regional minimum wages.

## Best Practices

- **Use the Attributions**: All responses from tools contain detailed data source attributions. Always provide reference citations (e-Stat, Ministry of Justice, MAFF, etc.) when presenting statistics to the user.
- **Visualizations**: This server exposes HTML-based UI resources (`ui://ssw-workforce-intel-mcp/...`). Use these resources whenever the user requests a map, bar chart, or command dashboard.
- **Handling Non-PII Guard**: The server rejects inputs that look like passport numbers, phone numbers, or resident card IDs. Guide the user to search using aggregated categories (e.g. by prefecture or industry) instead of querying individual details.
