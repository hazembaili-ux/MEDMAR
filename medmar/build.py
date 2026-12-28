"""MEDMAR : construit medmar.html (autonome, hors ligne) à partir des CSV. Lecture seule sur data/.

    python medmar/build.py

Le calcul des données est séparé du serveur (serve.py), qui ne fait que servir le fichier produit.
"""
import base64, datetime as dt, json, math, os, sys
from pathlib import Path
import networkx as nx, pandas as pd, shapely
from shapely.geometry import shape, Point

ICI = Path(__file__).resolve().parent
RACINE = ICI.parent
DATA = RACINE / "data"
R_NM = 3440.065


def hav(a, b):
    """Distance orthodromique en milles nautiques, a et b = (lon, lat) en degrés."""
    (q, p), (s, r) = [(math.radians(x), math.radians(y)) for x, y in (a, b)]
    return 2 * R_NM * math.asin(math.sqrt(math.sin((r - p) / 2) ** 2 + math.cos(p) * math.cos(r) * math.sin((s - q) / 2) ** 2))


def nf(x):
    return f"{x:,}".replace(",", " ")


def cotes():
    u = shapely.union_all([shape(f["geometry"]) for f in json.loads((DATA / "ne_50m_land.geojson").read_text())["features"]])
    return shapely.clip_by_rect(u, -12, 25, 45, 50)


def construire():
    P = pd.read_csv(DATA / "ports.csv", keep_default_na=False, na_values=[""])
    R = pd.read_csv(DATA / "maritime_routes.csv")
    C = pd.read_csv(DATA / "maritime_routes_corrigees.csv").set_index("route_id")
    REG = pd.read_csv(DATA / "regulations.csv")
    GEO = json.loads((DATA / "geometries_pivots.json").read_text())
    terre = cotes()
    trait = terre.boundary
    shapely.prepare(trait)
    anomalies = []

    def anom(table, cle, controle, gravite, mesure, impact, origine, action, statut="ouverte"):
        anomalies.append(dict(table=table, cle=str(cle), controle=controle, gravite=gravite, mesure=mesure,
                              impact=impact, origine=origine, action=action, statut=statut))

    # --- ports
    G = nx.Graph()
    G.add_edges_from(zip(R.origin_port_id, R.dest_port_id))
    comps = sorted(nx.connected_components(G), key=len, reverse=True)
    comp = {p: i for i, c in enumerate(comps) for p in c}
    btw = nx.betweenness_centrality(G)
    dup = P.duplicated(["latitude", "longitude"], keep=False)
    ports = []
    for r, d in zip(P.itertuples(), dup):
        pt = Point(r.longitude, r.latitude)
        # distance au trait de côte : approximation par le point le plus proche en degrés corrigés
        q = shapely.shortest_line(pt, trait).coords[-1]
        cote = hav((r.longitude, r.latitude), q)
        dedans = bool(terre.contains(pt))
        if dedans and cote > 5:
            anom("ports", r.port_id, "Port à plus de 5 nm dans les terres", "Moyenne", f"{cote:.1f} nm de la côte",
                 "Raccord port–réseau et recouvrement terrestre faussés", "Coordonnées UN/LOCODE à la minute, port fluvial ou côte 1:50 M",
                 "Vérifier les coordonnées dans une source portuaire")
        if d:
            anom("ports", r.port_id, "Coordonnées identiques à un autre port", "Faible", f"{r.latitude}, {r.longitude}",
                 "Liaison de longueur nulle possible", "UN/LOCODE", "Vérifier s'il s'agit du même site")
        ports.append(dict(id=r.port_id, n=r.name_ascii, nom=r.name, c=r.country_iso2, pays=r.country_name, lat=r.latitude, lon=r.longitude,
                          st=r.un_status if isinstance(r.un_status, str) else None, fn=r.un_function, cote=round(cote, 1), terre=dedans,
                          comp=comp.get(r.port_id, -1), btw=round(btw.get(r.port_id, 0), 5), src=r.source, dt=r.retrieved_at))
        if r.port_id not in comp:
            anom("ports", r.port_id, "Port sans liaison", "Faible", "degré 0", "Aucun itinéraire possible", "Aucune liaison de cabotage à proximité",
                 "Ajouter une liaison documentée, sans en inventer")
    pos = {p["id"]: (p["lon"], p["lat"]) for p in ports}

    # --- liaisons
    liaisons = []
    for r in R.itertuples():
        c = C.loc[r.route_id]
        o, d = pos[r.origin_port_id], pos[r.dest_port_id]
        line = GEO.get(f"{r.origin_port_id}|{r.dest_port_id}")
        gc = hav(o, d)
        lg = sum(hav(a, b) for a, b in zip(line, line[1:])) if line else gc
        nm = r.distance_nm + c.raccord_origine + c.raccord_destination
        hub = r.route_type == "hub_pair"
        if r.distance_nm < gc - .5:
            anom("maritime_routes", r.route_id, "Distance source sous l'orthodromie", "Critique", f"{r.distance_nm:.1f} nm < {gc:.1f} nm",
                 "Itinéraire artificiellement raccourci", "Raccord entre le port et le réseau absent de la source",
                 "Distance corrigée et utilisée dans les calculs", "corrigée")
        if c.classe == "C":
            anom("maritime_routes", r.route_id, "Plus de 10 nm sur terre", "Élevée", f"{c.terre_nm:.1f} nm sur {nm:.0f}",
                 "Tracé non navigable en l'état", "Segment droit (cabotage)" if not hub else "Réseau searoute grossier",
                 "Exclure du calcul ou retracer")
        liaisons.append(dict(id=r.route_id, a=r.origin_port_id, b=r.dest_port_id, k="P" if hub else "C", nm=round(nm, 2), src=r.distance_nm,
                             gc=round(gc, 2), t=c.terre_nm, cl=c.classe, ro=c.raccord_origine, rd=c.raccord_destination,
                             ec=round(lg - nm, 2), g=[[round(x, 3), round(y, 3)] for x, y in line] if line else None))

    # --- textes
    regs = []
    for r in REG.itertuples():
        url = r.official_url.strip()
        if url.endswith(","):
            anom("regulations", r.regulation_id, "URL officielle malformée", "Moyenne", url[-45:], "Source inaccessible au clic",
                 "Erreur de saisie", "Adresse corrigée à l'affichage", "corrigée")
        if pd.isna(r.entry_into_force):
            anom("regulations", r.regulation_id, "Date d'entrée en vigueur absente", "Moyenne", "vide", "Applicabilité non démontrable",
                 "Date non relevée", "Relever la date sur le texte officiel")
        regs.append(dict(id=r.regulation_id, n=r.short_name, titre=r.title, org=r.issuing_body, zone=r.zone, ad=None if pd.isna(r.adoption_date) else str(r.adoption_date),
                         ev=None if pd.isna(r.entry_into_force) else str(r.entry_into_force), st=r.status, res=r.summary_fr, url=url.rstrip(",")))

    # --- qualité : part de lignes conformes par contrôle ; None = non mesurable
    n = lambda t, k: sum(a["table"] == t and a["controle"].startswith(k) for a in anomalies)
    pc = lambda bad, tot: round(100 * (1 - bad / tot), 1)
    req = {"ports": ["port_id", "latitude", "longitude", "country_iso2"], "maritime_routes": ["route_id", "origin_port_id", "dest_port_id", "distance_nm"],
           "regulations": ["regulation_id", "short_name", "issuing_body"]}
    T = {"ports": P, "maritime_routes": R, "regulations": REG}
    orph = int((~R.origin_port_id.isin(P.port_id) | ~R.dest_port_id.isin(P.port_id)).sum())
    km = int(((R.distance_nm * 1.852 - R.distance_km).abs() > (.01 * R.distance_km).clip(lower=1)).sum())
    qual = {t: {"Lignes": len(d), "Champs requis": round(100 * float(d[req[t]].notna().mean().mean()), 1),
                "Toutes colonnes": round(100 * float(d.notna().mean().mean()), 1), "Unicité": pc(int(d[req[t][0]].duplicated().sum()), len(d))} for t, d in T.items()}
    qual["ports"].update({"Clés étrangères": None, "Cohérence": pc(int(((P.latitude.abs() > 90) | (P.longitude.abs() > 180)).sum()), len(P)), "Position plausible": pc(n("ports", "Port à plus"), len(P)), "Preuve externe": 0.0})
    qual["maritime_routes"].update({"Clés étrangères": pc(orph, len(R)), "Cohérence": pc(km + n("maritime_routes", "Distance"), len(R)), "Position plausible": pc(n("maritime_routes", "Plus de"), len(R)), "Preuve externe": 0.0})
    qual["regulations"].update({"Clés étrangères": None, "Cohérence": pc(n("regulations", "URL"), len(REG)), "Position plausible": None, "Preuve externe": round(100 * float(REG.url_http_status.notna().mean()), 1)})
    for t in ("ships", "ais_positions", "port_calls", "weather"):
        f = DATA / f"{t}.csv"
        nb = len(pd.read_csv(f)) if f.exists() else 0
        qual[t] = {"Lignes": nb}
        if not nb:
            anom(t, t, "Aucune donnée collectée", "Élevée", "0 ligne", {"ships": "Aucune compatibilité navire–port démontrable", "ais_positions": "Aucune validation par trajets réels", "port_calls": "Aucun trafic portuaire", "weather": "Aucune exposition réelle calculable"}[t], "Collecte à venir", "Collecter ces données")
    vides = [c for c in ("wpi_id", "harbor_size", "harbor_type", "channel_depth_m") if P[c].isna().all()]
    if vides:
        anom("ports", "channel_depth_m", "Profondeurs, taille et type des ports absents", "Critique", f"0 port sur {nf(len(P))}", "Contrôle du tirant d'eau impossible pour tous les ports", "Non fournis par UN/LOCODE", "Ajouter une source de profondeur documentée")
    manq = {t: {c: round(100 * float(v), 1) for c, v in d.isna().mean().items() if v > 0} for t, d in T.items()}

    polys = [p for p in shapely.get_parts(terre.simplify(.012)) if p.geom_type == "Polygon" and p.area > .0004]
    land = [[[round(x, 2), round(y, 2)] for x, y in ring.coords] for p in polys for ring in (p.exterior, *[i for i in p.interiors if i.length > .4])]
    return dict(genere=dt.datetime.now().astimezone().isoformat(timespec="seconds"), ports=ports, liaisons=liaisons, regs=regs, land=land,
                anomalies=anomalies, qualite=qual, manquants=manq, composantes=[len(c) for c in comps],
                collecte=dict(ports=str(P.retrieved_at.max()), maritime_routes=str(R.retrieved_at.max()), regulations=str(REG.retrieved_at.max())))


def assembler(D):
    lire = lambda f: (ICI / f).read_text(encoding="utf-8")
    font = lambda w: base64.b64encode((ICI / "fonts" / f"barlow-{w}.woff2").read_bytes()).decode()
    js = json.dumps(D, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    page = lire("gabarit.html")
    for k, v in {"/*FONT400*/": font(400), "/*FONT600*/": font(600), "/*STYLE*/": lire("style.css"), "/*DATA*/": js, "/*CORE*/": lire("core.js"), "/*DECISION*/": lire("decision.js"), "/*LAB*/": lire("lab.js"), "/*APP*/": lire("app.js")}.items():
        page = page.replace(k, v)
    return page


if __name__ == "__main__":
    D = construire()
    (ICI / "donnees.json").write_text(json.dumps(D, ensure_ascii=False), encoding="utf-8")
    if "--donnees" not in sys.argv:
        tmp = RACINE / "medmar.html.tmp"
        tmp.write_text(assembler(D), encoding="utf-8")
        os.replace(tmp, RACINE / "medmar.html")  # écriture atomique : jamais de page à moitié écrite
    print(len(D["ports"]), "ports,", len(D["liaisons"]), "liaisons,", len(D["anomalies"]), "anomalies ;", pd.Series([a["controle"] for a in D["anomalies"]]).value_counts().to_dict())
