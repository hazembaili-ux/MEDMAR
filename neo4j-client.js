/* MEDMAR — interface de la base Neo4j distante. Le graphe local existant reste intact. */
(() => {
  "use strict";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const api = async (path, options={}) => {
    const r = await fetch(path, { headers: { "Accept":"application/json", ...(options.headers||{}) }, ...options });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.detail || "Erreur API " + r.status);
    return data;
  };
  const panel = () => {
    if (location.hash.slice(1) !== "graph") return;
    const host = document.querySelector('[data-p="g"] .corps');
    if (!host || host.querySelector("#neo4j-live")) return;
    const root = document.createElement("section");
    root.id = "neo4j-live";
    root.style.cssText = "margin:18px 0;padding:16px;border:1px solid var(--bordure,#999);border-radius:10px;background:var(--fond,transparent)";
    root.innerHTML = `
      <h3>Base de données Neo4j — connexion réelle</h3>
      <p id="neo4j-status" role="status">Vérification de la connexion…</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin:12px 0">
        <label>Port central (UN/LOCODE)<input id="neo4j-center" value="FRMRS" maxlength="5" style="display:block"></label>
        <label>Profondeur<select id="neo4j-depth" style="display:block"><option value="1">1 saut</option><option value="2">2 sauts</option></select></label>
        <button id="neo4j-load" type="button">Charger depuis Neo4j</button>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin:12px 0">
        <label>Jeton d'import initial<input id="neo4j-token" type="password" autocomplete="off" placeholder="Défini dans les variables Render" style="display:block;min-width:240px"></label>
        <button id="neo4j-sync" type="button">Importer les données du projet</button>
      </div>
      <p id="neo4j-message" role="status"></p>
      <div id="neo4j-counts"></div>
      <canvas id="neo4j-canvas" aria-label="Sous-graphe chargé depuis Neo4j" style="display:block;width:100%;height:360px;max-height:55vh;border:1px solid var(--bordure,#999);border-radius:8px"></canvas>
      <p id="neo4j-legend" style="font-size:.9em">Le graphe ci-dessus est chargé depuis la base distante, indépendamment de la visualisation locale.</p>
    `;
    const old = host.querySelector(".graphe");
    if (old) old.insertAdjacentElement("afterend", root); else host.append(root);
    const status = root.querySelector("#neo4j-status"), message = root.querySelector("#neo4j-message");
    const load = async () => {
      const center = root.querySelector("#neo4j-center").value.trim().toUpperCase();
      const depth = root.querySelector("#neo4j-depth").value;
      if (!/^[A-Z0-9]{5}$/.test(center)) throw new Error("Saisissez un code UN/LOCODE de cinq caractères.");
      const g = await api("/api/neo4j/graph?center="+encodeURIComponent(center)+"&depth="+depth);
      draw(g);
      root.querySelector("#neo4j-counts").textContent = g.nodes.length+" nœuds et "+g.relationships.length+" relations chargés depuis Neo4j.";
      message.textContent = "Lecture terminée depuis la base Neo4j.";
    };
    const draw = g => {
      const canvas = root.querySelector("#neo4j-canvas"), rect = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(320, rect.width) * dpr; canvas.height = 360 * dpr;
      const c = canvas.getContext("2d"); c.scale(dpr,dpr);
      const w=canvas.width/dpr,h=canvas.height/dpr, nodes=g.nodes.map(x=>x.properties);
      if (!nodes.length) { c.fillText("Aucun nœud trouvé pour ce port.",20,30); return; }
      const byId=new Map(nodes.map(n=>[n.id,n])), pos=new Map();
      nodes.forEach((n,i)=>{const a=2*Math.PI*i/nodes.length;pos.set(n.id,[w/2+Math.cos(a)*Math.min(w*.36,145),h/2+Math.sin(a)*Math.min(h*.34,125)]);});
      c.lineWidth=1.5;c.strokeStyle="#8795a5";
      for(const e of g.relationships){const a=pos.get(e.source),b=pos.get(e.target);if(!a||!b)continue;c.beginPath();c.moveTo(...a);c.lineTo(...b);c.stroke();}
      for(const n of nodes){const p=pos.get(n.id);c.beginPath();c.arc(p[0],p[1],n.id===g.center?9:6,0,Math.PI*2);c.fillStyle=n.id===g.center?"#e08a32":"#3186b8";c.fill();c.font="12px sans-serif";c.fillStyle=getComputedStyle(document.body).color;c.fillText((n.name||n.display_name||n.id).slice(0,24),p[0]+10,p[1]-8);}
    };
    root.querySelector("#neo4j-load").addEventListener("click", async () => { message.textContent="Lecture en cours…"; try{await load();}catch(e){message.textContent=e.message;} });
    root.querySelector("#neo4j-sync").addEventListener("click", async () => {
      const token=root.querySelector("#neo4j-token").value;
      if(!token){message.textContent="Saisissez le jeton d'import configuré côté serveur.";return;}
      message.textContent="Import en cours…";
      try{
        const result=await api("/api/neo4j/sync",{method:"POST",headers:{"X-Sync-Token":token}});
        root.querySelector("#neo4j-token").value="";
        message.textContent=result.message+" Ports : "+result.database.ports+" ; liaisons : "+result.database.routes+".";
        await check(); await load();
      }catch(e){message.textContent=e.message;}
    });
    async function check(){
      try{
        const h=await api("/api/health");
        status.textContent=h.neo4j==="connected"?"Connecté à Neo4j — base "+h.database+" — "+h.ports+" ports et "+h.routes+" liaisons.":h.neo4j==="not_configured"?"Neo4j non configuré : ajoutez les variables d'environnement du serveur.":"Connexion Neo4j indisponible : "+(h.message||"vérifiez les paramètres.");
      }catch(e){status.textContent="API indisponible : "+e.message;}
    }
    check();
  };
  const watch = () => { panel(); const main=document.querySelector("#main"); if(main && !main.dataset.neo4jObserver){main.dataset.neo4jObserver="1";new MutationObserver(()=>{if(location.hash.slice(1)==="graph")panel();}).observe(main,{childList:true,subtree:true});} };
  window.addEventListener("hashchange",()=>setTimeout(watch,0));
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",watch);else watch();
})();
