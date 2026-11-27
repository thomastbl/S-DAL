#!/bin/sh
# Ouvre l'assistant S-DAL (nouveau projet, projet existant, tableaux de bord). Double-clic (macOS : fichier .command) ou « sh » dans un terminal.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js est introuvable sur cet ordinateur."
  echo "Installe-le depuis https://nodejs.org puis relance ce fichier."
  printf "Appuie sur Entrée pour fermer. "; read -r _
  exit 1
fi
node tools/assistant.mjs
status=$?
if [ "$status" -ne 0 ]; then printf "Appuie sur Entrée pour fermer. "; read -r _; fi
exit "$status"
