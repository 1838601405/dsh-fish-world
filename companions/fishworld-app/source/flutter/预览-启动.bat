@echo off
setlocal
cd /d "%~dp0"
set "URL=http://127.0.0.1:8899/dsh-fish-world/fishworld/"
where python >nul 2>nul
if errorlevel 1 (
  where py >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Python not found in PATH.
    pause
    exit /b 1
  )
  set "PY=py -3"
) else (
  set "PY=python"
)
echo Preview: %URL%
echo Close this window to stop the server.
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 1; Start-Process '%URL%'"
%PY% "%~dp0preview-server.py"
if errorlevel 1 (
  echo [ERROR] preview server failed. Check whether port 8899 is already in use.
  pause
)
