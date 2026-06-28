#!/bin/bash
# Leak Scan Script for Workforce Intel Standalone MCP
# Audits the codebase for any proprietary keywords before committing/pushing.

KEYWORDS=(
  "drapt"
  "aios"
  "SugukuruOS"
  "ras-api"
  "zip-builder"
  "admin-web"
  "drapt_design"
  "ADR-"
)

EXIT_CODE=0
echo "=== Starting Proprietary Leak Scan ==="

for KW in "${KEYWORDS[@]}"; do
  echo "Scanning for keyword: '$KW'..."
  # Use grep to find matches, ignoring:
  # - scripts/leak-scan.sh (this script)
  # - .git directory
  # - node_modules
  # - dist
  # - pnpm-lock.yaml (if it contains dependency names)
  # - docs/leak-scan-report.md
  
  RESULTS=$(grep -rn -i "$KW" . \
    --exclude-dir=.git \
    --exclude-dir=node_modules \
    --exclude-dir=dist \
    --exclude=leak-scan.sh \
    --exclude=leak-scan-report.md \
    --exclude=pnpm-lock.yaml \
    2>/dev/null)
    
  if [ ! -z "$RESULTS" ]; then
    echo "❌ FOUND matches for '$KW':"
    echo "$RESULTS"
    EXIT_CODE=1
  else
    echo "✅ No matches for '$KW'"
  fi
  echo "--------------------------------------"
done

if [ $EXIT_CODE -eq 0 ]; then
  echo "🎉 SUCCESS: No proprietary leaks found!"
else
  echo "⚠️ WARNING: Proprietary leaks found. Please clean them up before proceeding."
fi

exit $EXIT_CODE
