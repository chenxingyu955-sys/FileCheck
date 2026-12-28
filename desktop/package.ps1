$ErrorActionPreference='Stop'
& (Join-Path $PSScriptRoot 'build.ps1') -Test
Add-Type -AssemblyName System.IO.Compression.FileSystem
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $root=(Get-Location).Path
    $out=Join-Path $root 'releases'
    New-Item -ItemType Directory -Path $out -Force | Out-Null
    function Write-FileCheckArchive([string]$Name,[string[]]$Files) {
        $target=Join-Path $out $Name
        $tmp=Join-Path $out ([Guid]::NewGuid().ToString('N')+'.zip')
        $zip=[System.IO.Compression.ZipFile]::Open($tmp,'Create')
        try {
            foreach($path in $Files) {
                $entry=$path -replace '^desktop/bin/', ''
                [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $root $path),"FileCheck/$entry") | Out-Null
            }
        } finally { $zip.Dispose() }
        Copy-Item -LiteralPath $tmp -Destination $target -Force
        Remove-Item -LiteralPath $tmp
    }
    Copy-Item -LiteralPath 'desktop/bin/verify.png','desktop/bin/dark.png','desktop/bin/inspect.png' -Destination 'docs' -Force
    $service=@('hub/server.mjs','hub/core.mjs','hub/ui/app.js','hub/ui/index.html','hub/ui/style.css','hub/NODE-LICENSE.txt','docs/workspace.png','docs/inspect.png','LICENSE','README.md','docs/verify.png','docs/dark.png','README.en.md','NAS.md')
    $deploy=@('Dockerfile','compose.yaml','.dockerignore','.env.example')
    $shared=$service+@('index.html','ui.js','style.css','scan.js')
    $runtime=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    if ((& $runtime -v) -ne 'v26.15.0' -or (& $runtime -p process.arch) -ne 'x64') { throw 'Update NODE-LICENSE.txt to match your Node version before bundling.' }
    Copy-Item -LiteralPath $runtime -Destination 'desktop/bin/hub/node.exe' -Force
    & $runtime --test scan.test.js hub/hub.test.mjs
    if ($LASTEXITCODE) { throw 'Workspace tests failed' }
    $sources=Get-ChildItem -LiteralPath 'desktop' -File | ForEach-Object {'desktop/'+$_.Name}
    Write-FileCheckArchive 'FileCheck-2.0.0-win-x64.zip' ($shared+@('desktop/bin/hub/node.exe','desktop/bin/FileCheck.exe','desktop/bin/FileCheck.exe.config'))
    Write-FileCheckArchive 'FileCheck-2.0.0-source.zip' ($shared+@('.gitignore','scan.test.js','hub/hub.test.mjs','Dockerfile','compose.yaml','.dockerignore','.env.example')+$sources)
    Write-FileCheckArchive 'FileCheck-2.0.0-nas.zip' ($service+$deploy)
    $lines=foreach($name in @('FileCheck-2.0.0-win-x64.zip','FileCheck-2.0.0-source.zip','FileCheck-2.0.0-nas.zip')) {
        (Get-FileHash -LiteralPath (Join-Path $out $name) -Algorithm SHA256).Hash.ToLowerInvariant()+'  '+$name
    }
    Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS-2.0.0.txt') -Value $lines -Encoding ASCII
    $lines
} finally { Pop-Location }
