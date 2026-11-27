@echo off
title Tableau de bord
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node tools\dashboard.mjs
if errorlevel 1 pause
exit /b

:nonode
echo Node.js est introuvable sur cet ordinateur.
echo Installe-le depuis https://nodejs.org puis relance ce fichier.
pause
