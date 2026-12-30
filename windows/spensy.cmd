@echo off
rem Usage: spensy import FILE.json, or backup, or restore [NAME]
if /i "%~1"=="import" goto run
if /i "%~1"=="backup" goto run
if /i "%~1"=="restore" goto run
echo Usage: spensy import FILE.json, or backup, or restore [NAME]
exit /b 1
:run
"%~dp0..\node.exe" "%~dp0scripts\%~1.ts" %2 %3
