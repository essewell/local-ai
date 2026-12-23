@echo off
echo Downloading the model (about 4.3 GB). Leave this window open.
set "OLLAMA=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
if not exist "%OLLAMA%" set "OLLAMA=ollama"
"%OLLAMA%" pull gemma4:e2b-it-qat
if errorlevel 1 (echo Something went wrong. Is Ollama installed and running?) else (echo Done. You can close this window.)
pause
