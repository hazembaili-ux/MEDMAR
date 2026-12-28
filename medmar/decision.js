/* MEDMAR – méthodes AHP et TOPSIS, et écriture du rapport PDF. Sans interface, testé sous Node. */
(function (root) {
  "use strict";
  const RI = [0, 0, 0, .58, .9, 1.12, 1.24, 1.32, 1.41, 1.45]; // indice aléatoire de Saaty, selon l'ordre de la matrice
  const SEUIL_CR = .1;

  /** Matrice réciproque à partir des comparaisons du triangle supérieur : juge(i, j) = importance de i face à j. */
  function matrice(n, juge) {
    const A = Array.from({ length: n }, () => Array(n).fill(1));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const a = juge(i, j); if (!(a > 0) || !isFinite(a)) throw Error("Comparaison invalide."); A[i][j] = a; A[j][i] = 1 / a; }
    return A;
  }
  /** Vecteur de priorités (vecteur propre principal), lambda max, CI, CR et comparaison la moins cohérente. */
  function ahp(A) {
    const n = A.length; let w = Array(n).fill(1 / n);
    for (let k = 0; k < 500; k++) { const v = A.map(l => l.reduce((s, a, j) => s + a * w[j], 0)), t = v.reduce((a, b) => a + b, 0), u = v.map(x => x / t), e = Math.max(...u.map((x, i) => Math.abs(x - w[i]))); w = u; if (e < 1e-13) break; }
    const Aw = A.map(l => l.reduce((s, a, j) => s + a * w[j], 0)), lambda = Aw.reduce((s, x, i) => s + x / w[i], 0) / n;
    const CI = n > 1 ? Math.max(0, (lambda - n) / (n - 1)) : 0, CR = RI[n] ? CI / RI[n] : 0; let pire = null;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const e = Math.abs(Math.log(A[i][j] * w[j] / w[i])); if (!pire || e > pire.ecart) pire = { i, j, ecart: e, suggere: w[i] / w[j] }; }
    return { w, lambda, CI, CR, RI: RI[n], coherent: CR < SEUIL_CR, pire };
  }
  /** Poids ramenés à un total de 1. Un critère sans donnée reçoit null et son poids est réparti sur les autres. */
  function normaliser(poids, dispo = poids.map(() => true)) {
    const t = poids.reduce((s, p, i) => s + (dispo[i] ? Math.max(0, +p || 0) : 0), 0);
    return poids.map((p, i) => !dispo[i] ? null : t > 0 ? Math.max(0, +p || 0) / t : null);
  }
  /** TOPSIS. X : alternatives × critères ; w : poids (somme 1) ; sens : "min" ou "max". */
  function topsis(X, w, sens) {
    if (X.length < 2) throw Error("TOPSIS demande au moins deux alternatives.");
    if (X.some(l => l.some(x => typeof x !== "number" || !isFinite(x)))) throw Error("Une valeur manque dans la matrice de décision.");
    const m = w.length, norme = [...Array(m).keys()].map(j => Math.sqrt(X.reduce((s, l) => s + l[j] ** 2, 0)));
    const R = X.map(l => l.map((x, j) => norme[j] ? x / norme[j] : 0)), V = R.map(l => l.map((x, j) => x * w[j]));
    const ext = (j, f) => f(...V.map(l => l[j])), plus = w.map((_, j) => ext(j, sens[j] === "max" ? Math.max : Math.min)), moins = w.map((_, j) => ext(j, sens[j] === "max" ? Math.min : Math.max));
    const dist = (l, p) => Math.sqrt(l.reduce((s, x, j) => s + (x - p[j]) ** 2, 0)), dP = V.map(l => dist(l, plus)), dM = V.map(l => dist(l, moins));
    const C = dP.map((d, i) => d + dM[i] > 1e-15 ? dM[i] / (d + dM[i]) : null); // null : alternatives indiscernables
    const ordre = C.map((_, i) => i).sort((a, b) => (C[b] ?? 0) - (C[a] ?? 0) || a - b), rang = [];
    ordre.forEach((i, k) => rang[i] = k && Math.abs((C[i] ?? 0) - (C[ordre[k - 1]] ?? 0)) < 1e-9 ? rang[ordre[k - 1]] : k + 1);
    const ecart2 = V.map(l => l.map((x, j) => (x - plus[j]) ** 2)); // part de chaque critère dans la distance à l'idéal
    return { norme, R, V, plus, moins, dP, dM, C, ordre, rang, ecart2 };
  }
  /** Poids du critère j (les autres gardent leurs proportions) le plus proche de l'actuel qui change le premier. */
  function bascule(X, w, sens, j) {
    const tete = topsis(X, w, sens).ordre[0], reste = 1 - w[j]; let best = null; if (reste <= 0) return null;
    for (let k = 0; k <= 100; k++) { const p = k / 100, v = w.map((x, i) => i === j ? p : x * (1 - p) / reste), t = topsis(X, v, sens); if (t.rang[tete] !== 1 && (!best || Math.abs(p - w[j]) < Math.abs(best.poids - w[j]))) best = { poids: p, premier: t.ordre[0] }; }
    return best;
  }

  /* ---- PDF : texte, tableaux et barres en Helvetica, sans dépendance */
  const LARG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...Array(10).fill(556), 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  const REMP = { "’": "'", "‘": "'", "–": "\x96", "—": "\x97", "…": "\x85", "œ": "\x9c", "Œ": "\x8c", "€": "\x80", "₂": "2", "⁺": "+", "⁻": "-", "−": "-", "≤": "<=", "≥": ">=", "→": ">", "•": "\x95", "\u202f": "\xa0", "\u2009": " " };
  const latin = s => [...String(s)].map(c => REMP[c] ?? (c.charCodeAt(0) < 256 ? c : c.normalize("NFD")[0].charCodeAt(0) < 256 ? c.normalize("NFD")[0] : "?")).join("");
  const large = (s, t) => [...s].reduce((a, c) => a + (LARG[c.charCodeAt(0) - 32] ?? 556), 0) * t / 1000;
  const lignes = (s, t, l) => { const out = []; let c = ""; for (const m of latin(s).split(/[ \n]+/)) { const e = c ? c + " " + m : m; if (large(e, t) > l && c) { out.push(c); c = m; } else c = e; } out.push(c); return out; };
  /** blocs : {t:"titre"|"h"|"p"|"note", s} | {t:"table", cols:[[titre, largeur, "d"?]], rows} | {t:"barres", rows:[[nom, valeur 0-1, texte]]} */
  function pdf(blocs, pied, titre = "MEDMAR") {
    const W = 595, H = 842, M = 48, L = W - 2 * M, pages = []; let o, y;
    const page = () => { o = []; pages.push(o); y = H - M; }, place = h => { if (y - h < M + 22) page(); };
    const txt = (s, x, yy, t, gras, c = "0.08 0.19 0.24") => o.push(`BT /F${gras ? 2 : 1} ${t} Tf ${c} rg ${x.toFixed(1)} ${yy.toFixed(1)} Td (${latin(s).replace(/[\\()]/g, "\\$&")}) Tj ET`);
    const rect = (x, yy, w, h, c) => o.push(`${c} rg ${x.toFixed(1)} ${yy.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
    page();
    for (const b of blocs) {
      if (b.t === "table") {
        const tete = () => { let x = M; rect(M, y - 5, L, 17, "0.86 0.92 0.94"); for (const [n, w, d] of b.cols) { const s = latin(n), k = w * L; txt(n, d ? x + k - 4 - large(s, 8.5) * 1.06 : x + 4, y, 8.5, 1); x += k; } y -= 18; };
        place(56); tete();
        for (const r of b.rows) { const cel = r.map((c, i) => lignes(c, 8.5, b.cols[i][1] * L - 8)), h = Math.max(...cel.map(c => c.length)) * 11 + 5; if (y - h < M + 22) { page(); y -= 12; tete(); } let x = M; cel.forEach((c, i) => { const k = b.cols[i][1] * L; c.forEach((s, n) => txt(s, b.cols[i][2] ? x + k - 4 - large(s, 8.5) : x + 4, y - n * 11, 8.5, r.gras)); x += k; }); rect(M, y - h + 8, L, .4, "0.8 0.85 0.86"); y -= h; } y -= 8;
      } else if (b.t === "barres") {
        for (const [n, v, s] of b.rows) { place(18); txt(n, M, y, 9.5); rect(M + 150, y - 2, 270, 10, "0.9 0.93 0.94"); rect(M + 150, y - 2, Math.max(1, 270 * v), 10, "0.04 0.37 0.65"); txt(s, M + 430, y, 9.5, 1); y -= 17; } y -= 6;
      } else {
        const [t, g, av, c] = { titre: [20, 1, 4], h: [12.5, 1, 14], p: [10, 0, 3], note: [8.5, 0, 3, "0.34 0.44 0.48"] }[b.t], ls = lignes(b.s, g ? t * 1.06 : t, L); place(av + ls.length * t * 1.35 + (b.t === "h" ? 40 : 0)); y -= av; for (const l of ls) { y -= t; txt(l, M, y, t, g, c); y -= t * .35; } if (b.t === "h") y -= 12;
      }
    }
    pages.forEach((p, i) => { o = p; txt(pied, M, 30, 8, 0, "0.34 0.44 0.48"); const s = `${i + 1} / ${pages.length}`; txt(s, W - M - large(s, 8), 30, 8, 0, "0.34 0.44 0.48"); });
    const objs = ["<</Type/Catalog/Pages 2 0 R/Lang(fr-FR)>>", `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${6 + 2 * i} 0 R`).join(" ")}]>>`, ...["Helvetica", "Helvetica-Bold"].map(f => `<</Type/Font/Subtype/Type1/BaseFont/${f}/Encoding/WinAnsiEncoding>>`), `<</Title(${latin(titre).replace(/[\\()]/g, "\\$&")})>>`];
    pages.forEach((p, i) => { const s = p.join("\n"); objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${7 + 2 * i} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`); });
    let f = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"; const pos = objs.map((x, i) => { const p = f.length; f += `${i + 1} 0 obj\n${x}\nendobj\n`; return p; }), ref = f.length;
    f += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map(p => String(p).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<</Size ${objs.length + 1}/Root 1 0 R/Info 5 0 R>>\nstartxref\n${ref}\n%%EOF`;
    return Uint8Array.from(f, c => c.charCodeAt(0));
  }
  const api = { RI, SEUIL_CR, matrice, ahp, normaliser, topsis, bascule, pdf };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Decision = api;
})(typeof window !== "undefined" ? window : globalThis);
