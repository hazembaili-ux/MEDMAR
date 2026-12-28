# Demarre la plateforme. Aucun calcul, aucun fichier ecrit.
Set-Location $PSScriptRoot
python medmar/serve.py --port 8080 --open-browser
