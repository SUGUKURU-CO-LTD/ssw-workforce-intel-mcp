<#
.SYNOPSIS
    Deploy 日本の外国人雇用・賃金と単価データ (Japan Foreign Workforce Wage & Pricing Data) (public) and/or ssw-workforce-intel-sugukuru (internal) to Google Cloud Run.

.DESCRIPTION
    Builds and deploys from the local Dockerfile using `gcloud run deploy --source .`.
    - Target "public": deploys `japan-foreign-workforce-data` with `MCP_EDITION=public`
      and `--min-instances=1` to eliminate cold starts for Anthropic/OpenAI automated directory scanners.
    - Target "sugukuru": deploys `ssw-workforce-intel-sugukuru` with `MCP_EDITION=sugukuru`
      and optional `INTEL_MCP_BEARER_TOKEN`.
    - Target "both": deploys both services sequentially.

.PARAMETER ProjectId
    Google Cloud Project ID (required).

.PARAMETER Region
    Cloud Run region. Default: asia-northeast1 (Tokyo).

.PARAMETER Target
    Deployment target: "public", "sugukuru", or "both". Default: "public".

.PARAMETER BearerToken
    Optional Bearer token for `ssw-workforce-intel-sugukuru` (`INTEL_MCP_BEARER_TOKEN`).
    If omitted for `sugukuru`, Cloud Run deploys with `--no-allow-unauthenticated` (IAM auth required).

.PARAMETER EstatAppId
    Optional e-Stat API application ID (`ESTAT_APP_ID`). If omitted, the server runs cleanly using bundled official CSV/JSON datasets.

.PARAMETER AllowUnauthenticatedPublic
    Whether to pass `--allow-unauthenticated` for `japan-foreign-workforce-data`. Default: $true.

.PARAMETER OpenAiChallengeToken
    Optional verification token for OpenAI Apps Directory domain ownership (`OPENAI_APPS_CHALLENGE`, served at `/.well-known/openai-apps-challenge` on `public` deployment).

.EXAMPLE
    .\deploy\deploy-cloudrun.ps1 -ProjectId my-gcp-project
.EXAMPLE
    .\deploy\deploy-cloudrun.ps1 -ProjectId my-gcp-project -Target both -BearerToken "your-secret-token" -EstatAppId "your-estat-id"
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$ProjectId,

    [Parameter(Mandatory = $false)]
    [ValidateNotNullOrEmpty()]
    [string]$Region = "asia-northeast1",

    [Parameter(Mandatory = $false)]
    [ValidateSet("public", "sugukuru", "both")]
    [string]$Target = "public",

    [Parameter(Mandatory = $false)]
    [string]$BearerToken = "",

    [Parameter(Mandatory = $false)]
    [string]$EstatAppId = "",

    [Parameter(Mandatory = $false)]
    [bool]$AllowUnauthenticatedPublic = $true,

    [Parameter(Mandatory = $false)]
    [string]$OpenAiChallengeToken = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Assert-CommandExists {
    param([string]$CommandName)
    if (-not (Get-Command $CommandName -ErrorAction SilentlyContinue)) {
        throw "Required command '$CommandName' was not found in PATH. Install Google Cloud CLI first."
    }
}

function Invoke-CloudRunDeploy {
    param(
        [string]$ServiceName,
        [string]$Edition,
        [int]$MinInstances,
        [bool]$AllowUnauthenticated,
        [string]$ServiceBearerToken,
        [string]$ServiceEstatAppId,
        [string]$ServiceOpenAiChallengeToken = ""
    )

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "Deploying Cloud Run service: $ServiceName (MCP_EDITION=$Edition)" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan

    $envPairs = @(
        "NODE_ENV=production",
        "MCP_EDITION=$Edition"
    )
    if (-not [string]::IsNullOrWhiteSpace($ServiceEstatAppId)) {
        $envPairs += "ESTAT_APP_ID=$ServiceEstatAppId"
    }
    if ($Edition -eq "public" -and -not [string]::IsNullOrWhiteSpace($ServiceOpenAiChallengeToken)) {
        $envPairs += "OPENAI_APPS_CHALLENGE=$($ServiceOpenAiChallengeToken.Trim())"
    }
    if ($Edition -eq "sugukuru" -and -not [string]::IsNullOrWhiteSpace($ServiceBearerToken)) {
        $envPairs += "INTEL_MCP_BEARER_TOKEN=$ServiceBearerToken"
    }

    $envArg = ($envPairs -join ",")

    $deployArgs = @(
        "run", "deploy", $ServiceName,
        "--source", ".",
        "--project", $ProjectId,
        "--region", $Region,
        "--platform", "managed",
        "--port", "8080",
        "--cpu", "1",
        "--memory", "512Mi",
        "--min-instances", "$MinInstances",
        "--max-instances", "10",
        "--timeout", "300",
        "--update-env-vars", $envArg
    )

    if ($AllowUnauthenticated) {
        $deployArgs += "--allow-unauthenticated"
    } else {
        $deployArgs += "--no-allow-unauthenticated"
    }

    Write-Host "Running: gcloud run deploy $ServiceName --region $Region --min-instances $MinInstances ..." -ForegroundColor Gray
    & gcloud @deployArgs
    if ($LASTEXITCODE -ne 0) {
        throw "gcloud run deploy failed for service '$ServiceName' (exit code $LASTEXITCODE)."
    }

    $serviceUrl = & gcloud run services describe $ServiceName `
        --project $ProjectId `
        --region $Region `
        --format "value(status.url)"
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($serviceUrl)) {
        throw "Failed to retrieve Cloud Run service URL for '$ServiceName'."
    }

    $serviceUrl = $serviceUrl.Trim().TrimEnd("/")

    Write-Host ""
    Write-Host "Deployed '$ServiceName' successfully!" -ForegroundColor Green
    Write-Host "  Base URL       : $serviceUrl"
    Write-Host "  MCP Endpoint   : $serviceUrl/mcp"
    Write-Host "  Privacy Policy : $serviceUrl/privacy"
    Write-Host "  Terms of Use   : $serviceUrl/terms"
    Write-Host "  Discovery JSON : $serviceUrl/.well-known/mcp.json"
    if ($Edition -eq "public") {
        Write-Host "  OpenAI Challenge: $serviceUrl/.well-known/openai-apps-challenge"
    }
    Write-Host "  Health Check   : $serviceUrl/health"

    return $serviceUrl
}

# Verify prerequisites
Assert-CommandExists -CommandName "gcloud"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Push-Location $repoRoot
try {
    $deployedUrls = @{}

    if ($Target -eq "public" -or $Target -eq "both") {
        # min-instances=1 avoids cold starts (>10s) during Anthropic/OpenAI automated scanner probes
        $publicUrl = Invoke-CloudRunDeploy `
            -ServiceName "japan-foreign-workforce-data" `
            -Edition "public" `
            -MinInstances 1 `
            -AllowUnauthenticated $AllowUnauthenticatedPublic `
            -ServiceBearerToken "" `
            -ServiceEstatAppId $EstatAppId `
            -ServiceOpenAiChallengeToken $OpenAiChallengeToken
        $deployedUrls["public"] = $publicUrl
    }

    if ($Target -eq "sugukuru" -or $Target -eq "both") {
        $allowUnauthSugukuru = -not [string]::IsNullOrWhiteSpace($BearerToken)
        if (-not $allowUnauthSugukuru) {
            Write-Warning "No -BearerToken supplied for 'sugukuru'. Deploying with --no-allow-unauthenticated (GCP IAM required)."
        }
        $sugukuruUrl = Invoke-CloudRunDeploy `
            -ServiceName "ssw-workforce-intel-sugukuru" `
            -Edition "sugukuru" `
            -MinInstances 0 `
            -AllowUnauthenticated $allowUnauthSugukuru `
            -ServiceBearerToken $BearerToken `
            -ServiceEstatAppId $EstatAppId
        $deployedUrls["sugukuru"] = $sugukuruUrl
    }

    Write-Host ""
    Write-Host "=== Deployment Summary ===" -ForegroundColor Yellow
    foreach ($entry in $deployedUrls.GetEnumerator()) {
        $u = $entry.Value
        if ($entry.Key -eq "public") {
            Write-Host ("[{0}] MCP: {1}/mcp | Privacy: {1}/privacy | Terms: {1}/terms | Discovery: {1}/.well-known/mcp.json | OpenAI Challenge: {1}/.well-known/openai-apps-challenge" -f $entry.Key, $u)
        } else {
            Write-Host ("[{0}] MCP: {1}/mcp | Privacy: {1}/privacy | Terms: {1}/terms | Discovery: {1}/.well-known/mcp.json" -f $entry.Key, $u)
        }
    }
}
finally {
    Pop-Location
}
