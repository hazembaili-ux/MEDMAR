# MEDMAR
Aide à la décision pour le transport maritime en Méditerranée.

## Application autonome
**Ouvrir l'application :** double-cliquer `medmar.html`. Aucune installation, aucune connexion.
Avec le serveur local historique sous Windows : `./demarrer.ps1`, puis http://127.0.0.1:8080.

Cette ouverture autonome conserve le graphe local construit depuis les données embarquées. La connexion Neo4j réelle nécessite le backend décrit ci-dessous.

## Architecture Neo4j
- `api.py` : API FastAPI, connexion au serveur Neo4j et import idempotent.
- `neo4j-client.js` : panneau de connexion et lecture du graphe distant.
- `medmar/donnees.json` : source de l'import (ports, liaisons et textes).
- Nœuds : `Port`, `Country`, `Regulation`, `Zone`.
- Relations : `ROUTE_TO`, `LOCATED_IN`, `APPLIES_IN`.

### 1. Créer une base Neo4j
Créer une instance Neo4j AuraDB ou utiliser une instance Neo4j accessible depuis Internet. Relever l'URI Bolt, le nom d'utilisateur et le mot de passe. Ne jamais intégrer ces identifiants dans le HTML ou le JavaScript.

### 2. Démarrer en local
Copier `.env.example` vers `.env`, puis renseigner `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD`, `NEO4J_DATABASE` et un jeton aléatoire fort `NEO4J_SYNC_TOKEN`.
Installer et lancer :

```bash
pip install -r requirements.txt
uvicorn api:app --reload
```

Ouvrir http://127.0.0.1:8000. Dans Réseau et données > Graphe, utiliser le panneau « Base de données Neo4j ». Saisir le jeton pour lancer l'import initial, puis charger un sous-graphe.

### 3. Déployer sur Render
Créer un Blueprint depuis ce dépôt et sa branche de déploiement. Render détecte `render.yaml`.
Dans les variables d'environnement du service, ajouter :
- `NEO4J_URI`
- `NEO4J_USER`
- `NEO4J_PASSWORD` (secret)
- `NEO4J_DATABASE` (généralement `neo4j`)
- `NEO4J_SYNC_TOKEN` (secret, long et aléatoire)

Redéployer, ouvrir `/api/health` et vérifier que `neo4j` vaut `connected`. Lancer ensuite l'import depuis le panneau Neo4j. Le jeton est transmis dans l'en-tête HTTPS `X-Sync-Token` et n'est pas stocké dans le navigateur.

### Endpoints
- `GET /api/health` : état du backend et de Neo4j.
- `POST /api/neo4j/sync` : import initial protégé par `X-Sync-Token`.
- `GET /api/neo4j/graph?center=FRMRS&depth=1` : lecture d'un sous-graphe.

L'import utilise `MERGE` et des contraintes d'unicité pour pouvoir être relancé sans recréer les mêmes entités. Les données absentes (AIS, escales, météo réelle, navires) ne sont pas inventées ni importées.

## Guide et données
**Guide :** `docs/Guide_utilisateur.pdf`

| Dossier | Contenu |
|---|---|
| `medmar.html` | Application autonome |
| `api.py` | Backend et API Neo4j |
| `neo4j-client.js` | Client de consultation Neo4j |
| `docs/` | Guide utilisateur |
| `data/` | Ports, liaisons, textes, traits de côte |
| `medmar/` | Sources et données intégrées de l'application |
| `interne/` | Tests et notes internes, à ne pas joindre à une remise utilisateur |

Après une modification des CSV/JSON sources : `pip install -r requirements.txt`, puis `python medmar/build.py`. Pour mettre à jour la base distante, redéployer puis relancer l'import depuis l'interface.
