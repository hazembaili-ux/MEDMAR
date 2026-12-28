# MEDMAR
Aide à la décision pour le transport maritime en Méditerranée.

**Ouvrir l'application :** double-cliquer `medmar.html`. Aucune installation, aucune connexion.
Avec un serveur local sous Windows : `./demarrer.ps1`, puis http://127.0.0.1:8080.

**Guide :** `docs/Guide_utilisateur.pdf`

| Dossier | Contenu |
|---|---|
| `medmar.html` | L'application |
| `docs/` | Guide utilisateur |
| `data/` | Ports, liaisons, textes, traits de côte |
| `medmar/` | Sources de l'application |
| `interne/` | Tests, outils et notes de développement, à ne pas joindre à une remise utilisateur |

Après une modification de `data/` : `pip install -r requirements.txt`, puis `python medmar/build.py`.
