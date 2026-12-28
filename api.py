"""Backend MEDMAR : API Neo4j et diffusion de l'application statique.

Variables d'environnement :
NEO4J_URI, NEO4J_USER, NEO4J_PASSWORD, NEO4J_DATABASE (optionnel),
NEO4J_SYNC_TOKEN (obligatoire pour autoriser l'import initial).
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse
from neo4j import GraphDatabase
from neo4j.exceptions import Neo4jError

ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "medmar" / "donnees.json"
APP_FILE = ROOT / "medmar.html"

app = FastAPI(title="MEDMAR API", version="1.0.0")
_driver = None


def neo4j_configured() -> bool:
    return all(os.getenv(k) for k in ("NEO4J_URI", "NEO4J_USER", "NEO4J_PASSWORD"))


def driver():
    global _driver
    if not neo4j_configured():
        raise HTTPException(status_code=503, detail="Neo4j n'est pas configuré sur le serveur.")
    if _driver is None:
        _driver = GraphDatabase.driver(
            os.environ["NEO4J_URI"],
            auth=(os.environ["NEO4J_USER"], os.environ["NEO4J_PASSWORD"]),
            connection_timeout=8,
            max_connection_lifetime=300,
        )
    return _driver


def database_name() -> str:
    return os.getenv("NEO4J_DATABASE", "neo4j")


@app.get("/")
def home():
    if not APP_FILE.exists():
        raise HTTPException(status_code=404, detail="medmar.html introuvable.")
    html = APP_FILE.read_text(encoding="utf-8")
    tag = '<script src="/neo4j-client.js" defer></script>'
    if tag not in html:
        html = html.replace("</body>", tag + "</body>")
    return HTMLResponse(html)


@app.get("/api/health")
def health():
    if not neo4j_configured():
        return {"application": "ok", "neo4j": "not_configured", "message": "Ajoutez NEO4J_URI, NEO4J_USER et NEO4J_PASSWORD."}
    try:
        with driver().session(database=database_name()) as session:
            record = session.run(
                "MATCH (p:Port) WITH count(p) AS ports "
                "OPTIONAL MATCH ()-[r:ROUTE_TO]->() "
                "RETURN ports, count(r) AS routes"
            ).single()
        return {
            "application": "ok",
            "neo4j": "connected",
            "database": database_name(),
            "ports": record["ports"],
            "routes": record["routes"],
        }
    except Exception as exc:
        return {"application": "ok", "neo4j": "error", "message": str(exc)[:300]}


@app.post("/api/neo4j/sync")
def sync_graph(x_sync_token: str | None = Header(default=None)):
    expected = os.getenv("NEO4J_SYNC_TOKEN")
    if not expected:
        raise HTTPException(status_code=503, detail="NEO4J_SYNC_TOKEN doit être défini côté serveur avant l'import.")
    if not x_sync_token or x_sync_token != expected:
        raise HTTPException(status_code=401, detail="Jeton d'import absent ou incorrect.")
    if not DATA_FILE.exists():
        raise HTTPException(status_code=500, detail="medmar/donnees.json introuvable.")
    try:
        data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        ports = data.get("ports", [])
        routes = data.get("liaisons", [])
        regulations = data.get("regs", [])
        with driver().session(database=database_name()) as session:
            session.run("CREATE CONSTRAINT port_id IF NOT EXISTS FOR (n:Port) REQUIRE n.id IS UNIQUE")
            session.run("CREATE CONSTRAINT country_iso2 IF NOT EXISTS FOR (n:Country) REQUIRE n.iso2 IS UNIQUE")
            session.run("CREATE CONSTRAINT regulation_id IF NOT EXISTS FOR (n:Regulation) REQUIRE n.id IS UNIQUE")
            session.run("CREATE CONSTRAINT zone_name IF NOT EXISTS FOR (n:Zone) REQUIRE n.name IS UNIQUE")
            session.run(
                "UNWIND $rows AS row MERGE (p:Port {id: row.id}) "
                "SET p.name=row.n, p.display_name=row.nom, p.country_code=row.c, "
                "p.country=row.pays, p.latitude=row.lat, p.longitude=row.lon, "
                "p.un_status=row.st, p.source=row.src "
                "MERGE (c:Country {iso2: row.c}) SET c.name=row.pays "
                "MERGE (p)-[:LOCATED_IN]->(c)",
                rows=ports,
            )
            session.run(
                "UNWIND $rows AS row MATCH (a:Port {id: row.a}) MATCH (b:Port {id: row.b}) "
                "MERGE (a)-[r:ROUTE_TO {id: row.id}]->(b) "
                "SET r.distance_nm=row.nm, r.source_distance_nm=row.src, "
                "r.route_kind=row.k, r.land_nm=row.t, r.quality_class=row.cl",
                rows=routes,
            )
            session.run("MERGE (z:Zone {name:'Mediterranean Sea'})")
            session.run(
                "UNWIND $rows AS row MERGE (r:Regulation {id: row.id}) "
                "SET r.name=row.n, r.title=row.titre, r.issuer=row.org, "
                "r.zone=row.zone, r.entry_into_force=row.ev, r.url=row.url, r.summary=row.res "
                "WITH r MATCH (z:Zone {name:'Mediterranean Sea'}) "
                "MERGE (r)-[:APPLIES_IN]->(z)",
                rows=regulations,
            )
            counts = session.run(
                "MATCH (p:Port) WITH count(p) AS ports "
                "OPTIONAL MATCH ()-[r:ROUTE_TO]->() "
                "RETURN ports, count(r) AS routes"
            ).single()
        return {
            "status": "success",
            "imported": {"ports_from_source": len(ports), "routes_from_source": len(routes), "regulations_from_source": len(regulations)},
            "database": {"ports": counts["ports"], "routes": counts["routes"]},
            "message": "Import idempotent terminé. Les nœuds et relations ont été fusionnés par identifiant.",
        }
    except (Neo4jError, OSError, ValueError, KeyError) as exc:
        raise HTTPException(status_code=500, detail=f"Échec de l'import Neo4j : {str(exc)[:400]}") from exc


@app.get("/api/neo4j/graph")
def read_graph(
    center: str = Query(default="FRMRS", min_length=5, max_length=5, pattern="^[A-Z0-9]{5}$"),
    depth: int = Query(default=1, ge=1, le=2),
):
    try:
        upper = 1 if depth == 1 else 2
        with driver().session(database=database_name()) as session:
            nodes = list(session.run(
                f"MATCH (p:Port {{id: $center}}) "
                f"OPTIONAL MATCH (p)-[:ROUTE_TO*1..{upper}]-(q:Port) "
                "WITH collect(DISTINCT q) + collect(DISTINCT p) AS ports "
                "UNWIND ports AS port OPTIONAL MATCH (port)-[:LOCATED_IN]->(country:Country) "
                "WITH collect(DISTINCT port) + collect(DISTINCT country) AS ns "
                "UNWIND ns AS n RETURN DISTINCT labels(n) AS labels, properties(n) AS properties "
                "LIMIT 180",
                center=center,
            ))
            edges = list(session.run(
                f"MATCH (p:Port {{id: $center}}) "
                f"OPTIONAL MATCH path=(p)-[:ROUTE_TO*1..{upper}]-(q:Port) "
                "UNWIND relationships(path) AS r "
                "RETURN DISTINCT type(r) AS type, startNode(r).id AS source, "
                "endNode(r).id AS target, properties(r) AS properties LIMIT 300",
                center=center,
            ))
        return {
            "center": center,
            "depth": depth,
            "nodes": [{"labels": row["labels"], "properties": dict(row["properties"])} for row in nodes],
            "relationships": [
                {"type": row["type"], "source": row["source"], "target": row["target"], "properties": dict(row["properties"])}
                for row in edges
            ],
        }
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Lecture Neo4j impossible : {str(exc)[:300]}") from exc


@app.on_event("shutdown")
def close_driver():
    global _driver
    if _driver is not None:
        _driver.close()
        _driver = None

 
@app.get("/neo4j-client.js")
def neo4j_client():
    path = ROOT / "neo4j-client.js"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Client Neo4j introuvable.")
    return FileResponse(path, media_type="application/javascript")
