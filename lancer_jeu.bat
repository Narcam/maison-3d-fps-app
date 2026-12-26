@chcp 65001 >nul
@echo off
setlocal
cd /d "%~dp0"
echo Lancement de Maison 3D sur http://localhost:5176 ...
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:5176"
call npm run dev
endlocal
