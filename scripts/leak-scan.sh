#!/bin/bash
# Leak Scan Script for Workforce Intel Standalone MCP
# Audits the codebase for any proprietary keywords before committing/pushing.
# Supports optional `--public-strict` mode to verify public submission docs, PRIVACY.md,
# Dockerfile, and zero-external-fetch UI files contain no internal company strings or CDNs.

set -u

PUBLIC_STRICT=false
for arg in "$@"; do
  case "$arg" in
    --public-strict)
      PUBLIC_STRICT=true
      ;;
    -h|--help)
      echo "Usage: $0 [--public-strict]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: $0 [--public-strict]" >&2
      exit 2
      ;;
  esac
done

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
echo "=== Starting Proprietary Leak Scan (public-strict=${PUBLIC_STRICT}) ==="

for KW in "${KEYWORDS[@]}"; do
  echo "Scanning for keyword: '$KW'..."
  RESULTS=$(grep -rn -i "$KW" . \
    --exclude-dir=.git \
    --exclude-dir=node_modules \
    --exclude-dir=dist \
    --exclude-dir=coverage \
    --exclude-dir=.next \
    --exclude=leak-scan.sh \
    --exclude=leak-scan-report.md \
    --exclude=verify-public-release.ts \
    --exclude=public-edition-compliance.test.ts \
    --exclude=ui-apps-regression.test.ts \
    --exclude=pnpm-lock.yaml \
    2>/dev/null)

  if [ -n "$RESULTS" ]; then
    echo "❌ FOUND matches for '$KW':"
    echo "$RESULTS"
    EXIT_CODE=1
  else
    echo "✅ No matches for '$KW'"
  fi
  echo "--------------------------------------"
done

if [ "$PUBLIC_STRICT" = true ]; then
  echo "=== Running --public-strict checks ==="

  PUBLIC_INTERNAL_KEYWORDS=(
    "スグクル"
    "sugukuru-data"
    "sugukuru-contracts"
    "ロンボク支社"
    "Sugukuru Workforce"
    "Sugukuru Dispatch"
  )

  PUBLIC_TARGETS=()
  [ -d "src/data/submission" ] && PUBLIC_TARGETS+=("src/data/submission")
  [ -d "docs/submission" ] && PUBLIC_TARGETS+=("docs/submission")
  [ -d "src/ui" ] && PUBLIC_TARGETS+=("src/ui")
  [ -f "PRIVACY.md" ] && PUBLIC_TARGETS+=("PRIVACY.md")
  [ -f "Dockerfile" ] && PUBLIC_TARGETS+=("Dockerfile")

  for KW in "${PUBLIC_INTERNAL_KEYWORDS[@]}"; do
    echo "[public-strict] Scanning public artifacts for '$KW'..."
    if [ ${#PUBLIC_TARGETS[@]} -gt 0 ]; then
      RESULTS=$(grep -rn -i "$KW" "${PUBLIC_TARGETS[@]}" 2>/dev/null || true)
      if [ -n "$RESULTS" ]; then
        echo "❌ FOUND public-strict match for '$KW':"
        echo "$RESULTS"
        EXIT_CODE=1
      else
        echo "✅ Clean for '$KW'"
      fi
    fi
  done

  if [ ${#PUBLIC_TARGETS[@]} -gt 0 ]; then
    # Only public artifacts are checked here. Local preview and test URLs are expected elsewhere.
    private_hosts='https?://(localhost|127(\.[0-9]{1,3}){3}|0\.0\.0\.0|10(\.[0-9]{1,3}){3}|172\.(1[6-9]|2[0-9]|3[01])(\.[0-9]{1,3}){2}|192\.168(\.[0-9]{1,3}){2}|169\.254(\.[0-9]{1,3}){2}|\[::1\]|[a-z0-9.-]+\.(local|localhost|internal|lan|test|invalid))([:/?#"<>[:space:]]|$)'
    private_files=$(grep -riIlE --exclude=Dockerfile "$private_hosts" "${PUBLIC_TARGETS[@]}")
    private_status=$?
    if [ "$private_status" -eq 0 ]; then
      printf 'Found non-public URL in:\n%s\n' "$private_files"
      EXIT_CODE=1
    elif [ "$private_status" -ne 1 ]; then
      echo 'Non-public URL scan failed.' >&2
      EXIT_CODE=1
    fi
  fi

  if [ -d "src/ui" ]; then
    EXTERNAL_UI_PATTERNS=(
      "cdn.jsdelivr.net"
      "raw.githubusercontent.com"
      "unpkg.com"
      "cdnjs.cloudflare.com"
      "d3.v7.min.js"
    )
    for PAT in "${EXTERNAL_UI_PATTERNS[@]}"; do
      echo "[public-strict] Checking src/ui for external dependency '$PAT'..."
      RESULTS=$(grep -rn -i "$PAT" src/ui 2>/dev/null || true)
      if [ -n "$RESULTS" ]; then
        echo "❌ FOUND external dependency '$PAT' in src/ui (breaks csp: {}):"
        echo "$RESULTS"
        EXIT_CODE=1
      else
        echo "✅ Zero '$PAT' in src/ui"
      fi
    done
  fi
  echo "--------------------------------------"
fi

if [ $EXIT_CODE -eq 0 ]; then
  echo "🎉 SUCCESS: No leaks found!"
else
  echo "⚠️ WARNING: Leak check failed. Please clean up the matches above before proceeding."
fi

exit $EXIT_CODE
