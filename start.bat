@echo off
rem LP Room - serves the web\ folder at http://localhost:8770 and opens the browser.
rem Stop: press Ctrl+C in this window, or close it.
setlocal
if "%PORT%"=="" set PORT=8770
cd /d "%~dp0web"

where py >nul 2>nul && (set PY=py -3) || (
  where python >nul 2>nul && (set PY=python) || (
    echo Python 3 is required: https://www.python.org/downloads/
    pause
    exit /b 1
  )
)

echo LP Room -^> http://localhost:%PORT%   (press Ctrl+C to stop)
start "" http://localhost:%PORT%
%PY% -m http.server %PORT% --bind 127.0.0.1
pause
