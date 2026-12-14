# Lance Loupe en local avec Docker Desktop (Windows) : crée .env si besoin, démarre Docker Desktop, construit et lance
# le serveur (docker compose up -d --build), puis ouvre http://localhost:3000. Ce fichier est enregistré en UTF-8 AVEC BOM
# (nécessaire pour que Windows PowerShell 5.1 lise correctement les accents) : conserve-le ainsi si tu le modifies.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$dockerDesktop = Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe'

if (-not (Test-Path -LiteralPath (Join-Path $root '.env'))) {
    Copy-Item -LiteralPath (Join-Path $root '.env.example') -Destination (Join-Path $root '.env')
    Write-Host 'Fichier .env créé depuis .env.example.'
}

$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) {
    throw 'Docker CLI est introuvable. Installez Docker Desktop puis relancez ce script.'
}

# Docker répond-il ? (try/catch : sous Windows PowerShell 5.1, l'erreur d'un programme externe peut devenir une exception)
function Test-DockerReady {
    try {
        docker info *> $null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    }
}

$running = Test-DockerReady

if (-not $running) {
    if (-not (Test-Path -LiteralPath $dockerDesktop)) {
        throw 'Docker Desktop est introuvable. Lancez Docker Desktop puis relancez ce script.'
    }
    Write-Host 'Démarrage de Docker Desktop…'
    Start-Process -FilePath $dockerDesktop -WindowStyle Hidden
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        Start-Sleep -Seconds 3
        if (Test-DockerReady) {
            $running = $true
            break
        }
    }
}

if (-not $running) {
    throw "Docker Desktop n'est pas prêt. Vérifiez sa fenêtre puis relancez ce script."
}

Write-Host 'Construction et démarrage de Loupe…'
docker compose up -d --build
if ($LASTEXITCODE -ne 0) {
    throw 'Le démarrage de Loupe a échoué.'
}

Start-Process 'http://localhost:3000'
Write-Host 'Loupe est accessible sur http://localhost:3000'
