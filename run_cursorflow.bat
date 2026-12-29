@echo off
setlocal EnableExtensions
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is required. Install Node.js LTS from https://nodejs.org and double-click again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [CursorFlow] Installing dependencies ...
  call npm install --no-audit --no-fund
  if errorlevel 1 ( pause & exit /b 1 )
)

if not exist "bin\ffmpeg.exe" (
  echo [CursorFlow] Fetching portable FFmpeg ...
  call node scripts\ensure_ffmpeg.mjs
  if errorlevel 1 ( pause & exit /b 1 )
)

if not exist "native\CursorTelemetry.exe" (
  echo [CursorFlow] Compiling telemetry helper ...
  call node scripts\compile_telemetry.mjs
  if errorlevel 1 ( pause & exit /b 1 )
)

if not exist "dist-electron\main.cjs" (
  echo [CursorFlow] Building application ...
  call npm run build
  if errorlevel 1 ( pause & exit /b 1 )
)

echo [CursorFlow] Starting ...
call npx electron .
if errorlevel 1 pause
exit /b 0
