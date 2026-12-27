@echo off
setlocal
cd /d "%~dp0.."
where node.exe >nul 2>&1
if errorlevel 1 (
  for /f "delims=" %%D in ('powershell.exe -NoProfile -Command "(Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime).InstallLocation"') do set "PATH=%%D\dependencies\node\bin;%PATH%"
)
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 22 or newer.
  pause
  exit /b 1
)
rem Parse the whole launch block before setup runs so cmd never resumes at a stale file offset.
(
  node.exe "scripts\minigames-setup.mjs"
  if errorlevel 1 (
    pause
    exit /b 1
  )
  pause
  exit /b 0
)
