@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Creating Python virtual environment...
  python -m venv .venv
  if errorlevel 1 goto :error
)
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r requirements.txt
if errorlevel 1 goto :error
echo.
echo Starting Rora Jewels at http://127.0.0.1:8010
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8010
goto :eof
:error
echo Setup did not complete. Make sure Python is available as the "python" command, then try again.
pause
