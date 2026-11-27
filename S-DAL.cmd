@echo off
title S-DAL
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node tools\assistant.mjs
if errorlevel 1 pause
exit /b

:nonode
echo Node.js est introuvable sur cet ordinateur.
echo Installe-le depuis https://nodejs.org puis relance ce fichier.
pause
