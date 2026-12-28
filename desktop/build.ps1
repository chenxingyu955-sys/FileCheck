param([switch]$Test)
$ErrorActionPreference='Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
$net=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler=Join-Path $net 'csc.exe'
$out=Join-Path $PSScriptRoot 'bin'
New-Item -Path $out -ItemType Directory -Force | Out-Null
& $compiler /nologo /out:bin\IconBuilder.exe /r:System.Drawing.dll Icon.cs
if($LASTEXITCODE){throw 'Icon build failed'}
& '.\bin\IconBuilder.exe'
if($LASTEXITCODE){throw 'Icon generation failed'}
$flags=@('/nologo','/codepage:65001','/optimize+','/platform:x64','/resource:Window.xaml,Window.xaml','/resource:Strings.tsv,Strings.tsv',
    '/r:System.dll','/r:System.Core.dll','/r:System.Web.Extensions.dll','/r:System.Security.dll',
    '/r:System.Xaml.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
    "/r:$net\WPF\WindowsBase.dll","/r:$net\WPF\PresentationCore.dll","/r:$net\WPF\PresentationFramework.dll",
    'Engine.cs','Hub.cs','Presentation.cs','Rename.cs','App.cs')
& $compiler /target:winexe /win32icon:bin\FileCheck.ico /out:bin\FileCheck.exe @flags
if($LASTEXITCODE){throw 'Compilation failed'}
Copy-Item -LiteralPath 'FileCheck.exe.config','..\LICENSE' -Destination $out -Force
$hubOut=Join-Path $out 'hub'
New-Item -Path $hubOut -ItemType Directory -Force | Out-Null
Copy-Item -LiteralPath '..\hub\core.mjs','..\hub\server.mjs','..\hub\NODE-LICENSE.txt','..\hub\ui' -Destination $hubOut -Recurse -Force
if($Test) {
    & $compiler /target:exe /out:bin\Tests.exe /main:FileCheck.Tests @flags Tests.cs
    if($LASTEXITCODE){throw 'Test compilation failed'}
    Copy-Item -LiteralPath 'FileCheck.exe.config' -Destination 'bin\Tests.exe.config' -Force
    & '.\bin\Tests.exe'
    if($LASTEXITCODE){throw 'Tests failed'}
}
} finally { Pop-Location }
