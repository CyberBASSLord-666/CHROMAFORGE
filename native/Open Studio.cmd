@echo off
setlocal
pushd "%~dp0.." || exit /b 1
if exist ".chroma-native\Scripts\python.exe" (
    ".chroma-native\Scripts\python.exe" native\companion.py %*
) else (
    where py >nul 2>nul
    if errorlevel 1 (
        echo Install 64-bit Python 3.12 with the Python launcher, then reopen Open Studio.
        echo See docs\NATIVE-PLUGINS.md for the setup commands.
        pause
        exit /b 1
    )
    py -3 native\companion.py %*
)
set "result=%errorlevel%"
popd
if not "%result%"=="0" pause
exit /b %result%
