# Uses the zip as a new person would: extracts it, starts Spensy.exe, sets it up, imports, quits and starts again.
$ErrorActionPreference = 'Stop'
$zip = Get-Item "$PSScriptRoot\..\release\Spensy-*-Windows.zip"
$dir = Join-Path $env:RUNNER_TEMP 'A person''s Dówn loads'; New-Item -ItemType Directory $dir | Out-Null
Expand-Archive $zip $dir; $exe = "$dir\Spensy\Spensy.exe"
# As on a PC without Node, and without a browser window.
$env:PATH = "$env:WINDIR\System32;$env:WINDIR"; $env:SPENSY_NO_BROWSER = '1'
$url = 'http://127.0.0.1:4830'
function Up { foreach ($i in 1..150) { try { if ((Invoke-RestMethod "$url/api/health").app -eq 'spensy') { return } } catch { }; Start-Sleep -Milliseconds 300 }; Get-Content "$env:LOCALAPPDATA\Spensy\server.log"; throw 'Spensy did not start' }
function Check($what, $ok) { if (-not $ok) { throw "Failed: $what" }; "ok: $what" }
$p = Start-Process $exe -PassThru; Up
Check 'the page opens' ((Invoke-WebRequest $url).Content -match '<title>Spensy')
Invoke-RestMethod "$url/api/setup" -Method Post -ContentType application/json -Body '{"people":[{"name":"Asha","account":"HDFC Bank"}]}' | Out-Null
$guide = (Invoke-RestMethod "$url/api/import-guide").text
Check 'the AI instructions name the Windows command' ($guide -match 'spensy\.cmd')
Set-Location $dir
'{"person":"Asha","account":"HDFC Bank","transactions":[{"date":"2026-12-02","amount":10,"payee":"Tea","kind":"expense","category":"house"}]}' | Set-Content 'my file.json'
$said = & "$dir\Spensy\app\spensy.cmd" import 'my file.json' | Out-String
Check "the import command: $said" ($said -match '1 rows are ready')
$again = Start-Process $exe -PassThru
Check 'a second start only opens the page' ($again.WaitForExit(20000) -and -not $p.HasExited)
Check 'the data is in the right folder' (Test-Path "$env:LOCALAPPDATA\Spensy\ledger.db")
# Ends the launcher and its server, harder than Quit does. The records must survive.
Get-Process Spensy, node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$dir*" } | Stop-Process -Force; Start-Sleep 2
Check 'backups are listed' ((& "$dir\Spensy\app\spensy.cmd" restore | Out-String) -match '(ledger-\d{4}-\d\d-\d\d\.db)')
Check 'a backup is restored' ((& "$dir\Spensy\app\spensy.cmd" restore $Matches[1] | Out-String) -match 'Restored')
$p = Start-Process $exe -PassThru; Up
Check 'it starts again' ($null -ne (Invoke-RestMethod "$url/api/bootstrap").currency)
Get-Process Spensy, node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$dir*" } | Stop-Process -Force
