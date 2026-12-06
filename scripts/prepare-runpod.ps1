param([string]$ImageName = 'angusdoddrell1/character-studio-runpod:1.2.2')
$ErrorActionPreference='Stop'
$projectRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location $projectRoot
try {
    Write-Output 'Building locally in Docker Desktop. This does not rent a RunPod GPU or download model weights.'
    & docker build --platform linux/amd64 -f runpod/Dockerfile -t $ImageName .
    if($LASTEXITCODE -ne 0){throw 'Container build failed; do not start the GPU pod yet.'}
    & node scripts/smoke-pod.mjs $ImageName
    if($LASTEXITCODE -ne 0){throw 'Local ComfyUI startup or workflow validation failed. Check the test output before deploying.'}
    Write-Output "Built image: $ImageName"
    Write-Output "Next: log in to Docker Hub and run: docker push $ImageName"
    Write-Output 'Only start the pod after the push finishes. A successful build is not a live GPU render test.'
} finally {Pop-Location}
