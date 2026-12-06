$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$outputDirectory = Join-Path $projectRoot 'public'
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
$bundleFiles = @('app','lib','worker','runpod','supabase','tests','scripts','package.json','pnpm-lock.yaml','tsconfig.json','next.config.ts','next-env.d.ts','.env.example','.dockerignore','Dockerfile','compose.cpu.yml','README.md') | ForEach-Object { Join-Path $projectRoot $_ }
Compress-Archive -LiteralPath $bundleFiles -DestinationPath (Join-Path $outputDirectory 'runpod-bundle.zip') -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
$bundle = [System.IO.Compression.ZipFile]::Open((Join-Path $outputDirectory 'runpod-bundle.zip'), [System.IO.Compression.ZipArchiveMode]::Update)
try {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($bundle, (Join-Path $outputDirectory 'quick-start.txt'), 'public/quick-start.txt') | Out-Null
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($bundle, (Join-Path $outputDirectory 'install-wan-extension.sh'), 'public/install-wan-extension.sh') | Out-Null
    foreach ($schema in @('object-info.json','replacement-node-schemas.json')) {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($bundle,(Join-Path $projectRoot ('research/'+$schema)),('research/'+$schema)) | Out-Null
    }
    Get-ChildItem -LiteralPath (Join-Path $outputDirectory 'motion-previews') -File | ForEach-Object { [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($bundle,$_.FullName,('public/motion-previews/'+$_.Name)) | Out-Null }
    Get-ChildItem -LiteralPath (Join-Path $outputDirectory 'workflows') -File | ForEach-Object { [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($bundle,$_.FullName,('public/workflows/'+$_.Name)) | Out-Null }
} finally { $bundle.Dispose() }
Write-Output 'Created public/runpod-bundle.zip'
