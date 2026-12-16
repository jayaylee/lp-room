@echo off
rem LP Room - serves the web\ folder at http://localhost:8770 and opens the browser.
rem   start.bat        only this computer
rem   start.bat lan    also others on the same network (lab / home Wi-Fi)
rem Stop: press Ctrl+C in this window, or close it.
setlocal
if "%PORT%"=="" set PORT=8770
set HOST=127.0.0.1
if /i "%~1"=="lan" set HOST=0.0.0.0
if /i "%~1"=="--lan" set HOST=0.0.0.0
cd /d "%~dp0web"

where py >nul 2>nul && (set PY=py -3) || (
  where python >nul 2>nul && (set PY=python) || (
    echo Python 3 is required: https://www.python.org/downloads/
    pause
    exit /b 1
  )
)

echo LP Room -^> http://localhost:%PORT%   (press Ctrl+C to stop)
if "%HOST%"=="0.0.0.0" (
  echo.
  echo Others on the same network open http://THIS-PC-IP:%PORT%
  echo Find THIS-PC-IP as "IPv4 Address" below:
  ipconfig | findstr /c:"IPv4"
  echo.
)
start "" http://localhost:%PORT%
%PY% -m http.server %PORT% --bind %HOST%
pause
