/* MEDMAR – noyau de calcul, sans interface. Testé sous Node contre le moteur Python (tests/). */
(function (root) {
  "use strict";
  const R = 3440.065, rad = x => x * Math.PI / 180;
  // Facteurs CO2 (t/t) et pouvoirs calorifiques (kJ/kg) : ceux de modules.py, OMI MEPC.364(79)
  const FUELS = {
    MGO: { nom: "MGO (0,10 % S)", fe: 3.206, lcv: 42700, soufre: true }, VLSFO: { nom: "VLSFO", fe: 3.151, lcv: 41200, soufre: false },
    HFO: { nom: "HFO", fe: 3.114, lcv: 40200, soufre: false }, GNL: { nom: "GNL", fe: 2.75, lcv: 48000, soufre: true }
  };
  const hav = (a, b) => {
    const p = rad(a[1]), r = rad(b[1]), s = Math.sin((r - p) / 2) ** 2 + Math.cos(p) * Math.cos(r) * Math.sin(rad(b[0] - a[0]) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  };
  const cap = (a, b) => (Math.atan2(rad(b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2)), rad(b[1] - a[1])) * 180 / Math.PI + 360) % 360;
  /** Tempête SIMULÉE (mêmes paramètres que weather.storm) : hauteur (m) et direction de provenance. s = intensité. */
  const storm = (lat, lon, s = 1) => [5 * s * Math.exp(-(((lat - 36) / 2.5) ** 2 + ((lon - 13) / 4) ** 2)), 270];
  /** Bowditch : v0 - f·H² (H en pieds), plancher 20 % de v0. */
  const vitesse = (v0, hs, from, heading) => {
    const rel = Math.abs(((heading - from + 180) % 360 + 360) % 360 - 180), f = rel <= 45 ? .0248 : rel >= 135 ? .0083 : .0165;
    return Math.max(v0 - f * (hs * 3.28084) ** 2, .2 * v0);
  };
  function reseau(D) {
    const adj = new Map(), edge = new Map(), port = new Map(D.ports.map(p => [p.id, p]));
    for (const e of D.liaisons) {
      edge.set(e.a + "|" + e.b, e); edge.set(e.b + "|" + e.a, e);
      for (const [x, y] of [[e.a, e.b], [e.b, e.a]]) { if (!adj.has(x)) adj.set(x, []); adj.get(x).push([y, e]); }
    }
    return { adj, edge, port };
  }
  function geom(N, a, b) {
    const e = N.edge.get(a + "|" + b), g = e.g || [[N.port.get(e.a).lon, N.port.get(e.a).lat], [N.port.get(e.b).lon, N.port.get(e.b).lat]];
    return e.a === a ? g : [...g].reverse();
  }
  /** Dijkstra à tas binaire. cout(e,a,b) >= 0 ; bloque(port), garde(e) : filtres. */
  function dijkstra(N, s, t, cout, garde = () => true, ferme = new Set()) {
    if (!N.adj.has(s) || !N.adj.has(t) || ferme.has(s) || ferme.has(t)) return null;
    const dist = new Map([[s, 0]]), prev = new Map(), h = [[0, s]], done = new Set();
    const push = x => { let i = h.push(x) - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break;[h[p], h[i]] = [h[i], h[p]]; i = p; } };
    const pop = () => { const r = h[0], l = h.pop(); if (h.length) { h[0] = l; let i = 0; for (; ;) { let m = i, a = 2 * i + 1; if (a < h.length && h[a][0] < h[m][0]) m = a; if (a + 1 < h.length && h[a + 1][0] < h[m][0]) m = a + 1; if (m === i) break;[h[m], h[i]] = [h[i], h[m]]; i = m; } } return r; };
    while (h.length) {
      const [d, u] = pop(); if (done.has(u)) continue; done.add(u); if (u === t) break;
      for (const [v, e] of N.adj.get(u)) {
        if (done.has(v) || ferme.has(v) || !garde(e)) continue;
        const nd = d + cout(e, u, v); if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); push([nd, v]); }
      }
    }
    if (!dist.has(t)) return null;
    const p = [t]; while (p[0] !== s) p.unshift(prev.get(p[0])); return p;
  }
  /** Tronçons de 10 nm au plus, vagues lues au milieu (l'ancien code lisait le début de tronçons parfois > 100 nm). */
  function troncons(N, path, pas = 10) {
    const out = [];
    for (let i = 1; i < path.length; i++) {
      const g = geom(N, path[i - 1], path[i]), e = N.edge.get(path[i - 1] + "|" + path[i]); let L = 0; const s = [];
      for (let j = 1; j < g.length; j++) { const d = hav(g[j - 1], g[j]), n = Math.max(1, Math.ceil(d / pas)), c = cap(g[j - 1], g[j]); L += d; for (let k = 0; k < n; k++) { const f = (k + .5) / n; s.push([g[j - 1][0] + (g[j][0] - g[j - 1][0]) * f, g[j - 1][1] + (g[j][1] - g[j - 1][1]) * f, d / n, c]); } }
      for (const x of s) out.push([x[0], x[1], L ? x[2] * e.nm / L : 0, x[3]]); // ramené à la distance retenue
    }
    return out;
  }
  /** F = k v³ h + H h (t MGO), ramené au carburant choisi à énergie égale. Vagues : h s'allonge. */
  function perf(N, path, v, p) {
    const nm = path.slice(1).reduce((s, x, i) => s + N.edge.get(path[i] + "|" + x).nm, 0); let h = nm / v, expo = 0, hmax = 0;
    if (p.tempete) { h = 0; for (const [lon, lat, d, c] of troncons(N, path)) { const [hs, w] = storm(lat, lon, p.tempete), t = d / vitesse(v, hs, w, c); h += t; expo += hs * t; hmax = Math.max(hmax, hs); } }
    const f = FUELS[p.fuel], r = 42700 / f.lcv, prop = p.k * v ** 3 * h * r, hot = p.H * h * r, fuel = prop + hot;
    return { nm, v, h, prop, hot, fuel, cout: fuel * p.prix, co2: fuel * f.fe, expo, hmax };
  }
  const domine = (a, b, obj) => obj.every(o => +a[o].toFixed(6) <= +b[o].toFixed(6)) && obj.some(o => +a[o].toFixed(6) < +b[o].toFixed(6));
  function pareto(S, obj) { for (const s of S) { const d = S.find(x => domine(x, s, obj)); s.front = !d; s.par = d || null; } return S; }
  const permut = a => a.length < 2 ? [a] : a.flatMap((x, i) => permut([...a.slice(0, i), ...a.slice(i + 1)]).map(y => [x, ...y]));
  /** Chemins candidats, avec la raison pour laquelle chacun a été généré. */
  function candidats(N, p) {
    const ferme = new Set(p.fermes || []), garde = e => !p.sansC || e.cl !== "C", nm = e => e.nm, out = new Map();
    const add = (path, why) => { if (!path || new Set(path).size !== path.length) return; const k = path.join(">"); if (out.has(k)) out.get(k).why.push(why); else out.set(k, { path, why: [why] }); };
    if (p.de === p.a) return [];
    const dir = N.edge.get(p.de + "|" + p.a); if (dir && garde(dir) && !ferme.has(p.de) && !ferme.has(p.a)) add([p.de, p.a], "liaison directe");
    const court = dijkstra(N, p.de, p.a, nm, garde, ferme); add(court, "plus court chemin du graphe");
    add(dijkstra(N, p.de, p.a, e => e.t * 1000 + e.nm, garde, ferme), "moins de recouvrement terrestre");
    if (p.tempete) add(dijkstra(N, p.de, p.a, (e, a, b) => troncons(N, [a, b], 25).reduce((s, [lon, lat, d]) => s + storm(lat, lon, p.tempete)[0] * d, .02 * e.nm), garde, ferme), "moins d'exposition à la tempête simulée");
    const via = (p.via || []).filter(x => x !== p.de && x !== p.a && !ferme.has(x)).slice(0, 3);
    for (let m = 1; m < 1 << via.length; m++) {
      let best = null; const set = via.filter((_, i) => m >> i & 1);
      for (const o of permut(set)) {
        const pts = [p.de, ...o, p.a]; let path = [p.de];
        for (let i = 1; i < pts.length && path; i++) { const d = N.edge.get(pts[i - 1] + "|" + pts[i]), leg = d && garde(d) ? [pts[i - 1], pts[i]] : dijkstra(N, pts[i - 1], pts[i], nm, garde, ferme); path = leg ? [...path, ...leg.slice(1)] : null; }
        if (path && new Set(path).size === path.length) { const L = longueur(N, path); if (!best || L < best[0]) best = [L, path]; }
      }
      if (best) add(best[1], "escale : " + set.map(x => N.port.get(x).n).join(" + "));
    }
    if (court) { const pen = new Map(); let c = court; for (let i = 0; i < 6 && out.size < 9; i++) { for (let j = 1; j < c.length; j++) { const e = N.edge.get(c[j - 1] + "|" + c[j]); pen.set(e, (pen.get(e) || 1) * 1.25); } c = dijkstra(N, p.de, p.a, e => e.nm * (pen.get(e) || 1), garde, ferme); if (longueur(N, c) < 1.35 * longueur(N, court)) add(c, "variante (liaisons déjà utilisées pénalisées)"); } }
    const lim = court ? 1.5 * longueur(N, court) : Infinity; // détours > 1,5 fois écartés, sauf escales demandées
    return [...out.values()].map(r => ({ ...r, nm: longueur(N, r.path) })).filter(r => r.nm <= lim || r.why.some(w => /^(escale|liaison)/.test(w))).sort((a, b) => a.nm - b.nm || a.path.length - b.path.length).slice(0, 9).map((r, i) => ({ ...r, i, nom: "R" + (i + 1) }));
  }
  const longueur = (N, path) => path.slice(1).reduce((s, x, i) => s + N.edge.get(path[i] + "|" + x).nm, 0);
  function preuves(N, path) {
    const es = path.slice(1).map((x, i) => N.edge.get(path[i] + "|" + x));
    return { es, terre: es.reduce((s, e) => s + e.t, 0), A: es.filter(e => e.cl === "A").length, B: es.filter(e => e.cl === "B").length, C: es.filter(e => e.cl === "C").length, droits: es.filter(e => e.k === "C").length };
  }
  function solutions(N, p) {
    const routes = candidats(N, p), obj = p.tempete ? ["fuel", "h", "expo"] : ["fuel", "h"], S = [];
    for (const r of routes) for (let v = p.vmin; v <= p.vmax; v++) S.push({ id: r.i + "-" + v, r: r.i, nom: r.nom, ...perf(N, r.path, v, p) });
    pareto(S, obj); score(S, p.poids); return { routes, S, obj };
  }
  /** Score = moyenne pondérée des critères normalisés min–max. 0 = meilleur. */
  function score(S, w) {
    const crit = [["fuel", w.fuel], ["h", w.h], ["expo", w.expo]], tot = crit.reduce((s, c) => s + c[1], 0) || 1;
    const b = Object.fromEntries(crit.map(([c]) => [c, [Math.min(...S.map(s => s[c])), Math.max(...S.map(s => s[c]))]]));
    for (const s of S) s.score = crit.reduce((a, [c, x]) => a + (b[c][1] > b[c][0] ? x * (s[c] - b[c][0]) / (b[c][1] - b[c][0]) : 0), 0) / tot;
    return S;
  }
  /** Règle tirant d'eau : tirant + marge UKC <= profondeur documentée. Une donnée absente ne donne jamais « compatible ». */
  function ukc(tirant, marge, prof, source) {
    if (![tirant, marge, prof].every(x => typeof x === "number" && isFinite(x) && x >= 0) || !tirant || !prof) return { statut: "inconnue", requis: tirant > 0 && marge >= 0 ? tirant + marge : null };
    const requis = +(tirant + marge).toFixed(3); if (requis > prof) return { statut: "incompatible", requis };
    return { statut: source ? "compatible" : "a_verifier", requis };
  }
  const api = { R, FUELS, hav, cap, storm, vitesse, reseau, geom, dijkstra, troncons, perf, pareto, domine, candidats, longueur, preuves, solutions, score, ukc };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Core = api;
})(typeof window !== "undefined" ? window : globalThis);
