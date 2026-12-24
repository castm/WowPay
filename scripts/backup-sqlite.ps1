param(
  [string]$DatabasePath = (Join-Path $PSScriptRoot '..\data\wopay.db'),
  [string]$BackupDirectory = (Join-Path $PSScriptRoot '..\data\backups')
)

$resolvedDatabase = (Resolve-Path $DatabasePath -ErrorAction Stop).Path
New-Item -ItemType Directory -Force -Path $BackupDirectory | Out-Null
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$target = Join-Path $BackupDirectory ("wopay-$timestamp.db")

if (Get-Command sqlite3 -ErrorAction SilentlyContinue) {
  & sqlite3 $resolvedDatabase ".backup '$target'"
} else {
  Copy-Item -LiteralPath $resolvedDatabase -Destination $target
  $walPath = "$resolvedDatabase-wal"
  if (Test-Path $walPath) {
    Copy-Item -LiteralPath $walPath -Destination "$target-wal"
  }
}

Write-Output "Backup written to $target"
