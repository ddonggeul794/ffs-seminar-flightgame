@echo off
rem Gyro plane game launcher.
rem   PC game  : http://localhost:8000/
rem   Phone    : https://<hotspot IP>:8443/phone  (QR code is shown in the game)
rem Closing this window stops the server.
cd /d "%~dp0"
python -c "import aiohttp, cryptography" 2>nul || python -m pip install -r server\requirements.txt
start "" http://localhost:8000/
python server\server.py
pause
