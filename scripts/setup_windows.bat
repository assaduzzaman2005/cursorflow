@echo off
setlocal EnableExtensions
cd /d "%~dp0\.."
echo ============================================================
echo  CursorFlow - Windows 11 one-time setup (no admin required)
echo ============================================================

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found. Install Node.js LTS from https://nodejs.org and re-run.
  exit /b 1
)
for /f "delims=" %%v in ('node --version') do echo [ok] Node.js %%v

if not exist "node_modules" (
  echo [setup] Installing npm dependencies ...
  call npm install --no-audit --no-fund
  if errorlevel 1 exit /b 1
)

echo [setup] Ensuring portable FFmpeg in .\bin ...
call node scripts\ensure_ffmpeg.mjs
if errorlevel 1 exit /b 1

echo [setup] Compiling Win32 telemetry helper with inbox csc.exe ...
call node scripts\compile_telemetry.mjs
if errorlevel 1 exit /b 1

echo [setup] Done. Launch with run_cursorflow.bat
exit /b 0
