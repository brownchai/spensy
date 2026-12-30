# Builds the Spensy folder with its own Node, and zips it. Run on Windows after "npm ci" and "npm run build".
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location "$PSScriptRoot\.."
$version = (Get-Content package.json | ConvertFrom-Json).version
$node = Split-Path (Get-Command node.exe).Source
$out = "$PWD\release"; $home2 = "$out\Spensy"; $app = "$home2\app"
if (Test-Path $out) { throw "$out already exists" }
New-Item -ItemType Directory "$app\dist" | Out-Null
Copy-Item server, shared, scripts -Destination $app -Recurse
Copy-Item IMPORT.md, README.md, package.json, package-lock.json, .npmrc, windows\spensy.cmd -Destination $app
Copy-Item dist\web -Destination "$app\dist\web" -Recurse
Push-Location $app; npm ci --omit=dev --ignore-scripts --no-audit --no-fund; Pop-Location
$sqlite = "$app\node_modules\better-sqlite3"
Get-ChildItem "$sqlite\prebuilds" -File | Where-Object Name -ne 'win32-x64.node' | Remove-Item
Remove-Item "$sqlite\deps", "$sqlite\src" -Recurse
Copy-Item "$node\node.exe" $home2; Copy-Item "$node\LICENSE" "$home2\node-LICENSE.txt"
$info = "$out\Version.cs"
"[assembly: System.Reflection.AssemblyTitle(`"Spensy`")][assembly: System.Reflection.AssemblyProduct(`"Spensy`")][assembly: System.Reflection.AssemblyVersion(`"$version.0`")]" | Set-Content $info
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /optimize /win32icon:windows\Spensy.ico /r:System.Windows.Forms.dll /r:System.Drawing.dll "/out:$home2\Spensy.exe" windows\Spensy.cs $info
Remove-Item $info
Compress-Archive $home2 "$out\Spensy-$version-Windows.zip"
