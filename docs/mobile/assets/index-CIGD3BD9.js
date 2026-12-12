(function(){const t=document.createElement("link").relList;if(t&&t.supports&&t.supports("modulepreload"))return;for(const r of document.querySelectorAll('link[rel="modulepreload"]'))n(r);new MutationObserver(r=>{for(const o of r)if(o.type==="childList")for(const c of o.addedNodes)c.tagName==="LINK"&&c.rel==="modulepreload"&&n(c)}).observe(document,{childList:!0,subtree:!0});function a(r){const o={};return r.integrity&&(o.integrity=r.integrity),r.referrerPolicy&&(o.referrerPolicy=r.referrerPolicy),r.crossOrigin==="use-credentials"?o.credentials="include":r.crossOrigin==="anonymous"?o.credentials="omit":o.credentials="same-origin",o}function n(r){if(r.ep)return;r.ep=!0;const o=a(r);fetch(r.href,o)}})();const Se="muse_mobile_relay_conn_v1";function Ye(e){const t=e.length%4===0?"":"=".repeat(4-e.length%4),a=(e+t).replace(/-/g,"+").replace(/_/g,"/"),n=atob(a),r=new Uint8Array(n.length);for(let o=0;o<n.length;o++)r[o]=n.charCodeAt(o);return r}function Le(e){let t="";for(let a=0;a<e.length;a++)t+=String.fromCharCode(e[a]);return btoa(t)}function Ie(e){const t=atob(e),a=new Uint8Array(t.length);for(let n=0;n<t.length;n++)a[n]=t.charCodeAt(n);return a}function _e(e,t){const a=(e||"").trim();if(!a)return null;let n="",r=t||"";if(a.includes("#")){const k=a.indexOf("#"),f=a.slice(0,k);if(n=a.slice(k+1),/^https?:\/\//i.test(f))try{r=new URL(f).origin}catch{}}else if(a.includes("?")){const k=a.indexOf("?"),f=a.slice(0,k);if(n=a.slice(k+1),/^https?:\/\//i.test(f))try{r=new URL(f).origin}catch{}}else if(a.includes("="))n=a;else return null;const o=new URLSearchParams(n),c=(o.get("relay")||"").trim(),h=(o.get("room")||"").trim(),s=(o.get("key")||"").trim();if(c&&h&&s)return{mode:"relay",relayUrl:c.replace(/\/+$/,""),roomId:h,e2eeKey:s};const d=(o.get("pair")||o.get("token")||"").trim(),p=(o.get("host")||r||"").trim().replace(/\/+$/,"");return d&&p&&/^https?:\/\//i.test(p)?{mode:"lan",hostUrl:p,token:d}:null}function ze(){try{const e=localStorage.getItem(Se);if(!e)return null;const t=JSON.parse(e);if(t&&t.mode==="lan"&&t.hostUrl&&t.token||t&&t.mode==="relay"&&t.relayUrl&&t.roomId&&t.e2eeKey)return t}catch{}return null}function Pe(e){return e.mode==="relay"?`#relay=${encodeURIComponent(e.relayUrl)}&room=${encodeURIComponent(e.roomId)}&key=${encodeURIComponent(e.e2eeKey)}`:typeof window<"u"&&window.location.origin===e.hostUrl?`#pair=${encodeURIComponent(e.token)}`:`#host=${encodeURIComponent(e.hostUrl)}&pair=${encodeURIComponent(e.token)}`}function Fe(e){return`${typeof window<"u"?`${window.location.origin}${window.location.pathname}`:"https://henset11.github.io/muse-hub/mobile/"}${Pe(e)}`}function je(e){try{const t=Pe(e);window.location.hash!==t&&window.history.replaceState(null,"",`${window.location.pathname}${window.location.search}${t}`)}catch{}}function He(e){try{localStorage.setItem(Se,JSON.stringify(e))}catch{}je(e)}function Ve(){try{localStorage.removeItem(Se)}catch{}try{window.history.replaceState(null,"",window.location.pathname+window.location.search)}catch{}}function Je(){const e=window.location.hash||"";if(!e||e.length<4)return null;const t=_e(window.location.href,window.location.origin);return t&&He(t),t}class Xe{constructor(t,a){this.ws=null,this.cryptoKey=null,this.pending=new Map,this.reconnectTimer=null,this.pingTimer=null,this.lastRxAt=0,this.onWakeBound=null,this.destroyed=!1,this.status={connected:!1,hostOnline:!1,latencyMs:null,error:null},this.cfg=t,this.onStatusChange=a}get config(){return this.cfg}emitStatus(t){this.status={...this.status,...t},this.onStatusChange(this.status)}async connect(){if(this.cfg.mode==="lan"){this.emitStatus({connected:!0,hostOnline:!0,error:null});return}if(!this.cryptoKey){const t=Ye(this.cfg.e2eeKey);if(t.length!==32){this.emitStatus({connected:!1,hostOnline:!1,error:"Format kunci pemasangan tidak valid (harus 32 byte)"});return}const a=t.buffer.slice(t.byteOffset,t.byteOffset+t.byteLength);this.cryptoKey=await crypto.subtle.importKey("raw",a,"AES-GCM",!1,["encrypt","decrypt"])}this.attachWakeListeners(),this.openWebSocket()}attachWakeListeners(){this.onWakeBound||typeof window>"u"||(this.onWakeBound=()=>{if(this.destroyed||this.cfg.mode!=="relay"||typeof document<"u"&&document.visibilityState==="hidden")return;const t=this.lastRxAt>0&&Date.now()-this.lastRxAt>2e4;if(!this.ws||this.ws.readyState!==WebSocket.OPEN||t)this.forceReconnect();else try{this.ws.send(JSON.stringify({type:"ping",ts:Date.now()}))}catch{this.forceReconnect()}},window.addEventListener("online",this.onWakeBound),window.addEventListener("focus",this.onWakeBound),typeof document<"u"&&document.addEventListener("visibilitychange",this.onWakeBound))}forceReconnect(){if(this.destroyed||this.cfg.mode!=="relay")return;this.reconnectTimer&&(window.clearTimeout(this.reconnectTimer),this.reconnectTimer=null),this.pingTimer&&(window.clearInterval(this.pingTimer),this.pingTimer=null);const t=this.ws;if(this.ws=null,t){t.onclose=null,t.onerror=null,t.onmessage=null;try{t.close()}catch{}}this.openWebSocket()}openWebSocket(){if(this.destroyed||this.cfg.mode!=="relay"||this.ws&&(this.ws.readyState===WebSocket.OPEN||this.ws.readyState===WebSocket.CONNECTING))return;const a=`${this.cfg.relayUrl.replace(/^http:\/\//i,"ws://").replace(/^https:\/\//i,"wss://")}/ws?room=${encodeURIComponent(this.cfg.roomId)}&role=client`;try{const n=new WebSocket(a);this.ws=n,this.lastRxAt=Date.now(),n.onopen=()=>{this.ws===n&&(this.lastRxAt=Date.now(),this.emitStatus({connected:!0,error:null}),this.pingTimer&&window.clearInterval(this.pingTimer),this.pingTimer=window.setInterval(()=>{if(!(this.ws!==n||n.readyState!==WebSocket.OPEN)){if(Date.now()-this.lastRxAt>34e3){this.forceReconnect();return}try{n.send(JSON.stringify({type:"ping",ts:Date.now()}))}catch{this.forceReconnect()}}},15e3))},n.onmessage=r=>{this.ws===n&&(this.lastRxAt=Date.now(),this.handleWsMessage(String(r.data||"")))},n.onerror=()=>{this.ws===n&&this.emitStatus({error:"Koneksi relay bermasalah, mencoba lagi…"})},n.onclose=()=>{this.ws===n&&(this.ws=null,this.emitStatus({connected:!1,hostOnline:!1}),this.pingTimer&&(window.clearInterval(this.pingTimer),this.pingTimer=null),this.destroyed||(this.reconnectTimer&&window.clearTimeout(this.reconnectTimer),this.reconnectTimer=window.setTimeout(()=>this.openWebSocket(),2200)))}}catch(n){this.emitStatus({connected:!1,hostOnline:!1,error:n instanceof Error?n.message:"Tidak dapat membuat koneksi WebSocket"})}}async handleWsMessage(t){let a;try{a=JSON.parse(t)}catch{return}if(a.type==="presence"||a.type==="pong"){this.emitStatus({connected:!0,hostOnline:!!a.hostOnline,error:a.hostOnline?null:"Muse Hub di komputer belum online"});return}if(a.type==="error"){const n=typeof a.id=="string"?a.id:"",r=a.message==="host_offline"?"Muse Hub di komputer tidak online. Pastikan aplikasi terbuka di komputer dan Koneksi Ponsel aktif":String(a.message||"Relay mengembalikan kesalahan");if(n&&this.pending.has(n)){const o=this.pending.get(n);window.clearTimeout(o.timer),this.pending.delete(n),o.reject(new Error(r))}else this.emitStatus({hostOnline:a.message!=="host_offline",error:r});return}if(a.type==="e2ee"&&typeof a.iv=="string"&&typeof a.ct=="string"&&this.cryptoKey)try{const n=Ie(a.iv),r=Ie(a.ct),o=n.buffer.slice(n.byteOffset,n.byteOffset+n.byteLength),c=r.buffer.slice(r.byteOffset,r.byteOffset+r.byteLength),h=await crypto.subtle.decrypt({name:"AES-GCM",iv:o},this.cryptoKey,c),s=new TextDecoder().decode(h),d=JSON.parse(s);if(d.id&&this.pending.has(d.id)){const p=this.pending.get(d.id);window.clearTimeout(p.timer),this.pending.delete(d.id),d.ok?p.resolve(d.data):p.reject(new Error(d.error||"Eksekusi di desktop gagal"))}}catch{}}async rpc(t,a={},n=25e3){const r=performance.now();if(this.cfg.mode==="lan"){const p=new AbortController,k=window.setTimeout(()=>p.abort(),n);try{const f=await fetch(`${this.cfg.hostUrl}/api/rpc`,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${this.cfg.token}`},body:JSON.stringify({method:t,params:a}),signal:p.signal});if(window.clearTimeout(k),f.status===401)throw new Error("Token pemasangan sudah tidak berlaku. Pindai ulang kode di komputer untuk memasangkan lagi");const y=await f.json(),S=Math.round(performance.now()-r);if(!y.ok)throw new Error(y.error||`Permintaan gagal (${f.status})`);return this.emitStatus({connected:!0,hostOnline:!0,latencyMs:S,error:null}),y.data}catch(f){window.clearTimeout(k);const y=f instanceof Error&&f.name==="AbortError"?"Permintaan habis waktu. Periksa apakah ponsel dan komputer berada di jaringan yang sama":f instanceof Error?f.message:"Gagal menyambungkan ke komputer";throw this.emitStatus({connected:!1,hostOnline:!1,error:y}),new Error(y)}}if(this.cryptoKey||await this.connect(),!this.ws||this.ws.readyState!==WebSocket.OPEN)throw this.openWebSocket(),new Error("Sedang menyambungkan ke relay publik terenkripsi, silakan coba lagi sebentar lagi…");const o=`m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,8)}`,c=new TextEncoder().encode(JSON.stringify({id:o,method:t,params:a})),h=crypto.getRandomValues(new Uint8Array(12)),s=await crypto.subtle.encrypt({name:"AES-GCM",iv:h},this.cryptoKey,c),d={v:1,type:"e2ee",id:o,iv:Le(h),ct:Le(new Uint8Array(s))};return new Promise((p,k)=>{const f=window.setTimeout(()=>{this.pending.delete(o),k(new Error("Respons jarak jauh habis waktu. Pastikan komputer online"))},n);this.pending.set(o,{resolve:y=>{this.emitStatus({connected:!0,hostOnline:!0,latencyMs:Math.round(performance.now()-r),error:null}),p(y)},reject:k,timer:f}),this.ws.send(JSON.stringify(d))})}destroy(){this.destroyed=!0,this.onWakeBound&&typeof window<"u"&&(window.removeEventListener("online",this.onWakeBound),window.removeEventListener("focus",this.onWakeBound),typeof document<"u"&&document.removeEventListener("visibilitychange",this.onWakeBound),this.onWakeBound=null),this.reconnectTimer&&window.clearTimeout(this.reconnectTimer),this.pingTimer&&window.clearInterval(this.pingTimer);for(const t of this.pending.values())window.clearTimeout(t.timer),t.reject(new Error("Koneksi ditutup"));this.pending.clear();try{this.ws?.close()}catch{}this.ws=null}}const Ue="muse_mobile_last_account_v1",Oe="https://github.com/henset11/muse-hub",Qe='<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55v-1.94c-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.23-1.28-5.23-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.76 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.13v3.16c0 .31.21.66.79.55A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>';let u=null,M={connected:!1,hostOnline:!1,latencyMs:null,error:null},E=null,g="account_chat",i=null,T=null,B=!1,I=!1,Ee=!1,H=!1,Y=!1,_=new Map,ue=new Map,be=new Map,pe=new Map,Q=null,se=!1,ne=!1,X=0,te=null,$=null,ie="native",z=!1,Be=new Map,he=new Map,oe=new Map,D=!1,ge=null,ke=null,ye=null,C="",le="",W="";function l(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}function Re(e){const t=String(e||"").replace(/\[\[hatch_widget:[^\]]+\]\]/gi,"").trim();let a=l(t);return a=a.replace(/```([\s\S]*?)```/g,(n,r)=>`<pre><code>${r.trim()}</code></pre>`),a=a.replace(/`([^`\n]+)`/g,"<code>$1</code>"),a=a.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>"),a=a.replace(/(https?:\/\/[^\s<>"')]+)/g,'<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'),a}function v(e,t=2200){ge=e,Te(),ke&&window.clearTimeout(ke),ke=window.setTimeout(()=>{ge=null,Te()},t)}function Te(){let e=document.getElementById("muse-mobile-toast");if(!ge){e?.remove();return}e||(e=document.createElement("div"),e.id="muse-mobile-toast",e.className="toast",document.body.appendChild(e)),e.textContent=ge}function V(e){return(e||"M").trim().slice(0,1).toUpperCase()}function Ze(e){try{localStorage.setItem(Ue,e)}catch{}}function et(){try{return localStorage.getItem(Ue)}catch{return null}}function Me(){return[...E?.accounts??[]].sort((t,a)=>+!!a.pinned-+!!t.pinned)}function F(){const e=Me();if(e.length===0){i=null;return}if(i&&e.some(a=>a.id===i))return;const t=et();if(t&&e.some(a=>a.id===t)){i=t;return}if(E?.activeAccountId&&e.some(a=>a.id===E.activeAccountId)){i=E.activeAccountId;return}i=e[0].id}function Z(){return u?M.connected&&M.hostOnline?"ok":M.connected?"warn":"err":""}function ce(e){return e.botState==="needs_auth"?"warn":e.botState==="working"?"working":e.authState==="authenticated"?"ok":e.authState==="logged_out"?"err":""}function ve(e){const t=e.quotaDetail;if(t){const n=t.planUsedPercent??e.quotaPercent??0;return n>=99&&t.extraLabel?{pct:t.extraUsedPercent??0,label:`Kuota dasar penuh · Ekstra ${t.extraUsedPercent??0}%`,isExtra:!0}:{pct:n,label:`${t.planLabel||"Dasar"} ${n}%`,isExtra:!1}}const a=e.quotaPercent??0;return{pct:a,label:e.quotaText||(e.quotaPercent!=null?`Terpakai ${a}%`:"Online"),isExtra:!1}}function K(e){e.style.height="auto",e.style.height=`${Math.min(118,Math.max(32,e.scrollHeight))}px`}function Ge(e){const t=_.get(e.id),a=he.get(e.id),n=[...t?.messages??[]];a&&Date.now()-a.atMs<45e3&&(n.some(p=>p.role==="user"&&p.content.trim()===a.text.trim())||n.push({role:"user",content:a.text}));const r=!!(t?.isGenerating||e.botState==="working"),o=!!(t?.hasPendingApproval||e.botState==="needs_auth"),c=`${e.id}|${r?1:0}|${o?1:0}|${n.length}|${n[n.length-1]?.content.slice(-80)||""}|${t?1:0}`;if(!t&&n.length===0)return{fp:c,isWorking:r,needsApproval:o,html:`
        <div class="skeleton-wrap">
          <div class="skel-bubble" style="width:68%;align-self:flex-start"></div>
          <div class="skel-bubble" style="width:52%;align-self:flex-end"></div>
          <div class="skel-bubble" style="width:76%;align-self:flex-start;height:66px"></div>
        </div>
      `};const h=n.length===0?`<div class="empty-state">
          <div>Belum ada pesan di percakapan ini. Kirim pesan untuk memulai.</div>
          <button class="btn sm" id="btn-sync-history-empty" style="margin-top:12px">↻ Sinkronkan ulang riwayat</button>
        </div>`:`<div class="history-top-bar">
            <button class="history-pill-btn" id="btn-load-earlier">↑ Muat riwayat sebelumnya</button>
          </div>`+n.map((d,p)=>{const f=(p>0?n[p-1].role:null)!==d.role,y=Array.isArray(d.images)&&d.images.length>0?`<div class="msg-imgs">${d.images.map(w=>`<img class="msg-img" src="${l(w)}" alt="" loading="lazy" />`).join("")}</div>`:"",S=d.content?Re(d.content):"",q=f?d.role==="assistant"?`<div class="msg-sender">
                    <span class="msg-mini-av">${e.avatarUrl?`<img src="${l(e.avatarUrl)}" alt="" />`:l(V(e.alias))}</span>
                    <span>${l(e.alias)}</span>
                  </div>`:'<div class="msg-sender user-side"><span>Saya</span></div>':"";return`
            <div class="msg-row ${d.role}">
              ${q}
              <div class="bubble">${S}${y}</div>
            </div>
          `}).join("");return{fp:c,isWorking:r,needsApproval:o,html:h+(r?`<div class="msg-row assistant">
        <div class="bubble" style="display:inline-flex;align-items:center;gap:9px;color:var(--text-muted)">
          <span class="typing-dots"><i></i><i></i><i></i></span>
          <span style="font-size:13.5px">Muse sedang menyusun balasan…</span>
        </div>
      </div>`:"")}}function Ke(e){const t=e?.messages??[],a=t[t.length-1],n=`${e?.id||""}|${t.length}|${a?.status||""}|${a?.content.slice(-80)||""}`;if(t.length===0)return{fp:n,html:'<div class="empty-state">Belum ada pesan di grup. Ketuk @anggota di bawah atau langsung kirim pesan.</div>'};const r=t.map(o=>{const c=o.role==="user",h=o.status==="streaming"||o.status==="pending"?'<span class="badge working"><span class="pulse-dot"></span>Membalas</span>':o.status==="error"||o.status==="needs_auth"?`<span class="badge err">${o.status==="needs_auth"?"Menunggu izin":"Gagal"}</span>`:"";return`
        <div class="msg-row ${c?"user":"assistant"}">
          ${c?"":`<div class="msg-sender">${l(o.senderName)} ${h}</div>`}
          <div class="bubble">${Re(o.content||o.error||(o.status==="pending"?"Menunggu respons…":""))}</div>
        </div>
      `}).join("");return{fp:n,html:r}}function U(){const e=u?M.hostOnline?`${u.config.mode==="relay"?"E2EE":"LAN"}${M.latencyMs!=null?` · ${M.latencyMs}ms`:""}`:M.error?"Menyambung ulang":"Menyambungkan":"Koneksi Ponsel";return`
    <div class="brand-bar">
      <div class="brand-bar-left">
        <img class="brand-mini-ico" src="./icon-192.png" alt="" />
        <span class="brand-title">Muse Hub</span>
      </div>
      <div class="brand-bar-right">
        ${u?`<button class="brand-status-pill ${g==="relay_settings"?"active":""}" id="btn-open-relay-settings" title="Pengaturan koneksi Relay untuk ponsel" aria-label="Pengaturan koneksi Relay">
                <span class="conn-dot ${Z()}"></span>
                <span id="brand-status-text">${l(e)}</span>
              </button>`:`<span class="brand-status-pill">
                <span class="conn-dot ${Z()}"></span>
                <span>${l(e)}</span>
              </span>`}
        <a class="brand-gh-link" href="${Oe}" target="_blank" rel="noopener noreferrer" title="Muse Hub GitHub" aria-label="Repositori open source GitHub">
          ${Qe}
        </a>
      </div>
    </div>
  `}function R(){if(!u)return"";const e=E?.groups.length??0,t=g==="account_chat",a=g==="spaces",n=g==="groups"||g==="group_chat",r=g==="account_settings";return`
    <nav class="bottom-tabbar" aria-label="Navigasi Muse">
      <button class="tabbar-btn ${t?"active":""}" data-nav-tab="account_chat">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
        <span>Obrolan</span>
      </button>
      <button class="tabbar-btn ${a?"active":""}" data-nav-tab="spaces">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="14" rx="1.5"/><rect width="7" height="7" x="3" y="14" rx="1.5"/></svg>
        <span>Ruang</span>
      </button>
      <button class="tabbar-btn ${n?"active":""}" data-nav-tab="groups">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        ${e>0?`<span class="tabbar-badge">${e}</span>`:""}
        <span>Grup</span>
      </button>
      <button class="tabbar-btn ${r?"active":""}" data-nav-tab="account_settings">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        <span>Pengaturan akun</span>
      </button>
    </nav>
  `}function tt(){if(!I)return"";const e=i?E?.accounts.find(r=>r.id===i):null,t=i?ue.get(i):null,a=t?.threads??[],n=t?.newSideChatLabel?`+ ${t.newSideChatLabel.replace(/^\+\s*/,"")}`:"+ Percakapan baru";return`
    <div class="switcher-backdrop" id="threads-backdrop"></div>
    <div class="switcher-sheet" role="dialog" aria-modal="true" aria-label="Daftar obrolan samping">
      <div class="sheet-grabber-wrap" id="btn-close-threads">
        <div class="sheet-grabber"></div>
      </div>
      <div class="switcher-panel-head">
        <div class="switcher-panel-title">
          <span>Obrolan samping · ${l(e?.alias||"Muse")}</span>
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          <button class="btn sm" id="btn-drawer-new-chat" data-new-side-label="${l(t?.newSideChatLabel||"")}">${l(n)}</button>
          <button class="icon-btn" id="btn-drawer-refresh-threads" style="width:30px;height:30px" title="Segarkan daftar obrolan samping" aria-label="Segarkan obrolan samping">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          </button>
        </div>
      </div>
      <div class="switcher-list">
        ${Ee&&a.length===0?'<div class="empty-state" style="padding:24px 12px">Menyinkronkan daftar obrolan samping dari komputer…</div>':a.length===0?`<div class="empty-state" style="padding:20px 12px">
                  <div>Akun ini belum punya obrolan samping. Ketuk pojok kanan atas untuk membuat baru atau menyegarkan.</div>
                </div>`:a.map((r,o)=>`
                  <button class="thread-item ${r.active?"active":""}" data-select-thread-idx="${o}" data-thread-href="${l(r.href||"")}" data-thread-label="${l(r.title)}">
                    <div class="thread-ico">
                      ${r.isSideChat?'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>':'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>'}
                      ${r.unread?'<span class="unread-dot" style="top:-2px;right:-2px"></span>':""}
                    </div>
                    <div class="thread-meta">
                      <div class="thread-title">${l(r.title)}</div>
                      ${r.preview?`<div class="thread-sub">${l(r.preview)}</div>`:""}
                    </div>
                    ${r.active?'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>':""}
                  </button>
                `).join("")}
      </div>
      <div class="switcher-foot">
        <button class="sw-foot-btn" id="btn-drawer-go-main">💬 Obrolan utama</button>
        <button class="sw-foot-btn" id="btn-drawer-go-spaces">🗂️ Ruang</button>
        <button class="sw-foot-btn" id="btn-drawer-go-acc-settings">⚙️ Pengaturan akun</button>
      </div>
    </div>
  `}function at(){return`
    <header class="app-header">
      ${U()}
      <div class="header-main-row">
        <div class="header-left">
          <div class="avatar sm" style="background:transparent"><img src="./icon-192.png" alt="Muse Hub" /></div>
          <div>
            <div class="header-title">Koneksi Ponsel · Pasangkan Komputer</div>
            <div class="header-sub">Kelola semua akun Muse di komputermu dari satu perangkat seluler</div>
          </div>
        </div>
      </div>
    </header>
    <main class="main-scroll">
      <div class="card">
        <h2>Pindai kode atau tempel tautan pemasangan</h2>
        <p>Di Muse Hub pada komputer, buka “Koneksi Ponsel” di bilah atas untuk mengaktifkan layanan, lalu pindai kode QR dengan kamera ponsel untuk terhubung otomatis. Kamu juga bisa menyalin tautan pemasangan dan menempelkannya di bawah:</p>
        <div class="field">
          <label for="pair-url-input">Tautan pemasangan lengkap (klik “Salin tautan pemasangan” di komputer)</label>
          <textarea id="pair-url-input" rows="3" autocapitalize="none" autocorrect="off" placeholder="Tempel tautan lengkap yang disalin dari komputer (harus berisi #pair=... atau #relay=...&room=...&key=...)"></textarea>
        </div>
        <button id="btn-pair-submit" class="btn primary" style="width:100%">Hubungkan ke komputer</button>
      </div>
      <div class="card">
        <h2>Catatan</h2>
        <p>• <strong>Koneksi langsung LAN / Tailscale</strong>: Ponsel dan komputer terhubung langsung tanpa konfigurasi selama berada di Wi-Fi yang sama (atau Tailscale).</p>
        <p style="margin-bottom:0">• <strong>Koneksi jarak jauh 4G/5G saat di luar</strong>: Kamu dapat mengatur alamat relay Cloudflare Worker gratis di komputer; semua obrolan dikirim dengan enkripsi ujung-ke-ujung AES-256-GCM.</p>
      </div>
    </main>
  `}function G(){if(!B)return"";const e=Me();return`
    <div class="switcher-backdrop" id="switcher-backdrop"></div>
    <div class="switcher-sheet" role="dialog" aria-modal="true" aria-label="Ganti akun Muse">
      <div class="sheet-grabber-wrap" id="btn-close-sheet">
        <div class="sheet-grabber"></div>
      </div>
      <div class="switcher-panel-head">
        <div class="switcher-panel-title">
          <span class="conn-dot ${Z()}"></span>
          <span>Ganti akun Muse (${e.length})</span>
        </div>
        <button class="icon-btn" id="btn-sw-refresh" style="width:30px;height:30px" title="Sinkronkan status & kuota" aria-label="Sinkronkan status">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
        </button>
      </div>
      ${e.length>0?`<div class="avatar-rail">
              ${e.map(t=>`
                    <button class="avatar-rail-btn ${g==="account_chat"&&i===t.id?"active":""}" data-switch-account="${l(t.id)}">
                      <div class="sw-av-wrap">
                        <div class="avatar lg">${t.avatarUrl?`<img src="${l(t.avatarUrl)}" alt="" />`:l(V(t.alias))}</div>
                        <span class="sw-status-dot ${ce(t)}"></span>
                      </div>
                      <span class="avatar-rail-name">${l(t.alias)}</span>
                    </button>
                  `).join("")}
            </div>`:""}
      <div class="switcher-list">
        ${e.length===0?'<div class="empty-state" style="padding:20px 10px">Belum ada akun. Tambahkan dulu di komputer.</div>':e.map(t=>{const a=g==="account_chat"&&i===t.id,n=ve(t),r=t.botState==="needs_auth"?'<span class="badge warn">Menunggu izin</span>':t.botState==="working"?'<span class="badge working"><span class="pulse-dot"></span>Sedang bekerja</span>':"";return`
                    <button class="switcher-item ${a?"active":""}" data-switch-account="${l(t.id)}">
                      <div class="sw-meta">
                        <div class="sw-name-row">
                          <span class="sw-name">${t.pinned?"📌 ":""}${l(t.alias)}</span>
                          ${r}
                        </div>
                        <div class="sw-quota-mini">
                          <div class="quota-bar"><div class="quota-fill ${n.isExtra?"extra":n.pct>=98?"full":""}" style="width:${Math.min(100,Math.max(0,n.pct))}%"></div></div>
                          <span>${l(n.label)}</span>
                        </div>
                      </div>
                      ${a?'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>':""}
                    </button>
                  `}).join("")}
      </div>
      <div class="switcher-foot">
        <button class="sw-foot-btn" id="btn-sw-best">⚡ Paling lega</button>
        <button class="sw-foot-btn ${g==="account_settings"?"active":""}" id="btn-sw-acc-settings">⚙️ Pengaturan akun</button>
        <button class="sw-foot-btn ${g==="relay_settings"?"active":""}" id="btn-sw-relay-conn">🔗 Koneksi Relay</button>
      </div>
    </div>
  `}function De(){const e=Me(),t=e.find(r=>r.id===i)||e[0]||null,a=e.some(r=>r.botState==="needs_auth"),n=e.length;return`
    <button class="composer-av-btn" data-open-switcher="1" aria-expanded="${B?"true":"false"}" aria-label="Ganti akun Muse">
      <div class="composer-av-circle">
        ${t?.avatarUrl?`<img src="${l(t.avatarUrl)}" alt="" />`:l(V(t?.alias||"M"))}
      </div>
      ${a?'<span class="composer-av-badge warn">!</span>':n>1?`<span class="composer-av-badge">${n}</span>`:""}
    </button>
  `}function nt(e){const t=e?E?.accounts.find(s=>s.id===e):null;if(!t)return`
      <header class="app-header">
        ${U()}
        <div class="header-main-row">
          <div class="header-left">
            <span class="conn-dot ${Z()}"></span>
            <div>
              <div class="header-title">Menyinkronkan akun</div>
              <div class="header-sub">${l(M.error||"Menyambungkan ke komputer…")}</div>
            </div>
          </div>
          <div class="header-actions">
            <button class="icon-btn" id="btn-refresh-snapshot" aria-label="Segarkan">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            </button>
          </div>
        </div>
      </header>
      <main class="main-scroll">
        <div class="empty-state">${E?"Belum ada akun Muse yang ditambahkan di komputer":"Menyambungkan ke Muse Hub di komputer…"}</div>
      </main>
      ${R()}
      ${G()}
    `;const a=Ge(t);C=a.fp;const n=E?.quickPrompts??[],r=ve(t),c=!!ue.get(t.id)?.threads?.some(s=>s.unread),h=a.isWorking?"Muse sedang membalas…":M.error?M.error:r.label;return`
    <header class="app-header">
      ${U()}
      <div class="header-main-row">
        <button class="icon-btn hamburger-btn" id="btn-open-threads" title="Daftar obrolan samping & percakapan" aria-label="Daftar obrolan samping">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="16" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
          ${c?'<span class="unread-dot"></span>':""}
        </button>
        <button class="header-account-btn" data-open-switcher="1" aria-label="Ganti akun Muse">
          <div class="sw-av-wrap">
            <div class="avatar sm">${t.avatarUrl?`<img src="${l(t.avatarUrl)}" alt="" />`:l(V(t.alias))}</div>
            <span class="sw-status-dot ${ce(t)}"></span>
          </div>
          <div style="min-width:0;text-align:left">
            <div class="header-title-row">
              <span class="header-title">${l(t.alias)}</span>
              <svg class="header-chevron ${B?"open":""}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </div>
            <div class="header-sub" id="chat-header-sub">${l(h)}</div>
          </div>
        </button>
        <div class="header-actions">
          <button class="btn sm" id="btn-handoff-chat" title="Beralih ke akun paling lega dengan konteks untuk melanjutkan obrolan">↪ Lanjutkan</button>
          <button class="icon-btn" id="btn-new-chat" title="Percakapan baru" aria-label="Percakapan baru">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
          <button class="icon-btn" id="btn-refresh-chat" title="Segarkan pesan" aria-label="Segarkan pesan">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          </button>
        </div>
      </div>
    </header>
    <div id="approval-banner-slot">
      ${a.needsApproval?`<div class="approval-banner">
              <span>⚠️ Akun ini memiliki izin alat yang menunggu konfirmasi</span>
              <button class="btn sm primary" id="btn-approve-pending">Izinkan</button>
            </div>`:""}
    </div>
    <div class="chat-messages" id="chat-messages-scroll">${a.html}</div>
    ${Y&&n.length?`<div class="quick-chips">
            ${n.map(s=>`<button class="chip" data-quick-prompt="${l(s.content)}">${l(s.label)}</button>`).join("")}
          </div>`:""}
    <div class="composer-bar">
      ${De()}
      <div class="composer-pill">
        ${n.length?`<button class="composer-inline-btn ${Y?"active":""}" id="btn-toggle-prompts" title="Perintah cepat" aria-label="Perintah cepat">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z"/></svg>
              </button>`:""}
        <textarea id="chat-input" class="composer-input" rows="1" enterkeyhint="send" placeholder="Kirim pesan ke ${l(t.alias)}…"></textarea>
        <button id="btn-send-chat" class="send-btn" ${D?"disabled":""} aria-label="Kirim">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
        </button>
      </div>
    </div>
    ${R()}
    ${tt()}
    ${G()}
  `}function st(e){const t=`<script>
document.addEventListener("click", function(ev) {
  var t = ev.target && ev.target.closest ? ev.target.closest('[data-muse-act-id], a, button, [role="button"], [role="tab"], [role="switch"], input[type="checkbox"]') : null;
  if (!t) return;
  var actId = t.getAttribute("data-muse-act-id") || "";
  var label = ((t.innerText || t.getAttribute("aria-label") || t.getAttribute("title") || "") + "").replace(/\\s+/g, " ").trim().slice(0, 80);
  if (actId || label) {
    ev.preventDefault();
    ev.stopPropagation();
    window.parent.postMessage({ type: "__muse_phone_space_act__", actId: actId, label: label }, "*");
  }
}, true);
<\/script>`,a=`<style>
  *, *::before, *::after { box-sizing: border-box !important; }
  html, body {
    margin: 0 !important;
    padding: 12px 14px 36px !important;
    width: 100% !important;
    max-width: 100vw !important;
    height: auto !important;
    min-height: 100% !important;
    overflow-x: hidden !important;
    overflow-y: auto !important;
    -webkit-overflow-scrolling: touch !important;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
  }
  .sr-only, .visually-hidden, [hidden] { display: none !important; }
  img, video, svg, canvas, table, pre { max-width: 100% !important; height: auto; }
  table { display: block; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  pre { overflow-x: auto; white-space: pre-wrap; word-break: break-word; }
  @media (max-width: 600px) {
    [style*="min-width"] { min-width: 0 !important; }
    [style*="grid-template-columns"] { grid-template-columns: minmax(0, 1fr) !important; }
  }
  a, button, [role="button"], [role="tab"], [data-muse-act-id] {
    cursor: pointer !important;
    -webkit-tap-highlight-color: rgba(0, 100, 224, 0.14);
  }
</style>`;if(e.spaceIsFullDoc&&e.spaceHtml){let y=e.spaceHtml.replace(/\[\[hatch_widget:[^\]]+\]\]/gi,"");const S='<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=yes" />';return/<head[^>]*>/i.test(y)?y=y.replace(/<head([^>]*)>/i,`<head$1>${S}${a}`):y=`${S}${a}${y}`,/<\/body>/i.test(y)?y=y.replace(/<\/body>/i,`${t}</body>`):y+=t,y}const n=(e.spaceCss||"").replace(/<\/style/gi,"<\\/style"),r=(e.spaceHtml||"").replace(/<script\b[\s\S]*?<\/script>/gi,"").replace(/\[\[hatch_widget:[^\]]+\]\]/gi,""),o=(e.spaceLinks??[]).filter(y=>/^https?:\/\//i.test(y)).slice(0,16).map(y=>`<link rel="stylesheet" href="${l(y)}" />`).join(`
`),c=/^https?:\/\//i.test(e.spaceBaseUrl||"")?e.spaceBaseUrl:/^https?:\/\//i.test(e.url||"")?e.url:"https://muse.ai/",h=e.spaceHtmlClass?` class="${l(e.spaceHtmlClass)}"`:"",s=e.spaceHtmlTheme?` data-theme="${l(e.spaceHtmlTheme)}"`:"",d=e.spaceHtmlStyle?` style="${l(e.spaceHtmlStyle)}"`:"",k=!e.spaceBg||e.spaceBg==="rgba(0, 0, 0, 0)"||e.spaceBg==="transparent"?"":`background:${e.spaceBg};`,f=e.spaceColor?`color:${e.spaceColor};`:"";return`<!doctype html>
<html${h}${s}${d}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=yes" />
<base href="${l(c)}" target="_blank" />
${o}
<style>${n}</style>
${a}
<style>
  html, body { ${k} ${f} }
  body > div, body > main, body > section {
    max-width: 100% !important;
    height: auto !important;
    min-height: 0 !important;
    position: static !important;
    transform: none !important;
  }
</style>
</head>
<body>
${r}
${t}
</body>
</html>`}function it(){const e=i?E?.accounts.find(c=>c.id===i):null;if(Q!==!1&&i){const c=pe.get(i),h=!!c?.snapshotDataUrl;return`
      <header class="app-header">
        ${U()}
        <div class="header-main-row">
          <button class="header-account-btn" data-open-switcher="1" aria-label="Ganti akun Muse">
            <div class="sw-av-wrap">
              <div class="avatar sm">${e?.avatarUrl?`<img src="${l(e.avatarUrl)}" alt="" />`:l(V(e?.alias||"M"))}</div>
              ${e?`<span class="sw-status-dot ${ce(e)}"></span>`:""}
            </div>
            <div style="min-width:0;text-align:left">
              <div class="header-title-row">
                <span class="header-title">Ruang · ${l(e?.alias||"Muse")}</span>
                <svg class="header-chevron ${B?"open":""}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
              </div>
              <div class="header-sub">Sinkronisasi web seluler Muse · kendali langsung dengan ketukan & geseran</div>
            </div>
          </button>
          <div class="header-actions">
            <button class="icon-btn" id="btn-mirror-back" title="Kembali ke halaman sebelumnya" aria-label="Kembali">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <button class="icon-btn" id="btn-mirror-refresh" title="Segarkan tampilan" aria-label="Segarkan tampilan">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            </button>
          </div>
        </div>
      </header>
      <div class="space-full-wrap" style="background:#f5f7fa;touch-action:none">
        ${h?`<div id="mobile-mirror-stage" style="position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none">
                <img id="mobile-mirror-img" src="${c.snapshotDataUrl}" alt="Ruang Muse" draggable="false" style="max-width:100%;max-height:100%;width:auto;height:auto;display:block;pointer-events:none;background:#fff" />
              </div>`:`<div class="empty-state" style="padding:36px 20px">
                <div style="font-size:14px;font-weight:600;margin-bottom:6px">Memuat ruang seluler ${l(e?.alias||"Muse")}…</div>
                <div style="font-size:12px;color:var(--text-muted)">Saat pertama dibuka, web seluler Muse untuk akun ini akan disinkronkan; perlu sekitar 2–3 detik</div>
              </div>`}
        <div id="mobile-mirror-busy" class="space-mirror-progress" style="display:${se?"block":"none"}">
          <div class="space-mirror-progress-bar"></div>
        </div>
      </div>
      ${R()}
      ${G()}
    `}if($&&$.accountId===i){const c=$,h=c.tabs??[],s=c.items??[],d=c.actions??[],p=c.messages??[],k=(c.spaceHtml||"").trim(),f=/<(?:img|svg|table|canvas|h1|h2|h3|article|section|button)/i.test(k),y=typeof c.visibleTextLen=="number"?c.visibleTextLen:k.replace(/<[^>]+>/g,"").trim().length,S=k.length>=40&&(y>=10||f||!!c.spaceIsFullDoc),q=!!c.snapshotDataUrl,w=c.diag?`Sumber: ${c.diag.source||"main"} · Subframe: ${c.diag.childFrames??0}/${c.diag.iframeCount??0}`:"";return`
      <header class="app-header">
        ${U()}
        <div class="header-main-row">
          <div class="header-left">
            <button class="icon-btn" id="btn-back-spaces-list" aria-label="Kembali ke daftar ruang">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <div style="min-width:0">
              <div class="header-title">${l(c.title)}</div>
              <div class="header-sub">${l(e?.alias||"Muse")} · Ruang</div>
            </div>
          </div>
          <div class="header-actions">
            ${c.hasComposer||p.length>0?'<button class="btn sm primary" id="btn-space-open-chat">💬 Obrolan</button>':""}
            <button class="icon-btn" id="btn-refresh-space-detail" title="Segarkan ruang" aria-label="Segarkan ruang">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            </button>
          </div>
        </div>
      </header>
      ${S?`<div class="space-full-wrap">
              <iframe id="space-live-iframe" class="space-full-iframe" sandbox="allow-scripts"></iframe>
              ${z||H?'<div class="space-mirror-busy"><span class="space-mirror-busy-pill">Menyinkronkan ruang…</span></div>':""}
            </div>`:q?`<div class="space-full-wrap" style="overflow-y:auto;-webkit-overflow-scrolling:touch">
                <div class="space-snap-stage" id="space-mirror-stage" style="width:100%">
                  <img class="space-mirror-img" id="space-mirror-img" src="${c.snapshotDataUrl}" alt="${l(c.title)}" draggable="false" />
                </div>
                ${z||H?'<div class="space-mirror-busy"><span class="space-mirror-busy-pill">Menyinkronkan ruang…</span></div>':""}
              </div>`:`<main class="main-scroll">
                ${h.length>0?`<div class="sub-tabs">
                        ${h.map(b=>`<button class="sub-tab ${b.active?"active":""}" data-open-space-href="${l(b.href||"")}" data-open-space-label="${l(b.label)}">${l(b.label)}</button>`).join("")}
                      </div>`:""}
                ${d.length>0?`<div class="action-pills">
                        ${d.slice(0,6).map(b=>`<button class="chip" data-space-action="${l(b.label)}">${l(b.label)}</button>`).join("")}
                      </div>`:""}
                ${s.length>0?`<div class="spaces-list" style="margin-bottom:12px">
                        ${s.map(b=>`
                          <button class="space-card" data-open-space-href="${l(b.href||"")}" data-open-space-label="${l(b.title)}">
                            <div class="space-card-meta">
                              <div class="space-card-title">${l(b.title)}</div>
                              ${b.subtitle?`<div class="space-card-sub">${l(b.subtitle)}</div>`:""}
                            </div>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.2"><polyline points="9 18 15 12 9 6"/></svg>
                          </button>
                        `).join("")}
                      </div>`:""}
                <div class="card">
                  <h2>${l(c.title)}</h2>
                  <p style="margin-bottom:10px">Konten ruang sedang dimuat di komputer. Ketuk sinkronkan ulang di bawah, atau buka ruang ini di komputer terlebih dahulu.</p>
                  ${w?`<p style="font-size:11px;color:var(--text-muted);margin-bottom:10px">${l(w)}</p>`:""}
                  <div style="display:flex;gap:8px">
                    <button class="btn primary sm" id="btn-refresh-space-empty" style="flex:1">↻ Sinkronkan ulang</button>
                    <button class="btn sm" id="btn-spaces-focus-desktop" style="flex:1">🖥️ Tampilkan di komputer</button>
                  </div>
                </div>
              </main>`}
      ${R()}
      ${G()}
    `}const t=i?be.get(i):null,a=i?ue.get(i)?.spaces??[]:[],n=t?.items&&t.items.length>0?t.items.filter(c=>!c.isToggle&&c.title&&c.title.length>=2).slice(0,24).map((c,h)=>({id:c.href||`sp_item_${h}`,title:c.title,preview:c.subtitle||"",href:c.href||""})):[],r=(t?.spaces&&t.spaces.length>0?t.spaces:a.length>0?a:n)??[],o=t?.newSpaceLabel||"";return`
    <header class="app-header">
      ${U()}
      <div class="header-main-row">
        <button class="header-account-btn" data-open-switcher="1" aria-label="Ganti akun Muse">
          <div class="sw-av-wrap">
            <div class="avatar sm">${e?.avatarUrl?`<img src="${l(e.avatarUrl)}" alt="" />`:l(V(e?.alias||"M"))}</div>
            ${e?`<span class="sw-status-dot ${ce(e)}"></span>`:""}
          </div>
          <div style="min-width:0;text-align:left">
            <div class="header-title-row">
              <span class="header-title">Ruang · ${l(e?.alias||"Muse")}</span>
              <svg class="header-chevron ${B?"open":""}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </div>
            <div class="header-sub">${r.length>0?`${r.length} ruang · Ketuk untuk menyinkronkan halaman web`:"Sinkronkan ruang Muse akun ini"}</div>
          </div>
        </button>
        <div class="header-actions">
          ${o?`<button class="btn sm" id="btn-new-space" data-new-space-label="${l(o)}">+ Buat baru</button>`:""}
          <button class="icon-btn" id="btn-refresh-spaces" title="Segarkan daftar ruang" aria-label="Segarkan ruang">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          </button>
        </div>
      </div>
    </header>
    <main class="main-scroll">
      ${H&&r.length===0?`<div class="skeleton-wrap">
              <div class="skel-bubble" style="width:100%;height:64px"></div>
              <div class="skel-bubble" style="width:100%;height:64px"></div>
              <div class="skel-bubble" style="width:100%;height:64px"></div>
            </div>`:r.length>0?`<div class="spaces-list">
                ${r.map(c=>`
                  <button class="space-card" data-open-space-href="${l(c.href||"")}" data-open-space-label="${l(c.title)}">
                    <div class="thread-ico">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="14" rx="1.5"/><rect width="7" height="7" x="3" y="14" rx="1.5"/></svg>
                      ${c.unread?'<span class="unread-dot" style="top:-2px;right:-2px"></span>':""}
                    </div>
                    <div class="space-card-meta">
                      <div class="space-card-title">${l(c.title)}</div>
                      ${c.preview?`<div class="space-card-sub">${l(c.preview)}</div>`:""}
                    </div>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                  </button>
                `).join("")}
              </div>`:`<div class="card">
                <h2>${l(e?.alias||"Akun ini")} · Ruang</h2>
                <p>Daftar ruang di sisi kiri belum terdeteksi. Kamu bisa menyinkronkan ulang, atau langsung melihat tampilan halaman web yang sedang terbuka di komputer.</p>
                <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
                  <button class="btn primary sm" id="btn-spaces-reload" style="flex:1">↻ Sinkronkan ulang daftar</button>
                  <button class="btn sm" id="btn-spaces-live-current" style="flex:1">🖥️ Lihat halaman web saat ini</button>
                </div>
                <div style="margin-top:8px">
                  <button class="btn sm" id="btn-spaces-focus-desktop" style="width:100%">Tampilkan akun ini di latar depan komputer</button>
                </div>
              </div>`}
    </main>
    ${R()}
    ${G()}
  `}function rt(){const e=E?.groups??[];return`
    <header class="app-header">
      ${U()}
      <div class="header-main-row">
        <div class="header-left">
          <div>
            <div class="header-title">Obrolan grup multi-akun</div>
            <div class="header-sub">Mendukung @anggota dan @Muse untuk memilih akun otomatis</div>
          </div>
        </div>
        <div class="header-actions">
          <button class="icon-btn" id="btn-refresh-snapshot" aria-label="Segarkan">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          </button>
        </div>
      </div>
    </header>
    <main class="main-scroll">
      ${e.length===0?'<div class="empty-state">Belum ada obrolan grup yang dibuat di komputer. Buat baru lewat “Ruang Obrolan Grup” di komputer.</div>':`<div class="section-list">
              ${e.map(t=>`
                  <article class="group-card" data-open-group="${l(t.id)}">
                    <div class="acc-top">
                      <div class="avatar" style="background:linear-gradient(135deg,#6366f1,#8b5cf6)">Grup</div>
                      <div class="acc-meta">
                        <div class="acc-name-row">
                          <span class="acc-name">${l(t.name)}</span>
                          <span class="badge">${t.members.length} anggota</span>
                        </div>
                        <div class="acc-email">${l(t.lastPreview||`${t.messageCount} pesan`)}</div>
                      </div>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </div>
                  </article>
                `).join("")}
            </div>`}
    </main>
    ${R()}
    ${G()}
  `}function ot(e){const t=oe.get(e)||E?.groups.find(r=>r.id===e),a=Ke(t);le=a.fp;const n=t?.members??[];return`
    <header class="app-header">
      ${U()}
      <div class="header-main-row">
        <div class="header-left">
          <button class="icon-btn" id="btn-back-groups" aria-label="Kembali ke daftar obrolan grup">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <div style="min-width:0">
            <div class="header-title">${l(t?.name||"Obrolan grup")}</div>
            <div class="header-sub">${n.length} anggota · ${l(t?.workflowMode||"parallel")}</div>
          </div>
        </div>
        <div class="header-actions">
          <button class="icon-btn" id="btn-refresh-group" aria-label="Segarkan obrolan grup">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          </button>
        </div>
      </div>
    </header>
    <div class="chat-messages" id="chat-messages-scroll">${a.html}</div>
    <div class="quick-chips">
      <button class="chip" data-mention="@Muse ">@Muse pilih akun otomatis</button>
      ${n.map(r=>`<button class="chip" data-mention="@${l(r.name)} ">@${l(r.name)}</button>`).join("")}
    </div>
    <div class="composer-bar">
      ${De()}
      <div class="composer-pill">
        <textarea id="group-input" class="composer-input" rows="1" enterkeyhint="send" placeholder="Tulis pesan di grup, bisa @anggota atau @Muse…"></textarea>
        <button id="btn-send-group" class="send-btn" ${D?"disabled":""} aria-label="Kirim">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
        </button>
      </div>
    </div>
    ${R()}
    ${G()}
  `}function lt(){const e=i?E?.accounts.find(h=>h.id===i):null,t=e?.quotaDetail,a=e?ve(e):null,n=Be.get(`${i||""}:settings`),r=n?.tabs??[],o=n?.items??[],c=n?.actions??[];return`
    <header class="app-header">
      ${U()}
      <div class="header-main-row">
        <button class="header-account-btn" data-open-switcher="1" aria-label="Ganti akun Muse">
          <div class="sw-av-wrap">
            <div class="avatar sm">${e?.avatarUrl?`<img src="${l(e.avatarUrl)}" alt="" />`:l(V(e?.alias||"M"))}</div>
            ${e?`<span class="sw-status-dot ${ce(e)}"></span>`:""}
          </div>
          <div style="min-width:0;text-align:left">
            <div class="header-title-row">
              <span class="header-title">${l(e?.alias||"Muse")} · Pengaturan akun</span>
              <svg class="header-chevron ${B?"open":""}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </div>
            <div class="header-sub">${l(e?.email||"Pengaturan web Muse & sinkronisasi kuota per akun")}</div>
          </div>
        </button>
        <div class="header-actions">
          <button class="icon-btn" id="btn-set-open-muse-settings" title="Sinkronkan ulang pengaturan Muse" aria-label="Sinkronkan pengaturan">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          </button>
        </div>
      </div>
    </header>
    <main class="main-scroll">
      ${e?`<div class="card">
              <h2>${l(e.alias)} · Kuota & kontrol cepat</h2>
              ${e.email?`<div class="kv-row"><span>Email terhubung</span><span>${l(e.email)}</span></div>`:""}
              <div class="kv-row"><span>${l(t?.planLabel||"Kuota dasar")}</span><span>${l(t?.planValue||a?.label||"-")}</span></div>
              ${t?.planSubtext?`<div class="kv-row"><span>Waktu reset</span><span>${l(t.planSubtext)}</span></div>`:""}
              ${t?.extraLabel?`<div class="kv-row"><span>${l(t.extraLabel)}</span><span>${l(t.extraValue||`${t.extraUsedPercent??0}%`)}</span></div>`:""}
              <div class="settings-quick-grid">
                <button class="settings-quick-btn" id="btn-set-refresh-quota">⚡ Sinkronkan kuota</button>
                <button class="settings-quick-btn" id="btn-set-reload-web">🔄 Muat ulang halaman web</button>
                <button class="settings-quick-btn" id="btn-set-focus-desktop">🖥️ Tampilkan di komputer</button>
                <button class="settings-quick-btn" id="btn-set-go-chat">💬 Kembali ke obrolan</button>
              </div>
            </div>`:""}
      <div class="card">
        <h2>${l(e?.alias||"Akun ini")} · Pengaturan web Muse</h2>
        <p>${l(n?.url?n.url.replace(/^https?:\/\//,""):"Menyinkronkan pengaturan web Muse akun ini dari komputer…")}</p>
        ${r.length>0?`<div class="sub-tabs">
                ${r.map(h=>`<button class="sub-tab ${h.active?"active":""}" data-open-settings-href="${l(h.href||"")}" data-open-settings-label="${l(h.label)}">${l(h.label)}</button>`).join("")}
              </div>`:""}
        ${c.length>0?`<div class="action-pills">
                ${c.slice(0,6).map(h=>`<button class="chip" data-open-settings-label="${l(h.label)}">${l(h.label)}</button>`).join("")}
              </div>`:""}
        ${H&&!n?`<div class="skeleton-wrap">
                <div class="skel-bubble" style="width:100%;height:54px"></div>
                <div class="skel-bubble" style="width:100%;height:54px"></div>
              </div>`:o.length>0?`<div class="spaces-list">
                  ${o.slice(0,20).map(h=>`
                    <button class="space-card" data-open-settings-href="${l(h.href||"")}" data-open-settings-label="${l(h.title)}">
                      <div class="space-card-meta">
                        <div class="space-card-title">${l(h.title)}</div>
                        ${h.subtitle?`<div class="space-card-sub">${l(h.subtitle)}</div>`:""}
                      </div>
                      ${h.isToggle?`<span class="badge ${h.checked?"ok":""}">${h.checked?"Aktif":"Nonaktif"}</span>`:'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.2"><polyline points="9 18 15 12 9 6"/></svg>'}
                    </button>
                  `).join("")}
                </div>`:n?.summaryText?`<div class="summary-pre">${l(n.summaryText)}</div>`:'<p style="margin-bottom:0">Item pengaturan web akun ini belum terbaca. Ketuk ↻ di pojok kanan atas untuk mencoba lagi, atau ketuk “Tampilkan di komputer” di atas untuk melihatnya langsung.</p>'}
      </div>
    </main>
    ${R()}
    ${G()}
  `}function ct(){const e=u?.config;return`
    <header class="app-header">
      ${U()}
      <div class="header-main-row">
        <div class="header-left">
          <button class="icon-btn" id="btn-back-from-relay" aria-label="Kembali">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <div>
            <div class="header-title">Pengaturan Koneksi Relay Muse</div>
            <div class="header-sub">${M.hostOnline?"Komputer online":M.error||"Menunggu koneksi"}</div>
          </div>
        </div>
      </div>
    </header>
    <main class="main-scroll">
      <div class="card">
        <h2>Status koneksi ponsel</h2>
        <div class="kv-row"><span>Cara koneksi</span><span>${e?.mode==="relay"?"Relay publik terenkripsi ujung-ke-ujung":"Koneksi langsung LAN / Tailscale"}</span></div>
        <div class="kv-row"><span>Alamat tujuan</span><span>${l(e?.mode==="relay"?e.relayUrl:e?.hostUrl||"-")}</span></div>
        <div class="kv-row"><span>Host komputer</span><span>${l(E?.hostName||"-")} (${l(E?.platform||"-")})</span></div>
        <div class="kv-row"><span>Versi desktop</span><span>${E?.appVersion?`v${l(E.appVersion)}`:"-"}</span></div>
        <div class="kv-row"><span>Latensi (pulang-pergi)</span><span>${M.latencyMs!=null?`${M.latencyMs} ms`:"-"}</span></div>
        <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
          <button id="btn-copy-pair-url" class="btn" style="flex:1">Salin tautan pemasangan</button>
          <button id="btn-reconnect" class="btn primary" style="flex:1">Sambungkan ulang</button>
          <button id="btn-unpair" class="btn danger" style="flex:1">Putuskan pemasangan</button>
        </div>
      </div>
      <div class="card">
        <h2>Tentang Muse Hub</h2>
        <p style="margin-bottom:0">• <strong>iPhone Safari</strong>: Ketuk “Bagikan” di bagian bawah → “Tambahkan ke Layar Utama” untuk membuka layar penuh dengan cepat dan menyimpan pemasangan.<br/>• <strong>Proyek open source</strong>: <a href="${Oe}" target="_blank" rel="noopener noreferrer" style="color:var(--primary);font-weight:600">github.com/henset11/muse-hub</a></p>
      </div>
    </main>
    ${R()}
    ${G()}
  `}function fe(e){if(g!=="account_chat"||i!==e)return!1;const t=E?.accounts.find(h=>h.id===e),a=document.getElementById("chat-messages-scroll");if(!t||!a)return!1;const n=Ge(t);if(n.fp===C)return!0;const r=a.scrollHeight-a.scrollTop-a.clientHeight<120;C=n.fp,a.innerHTML=n.html,Ne(),r&&(a.scrollTop=a.scrollHeight);const o=document.getElementById("chat-header-sub");if(o){const h=ve(t);o.textContent=n.isWorking?"Muse sedang membalas…":`${h.label}${M.latencyMs!=null?` · ${M.latencyMs}ms`:""}`}const c=document.getElementById("approval-banner-slot");return c&&(c.innerHTML=n.needsApproval?`<div class="approval-banner">
          <span>⚠️ Akun ini memiliki izin alat yang menunggu konfirmasi</span>
          <button class="btn sm primary" id="btn-approve-pending">Izinkan</button>
        </div>`:"",document.getElementById("btn-approve-pending")?.addEventListener("click",()=>void qe())),!0}function dt(e){if(g!=="group_chat"||T!==e)return!1;const t=document.getElementById("chat-messages-scroll");if(!t)return!1;const a=oe.get(e)||E?.groups.find(o=>o.id===e),n=Ke(a);if(n.fp===le)return!0;const r=t.scrollHeight-t.scrollTop-t.clientHeight<120;return le=n.fp,t.innerHTML=n.html,r&&(t.scrollTop=t.scrollHeight),!0}function m(e=!1){const t=document.getElementById("app");if(!t)return;const a=document.activeElement,n=a?.id||"",r=a&&(n==="chat-input"||n==="group-input"||n==="pair-url-input")?a.value:null;if(u?g==="group_chat"&&T?t.innerHTML=ot(T):g==="groups"?t.innerHTML=rt():g==="spaces"?(F(),t.innerHTML=it()):g==="account_settings"?(F(),t.innerHTML=lt()):g==="relay_settings"?t.innerHTML=ct():(F(),t.innerHTML=nt(i)):t.innerHTML=at(),r!==null&&n){const c=document.getElementById(n);c&&(c.value=r,c instanceof HTMLTextAreaElement&&K(c),c.focus())}const o=document.getElementById("chat-messages-scroll");o&&e&&(o.scrollTop=o.scrollHeight),ht()}async function O(e=!0){if(u)try{const t=i,a=await u.rpc("relay.snapshot"),n=JSON.stringify({a:a.accounts.map(o=>[o.id,o.alias,o.authState,o.botState,o.quotaPercent,o.quotaText]),g:a.groups.map(o=>[o.id,o.messageCount])});E=a,F();const r=!t&&!!i;r||!B&&n!==W&&g!=="account_chat"?(W=n,m(r)):n!==W&&(W=n,i&&!fe(i)&&!B&&m(!1)),g==="account_chat"&&i&&(!_.has(i)||i!==t)&&A(i,!0)}catch(t){e||v(t instanceof Error?t.message:"Gagal menyegarkan")}}async function A(e,t=!0){if(u)try{const a=_.has(e),n=await u.rpc("relay.getChat",{accountId:e});if(_.set(e,n),g==="account_chat"&&i===e){if(!fe(e))m(!a);else if(!a){const r=document.getElementById("chat-messages-scroll");r&&(r.scrollTop=r.scrollHeight)}}}catch(a){t||v(a instanceof Error?a.message:"Gagal membaca obrolan")}}async function me(e,t=!0){if(u)try{const a=oe.has(e),n=await u.rpc("relay.getGroup",{groupId:e});oe.set(e,n),g==="group_chat"&&T===e&&(dt(e)||m(!a))}catch(a){t||v(a instanceof Error?a.message:"Gagal membaca obrolan grup")}}function ut(){ye&&window.clearInterval(ye);let e=0;ye=window.setInterval(()=>{!u||document.hidden||(e+=1,g==="account_chat"&&i?(A(i,!0),e%4===0&&O(!0)):g==="spaces"&&i&&Q!==!1&&!se&&!ne?e%2===0&&j(i,"refresh",void 0,!0):g==="group_chat"&&T?me(T,!0):O(!0))},2400)}async function xe(e){je(e),u?.destroy(),u=new Xe(e,t=>{M=t;const a=document.getElementById("brand-status-text"),n=document.getElementById("btn-open-relay-settings");if(a&&n){const r=t.hostOnline?`${e.mode==="relay"?"E2EE":"LAN"}${t.latencyMs!=null?` · ${t.latencyMs}ms`:""}`:t.error?"Menyambung ulang":"Menyambungkan";a.textContent=r;const o=n.querySelector(".conn-dot");o&&(o.className=`conn-dot ${Z()}`)}else{const r=document.querySelector(".conn-dot");r&&(r.className=`conn-dot ${Z()}`)}}),m(!1),await u.connect(),e.mode==="relay"?window.setTimeout(()=>void O(!0),450):await O(!1),ut()}function we(e){if(i=e,Ze(e),B=!1,I=!1,Y=!1,$=null,g==="spaces"){m(!1),Q!==!1?j(e,"openSpaces"):de(e,!1);return}if(g==="account_settings"){m(!1),re(e,"settings",!1,{targetBucket:"settings"});return}g="account_chat",C="",m(!0),A(e,!1)}async function j(e,t,a,n=!1){if(!u||n&&(se||ne))return;te&&(window.clearTimeout(te),te=null);const r=++X,o=c=>{se=c;const h=document.getElementById("mobile-mirror-busy");h&&(h.style.display=c?"block":"none")};ne=!0,n||o(!0);try{const c=pe.get(e),h=t==="openSpaces"||t==="reload"?18e3:11e3,s=await u.rpc("relay.mobileMirror",{accountId:e,action:t,rx:a?.rx,ry:a?.ry,deltaY:a?.deltaY,lastHash:t==="refresh"?c?.frameHash:void 0},h);if(Q=!0,n&&r<X)return;if(s.unchanged&&c){pe.set(e,{...c,title:s.title||c.title,url:s.url||c.url});return}const d=!!c?.snapshotDataUrl,p=s.snapshotDataUrl?s:{...s,snapshotDataUrl:c?.snapshotDataUrl,frameHash:s.frameHash||c?.frameHash};if(pe.set(e,p),!n&&r===X&&o(!1),g==="spaces"&&i===e){const k=document.getElementById("mobile-mirror-img");k&&d&&p.snapshotDataUrl?(k.style.transition="",k.style.transform="",k.src=p.snapshotDataUrl):m(!1)}(t==="tap"||t==="openSpaces"||t==="back")&&(te=window.setTimeout(()=>{te=null,g==="spaces"&&i===e&&!se&&!ne&&j(e,"refresh",void 0,!0)},950))}catch(c){const h=c instanceof Error?c.message:String(c);/Perintah Relay tidak dikenal|未知 Relay 指令|unknown/i.test(h)?(Q=!1,g==="spaces"&&i===e&&(r===X&&o(!1),m(!1),de(e,!1))):!n&&r===X&&v(h||"Sinkronisasi ruang habis waktu, silakan coba lagi")}finally{r===X&&(ne=!1,n||o(!1))}}async function Ce(e,t=!0){if(u){Ee=!0,I&&m(!1);try{const a=await u.rpc("relay.listThreads",{accountId:e},18e3);ue.set(e,a),Array.isArray(a.spaces)&&a.spaces.length>0&&be.set(e,{accountId:e,title:"Ruang",url:a.url,spaces:a.spaces,navTabs:a.navTabs,newSpaceLabel:a.newSpaceLabel})}catch(a){t||v(a instanceof Error?a.message:"Gagal menyinkronkan daftar obrolan samping")}finally{Ee=!1,(I||g==="account_chat")&&m(!1)}}}async function de(e,t=!0){if(u){H=!0,g==="spaces"&&m(!1);try{const a=await u.rpc("relay.listSpaces",{accountId:e},2e4);be.set(e,a)}catch(a){t||v(a instanceof Error?a.message:"Gagal menyinkronkan daftar ruang")}finally{H=!1,g==="spaces"&&m(!1)}}}async function ae(e,t){if(!u||!i)return;const a=i;H=!0,ie="native",v(t?`Membuka “${t}”…`:"Menyinkronkan ruang saat ini…",1600),$&&m(!1);try{const n=await u.rpc("relay.openSpace",{accountId:a,href:e||void 0,label:t||void 0,wantSnapshot:!1},3e4);$=n,n.messages&&n.messages.length>0&&_.set(a,{accountId:a,title:n.title,url:n.url,isGenerating:!!n.isGenerating,hasPendingApproval:!1,messages:n.messages})}catch(n){v(n instanceof Error?n.message:"Gagal membuka ruang")}finally{H=!1,m(!1)}}async function N(e,t){if(!u||!i||!$||z)return;const a=i,n=$.title,r=$.cropRect||void 0;z=!0,m(!1);try{const o=await u.rpc("relay.interactSpace",{accountId:a,action:e,title:n,cropRect:r,rx:t?.rx,ry:t?.ry,deltaY:t?.deltaY,actId:t?.actId,label:t?.label,wantSnapshot:t?.wantSnapshot??(ie==="snapshot"||e==="snapshot")},26e3);$=o,o.messages&&o.messages.length>0&&_.set(a,{accountId:a,title:o.title,url:o.url,isGenerating:!!o.isGenerating,hasPendingApproval:!1,messages:o.messages})}catch(o){v(o instanceof Error?o.message:"Gagal menyinkronkan tindakan halaman web")}finally{z=!1,m(!1)}}async function $e(e,t){if(!u||!i)return;const a=i;I=!1,g="account_chat",v(`Beralih ke “${t||"Percakapan"}”…`,1400),m(!1);try{const n=await u.rpc("relay.selectThread",{accountId:a,href:e||void 0,label:t||void 0},22e3);_.set(a,n),C="",i===a&&g==="account_chat"&&m(!0)}catch(n){v(n instanceof Error?n.message:"Gagal beralih obrolan samping")}}async function re(e,t,a=!0,n){if(u){H=!0,(g==="spaces"||g==="account_settings")&&m(!1);try{const r=await u.rpc("relay.navigateSection",{accountId:e,section:t,url:n?.url,clickLabel:n?.clickLabel},22e3),o=n?.targetBucket??(t==="settings"||g==="account_settings"?"settings":"spaces");Be.set(`${e}:${o}`,r)}catch(r){a||v(r instanceof Error?r.message:"Gagal membaca halaman")}finally{H=!1,m(!1)}}}function P(e){if(B=!1,I=!1,Y=!1,e==="groups"){g="groups",T=null,m(!1),O(!0);return}if(e==="spaces"){F(),$=null,g="spaces",m(!1),i&&(Q!==!1?j(i,"openSpaces"):de(i,!1));return}if(e==="account_settings"){F(),g="account_settings",m(!1),i&&re(i,"settings",!1,{targetBucket:"settings"});return}if(e==="relay_settings"){g="relay_settings",m(!1);return}if(F(),g="account_chat",C="",m(!0),i){const t=i;u?.rpc("relay.navigateSection",{accountId:t,section:"chat"}).catch(()=>{}),A(t,!0)}}async function qe(){if(!(!i||!u))try{await u.rpc("relay.approvePending",{accountId:i}),v("Perintah izin terkirim"),window.setTimeout(()=>i&&void A(i,!0),900)}catch(e){v(e instanceof Error?e.message:"Tindakan izin gagal")}}async function pt(){if(!i||!u)return;const e=i,t=document.getElementById("btn-load-earlier");t&&(t.disabled=!0,t.textContent="Memuat riwayat sebelumnya…");try{const a=await u.rpc("relay.loadEarlierChat",{accountId:e},2e4);_.set(e,a),g==="account_chat"&&i===e&&(C="",fe(e))}catch(a){v(a instanceof Error?a.message:"Gagal memuat riwayat sebelumnya"),t&&(t.disabled=!1,t.textContent="↑ Muat riwayat sebelumnya")}}function Ne(){document.getElementById("btn-load-earlier")?.addEventListener("click",()=>void pt()),document.getElementById("btn-sync-history-empty")?.addEventListener("click",()=>{i&&(v("Menyinkronkan riwayat akun ini…",1600),C="",A(i,!1))})}function ht(){Ne(),document.getElementById("btn-pair-submit")?.addEventListener("click",()=>{const s=document.getElementById("pair-url-input")?.value||"",d=_e(s,window.location.origin);if(!d){/^wss?:\/\//i.test(s.trim())||s.includes(".workers.dev")?v("Ini alamat relay mentah. Kembali ke komputer, klik “Salin tautan pemasangan eksternal” (berisi nomor ruangan & kunci), lalu tempel di sini",4e3):v("Tautan pemasangan tidak dikenali. Klik “Salin tautan pemasangan” di komputer lalu tempel tautan lengkapnya",3200);return}He(d),xe(d),v("Pemasangan berhasil, menyambungkan ke komputer…")}),document.querySelectorAll("[data-open-switcher]").forEach(s=>{s.addEventListener("click",()=>{I=!1,B=!B,m(!1)})}),document.getElementById("btn-open-threads")?.addEventListener("click",()=>{B=!1,I=!I,m(!1),I&&i&&Ce(i,!1)}),document.getElementById("threads-backdrop")?.addEventListener("click",()=>{I=!1,m(!1)}),document.getElementById("btn-close-threads")?.addEventListener("click",()=>{I=!1,m(!1)}),document.getElementById("btn-drawer-refresh-threads")?.addEventListener("click",()=>{i&&Ce(i,!1)}),document.getElementById("btn-open-relay-settings")?.addEventListener("click",()=>{P("relay_settings")}),document.getElementById("btn-back-from-relay")?.addEventListener("click",()=>{P("account_chat")}),document.getElementById("btn-drawer-new-chat")?.addEventListener("click",async s=>{if(!i||!u)return;const d=s.currentTarget?.dataset.newSideLabel||"";I=!1;try{d?(await $e("",d),v("Obrolan samping baru dimulai")):(await u.rpc("relay.newChat",{accountId:i}),_.delete(i),he.delete(i),C="",v("Percakapan baru dimulai"),m(!0),window.setTimeout(()=>i&&void A(i,!0),1200))}catch(p){v(p instanceof Error?p.message:"Gagal memulai percakapan baru")}}),document.querySelectorAll("[data-select-thread-idx]").forEach(s=>{s.addEventListener("click",()=>{$e(s.dataset.threadHref||"",s.dataset.threadLabel||"")})}),document.querySelectorAll("[data-open-muse-nav-label]").forEach(s=>{s.addEventListener("click",async()=>{if(!i)return;const d=s.dataset.openMuseNavHref||"",p=s.dataset.openMuseNavLabel||"";I=!1,/spaces|空间|ruang/i.test(d+" "+p)?P("spaces"):/settings|设置|pengaturan/i.test(d+" "+p)?P("account_settings"):(g="spaces",m(!1),await re(i,"openItem",!1,{url:d,clickLabel:p,targetBucket:"spaces"}))})}),document.getElementById("btn-drawer-go-main")?.addEventListener("click",()=>{$e("https://muse.ai/","Obrolan utama")}),document.getElementById("btn-drawer-go-spaces")?.addEventListener("click",()=>P("spaces")),document.getElementById("btn-drawer-go-acc-settings")?.addEventListener("click",()=>P("account_settings")),document.querySelectorAll("[data-nav-tab]").forEach(s=>{s.addEventListener("click",()=>{const d=s.dataset.navTab;d&&P(d)})}),document.getElementById("btn-refresh-spaces")?.addEventListener("click",()=>{i&&de(i,!1)}),document.getElementById("btn-spaces-reload")?.addEventListener("click",()=>{i&&de(i,!1)}),document.getElementById("btn-spaces-live-current")?.addEventListener("click",()=>{ae("","")}),document.getElementById("btn-new-space")?.addEventListener("click",s=>{const d=s.currentTarget?.dataset.newSpaceLabel||"Ruang baru";ae("",d)}),document.getElementById("btn-back-spaces-list")?.addEventListener("click",()=>{$=null,m(!1)}),document.getElementById("btn-refresh-space-detail")?.addEventListener("click",()=>{$&&N("refresh")}),document.getElementById("btn-refresh-space-empty")?.addEventListener("click",()=>{$&&ae($.url||"",$.title||"")}),document.getElementById("btn-toggle-space-view")?.addEventListener("click",()=>{$&&(ie==="snapshot"?(ie="native",m(!1)):(ie="snapshot",$.snapshotDataUrl?m(!1):N("snapshot",{wantSnapshot:!0})))}),document.getElementById("btn-mirror-back")?.addEventListener("click",()=>{i&&j(i,"back")}),document.getElementById("btn-mirror-refresh")?.addEventListener("click",()=>{i&&j(i,"reload")});const e=document.getElementById("mobile-mirror-stage");if(e){let s=0,d=0,p=!1,k=0;const f=(w,b)=>{const x=(document.getElementById("mobile-mirror-img")||e).getBoundingClientRect();return x.width<20||x.height<20?null:{rx:Math.max(0,Math.min(1,(w-x.left)/x.width)),ry:Math.max(0,Math.min(1,(b-x.top)/x.height)),rect:x}},y=(w,b)=>{const L=e.getBoundingClientRect(),x=document.createElement("span");x.className="space-tap-dot",x.style.left=`${w-L.left}px`,x.style.top=`${b-L.top}px`,e.appendChild(x),window.setTimeout(()=>x.remove(),420)};e.addEventListener("touchstart",w=>{if(w.touches.length!==1)return;p=!0,s=w.touches[0].clientX,d=w.touches[0].clientY;const b=document.getElementById("mobile-mirror-img");b&&(b.style.transition="none")},{passive:!0}),e.addEventListener("touchmove",w=>{if(!p||w.touches.length!==1)return;w.preventDefault();const b=w.touches[0].clientY-d,L=w.touches[0].clientX-s;if(Math.abs(b)>8&&Math.abs(b)>=Math.abs(L)){const x=document.getElementById("mobile-mirror-img");if(x){const J=Math.max(-68,Math.min(68,Math.round(b*.35)));x.style.transform=`translateY(${J}px)`}}},{passive:!1}),e.addEventListener("touchend",w=>{if(!p||!i)return;p=!1,k=Date.now();const b=document.getElementById("mobile-mirror-img"),L=w.changedTouches[0];if(!L){b&&(b.style.transition="transform 160ms ease",b.style.transform="");return}const x=L.clientX-s,J=L.clientY-d,ee=f(L.clientX,L.clientY);if(!ee){b&&(b.style.transition="transform 160ms ease",b.style.transform="");return}if(Math.abs(J)>=20&&Math.abs(J)>=Math.abs(x)){const We=Math.round(-J*1.8);b&&(b.style.transition="transform 180ms ease",b.style.transform=""),j(i,"scroll",{rx:ee.rx,ry:ee.ry,deltaY:We})}else b&&(b.style.transition="transform 120ms ease",b.style.transform=""),Math.hypot(x,J)<18&&(y(L.clientX,L.clientY),j(i,"tap",{rx:ee.rx,ry:ee.ry}))}),e.addEventListener("click",w=>{if(Date.now()-k<500||!i)return;const b=f(w.clientX,w.clientY);b&&(y(w.clientX,w.clientY),j(i,"tap",{rx:b.rx,ry:b.ry}))});let S=null,q=0;e.addEventListener("wheel",w=>{if(w.preventDefault(),!i)return;q+=w.deltaY;const b=f(w.clientX,w.clientY)||{rx:.5,ry:.5};S&&window.clearTimeout(S),S=window.setTimeout(()=>{const L=Math.round(q);q=0,i&&Math.abs(L)>=10&&j(i,"scroll",{rx:b.rx,ry:b.ry,deltaY:L})},120)},{passive:!1})}const t=document.getElementById("space-live-iframe");t&&$&&$.spaceHtml&&(t.srcdoc=st($)),document.getElementById("btn-space-snap-refresh")?.addEventListener("click",()=>{N("snapshot",{wantSnapshot:!0})}),document.getElementById("btn-space-scroll-up")?.addEventListener("click",()=>{N("scroll",{deltaY:-440,wantSnapshot:!0})}),document.getElementById("btn-space-scroll-down")?.addEventListener("click",()=>{N("scroll",{deltaY:440,wantSnapshot:!0})}),document.getElementById("space-mirror-stage")?.addEventListener("click",s=>{if(z)return;const d=s.currentTarget,p=document.getElementById("space-mirror-img");if(!d||!p)return;const k=p.getBoundingClientRect();if(k.width<20||k.height<20)return;const f=Math.max(0,Math.min(1,(s.clientX-k.left)/k.width)),y=Math.max(0,Math.min(1,(s.clientY-k.top)/k.height)),S=document.createElement("span");S.className="space-tap-dot",S.style.left=`${f*100}%`,S.style.top=`${y*100}%`,d.appendChild(S),window.setTimeout(()=>S.remove(),480),N("tap",{rx:f,ry:y,wantSnapshot:!0})}),document.getElementById("btn-space-open-chat")?.addEventListener("click",()=>{g="account_chat",C="",m(!0),i&&A(i,!0)}),document.getElementById("btn-spaces-focus-desktop")?.addEventListener("click",async()=>{!i||!u||(await u.rpc("relay.navigateSection",{accountId:i,section:"focusDesktop"}),v("Akun ini kini ditampilkan di latar depan komputer"))}),document.querySelectorAll("[data-open-space-label]").forEach(s=>{s.addEventListener("click",()=>{ae(s.dataset.openSpaceHref||"",s.dataset.openSpaceLabel||"")})}),document.querySelectorAll("[data-space-action]").forEach(s=>{s.addEventListener("click",()=>{ae("",s.dataset.spaceAction||"")})}),document.getElementById("btn-set-refresh-quota")?.addEventListener("click",async()=>{v("Menyinkronkan kuota semua akun…",1400);try{await u?.rpc("relay.refreshQuota",{})}catch{}W="",await O(!1),m(!1)}),document.getElementById("btn-set-reload-web")?.addEventListener("click",async()=>{!i||!u||(v("Memuat ulang halaman web Muse akun ini…",1500),await u.rpc("relay.navigateSection",{accountId:i,section:"reload"}),v("Halaman web dimuat ulang"))}),document.getElementById("btn-set-open-muse-settings")?.addEventListener("click",()=>{i&&(v("Menyinkronkan pengaturan web Muse akun ini…",1500),re(i,"settings",!1,{targetBucket:"settings"}))}),document.getElementById("btn-set-focus-desktop")?.addEventListener("click",async()=>{!i||!u||(await u.rpc("relay.navigateSection",{accountId:i,section:"focusDesktop"}),v("Akun ini kini ditampilkan di latar depan komputer"))}),document.getElementById("btn-set-go-chat")?.addEventListener("click",()=>P("account_chat")),document.querySelectorAll("[data-open-settings-label]").forEach(s=>{s.addEventListener("click",async()=>{if(!i)return;const d=s.dataset.openSettingsHref||"",p=s.dataset.openSettingsLabel||"";v(`Menyinkronkan “${p}”…`,1400),await re(i,"openItem",!1,{url:d,clickLabel:p,targetBucket:"settings"})})}),document.getElementById("switcher-backdrop")?.addEventListener("click",()=>{B=!1,m(!1)}),document.getElementById("btn-close-sheet")?.addEventListener("click",()=>{B=!1,m(!1)}),document.querySelectorAll("[data-switch-account]").forEach(s=>{s.addEventListener("click",()=>{const d=s.dataset.switchAccount;d&&we(d)})}),document.getElementById("btn-sw-refresh")?.addEventListener("click",async()=>{v("Menyinkronkan status semua akun…",1200);try{await u?.rpc("relay.refreshQuota",{})}catch{}W="",await O(!1),m(!1)}),document.getElementById("btn-sw-best")?.addEventListener("click",async()=>{if(u){B=!1;try{const s=await u.rpc("relay.switchBest",{handoff:!1});s?.accountId&&(v(`Beralih ke akun paling lega: ${s.alias||""}`),we(s.accountId))}catch(s){v(s instanceof Error?s.message:"Gagal beralih")}}}),document.getElementById("btn-sw-acc-settings")?.addEventListener("click",()=>P("account_settings")),document.getElementById("btn-sw-relay-conn")?.addEventListener("click",()=>P("relay_settings")),document.getElementById("btn-refresh-snapshot")?.addEventListener("click",async()=>{v("Menyinkronkan status komputer…",1200),W="",await O(!1),m(!1)}),document.querySelectorAll("[data-open-group]").forEach(s=>{s.addEventListener("click",()=>{const d=s.dataset.openGroup;d&&(T=d,g="group_chat",le="",m(!0),me(d,!1))})}),document.getElementById("btn-back-groups")?.addEventListener("click",()=>{T=null,g="groups",m(!1),O(!0)}),document.getElementById("btn-refresh-chat")?.addEventListener("click",()=>{i&&(C="",A(i,!1))}),document.getElementById("btn-refresh-group")?.addEventListener("click",()=>{T&&(le="",me(T,!1))}),document.getElementById("btn-new-chat")?.addEventListener("click",async()=>{if(!(!i||!u))try{await u.rpc("relay.newChat",{accountId:i}),_.delete(i),he.delete(i),C="",v("Percakapan baru dimulai"),m(!0),window.setTimeout(()=>i&&void A(i,!0),1200)}catch(s){v(s instanceof Error?s.message:"Gagal memulai percakapan baru")}}),document.getElementById("btn-handoff-chat")?.addEventListener("click",async()=>{if(!(!i||!u)){v("Mengambil konteks dan beralih ke akun paling lega…");try{const s=await u.rpc("relay.switchBest",{currentAccountId:i,handoff:!0});s?.accountId&&(v(`Obrolan dilanjutkan di ${s.alias||"akun paling lega"}`),we(s.accountId))}catch(s){v(s instanceof Error?s.message:"Gagal melanjutkan obrolan di akun lain")}}}),document.getElementById("btn-approve-pending")?.addEventListener("click",()=>void qe()),document.getElementById("btn-toggle-prompts")?.addEventListener("click",()=>{Y=!Y,m(!1)}),document.querySelectorAll("[data-quick-prompt]").forEach(s=>{s.addEventListener("click",()=>{const d=document.getElementById("chat-input");if(!d)return;d.value=s.dataset.quickPrompt||"",K(d),Y=!1,m(!1);const p=document.getElementById("chat-input");p&&(p.value=s.dataset.quickPrompt||"",K(p),p.focus())})}),document.querySelectorAll("[data-mention]").forEach(s=>{s.addEventListener("click",()=>{const d=document.getElementById("group-input");if(!d)return;const p=s.dataset.mention||"";d.value=d.value?`${d.value.trimEnd()} ${p}`:p,K(d),d.focus()})});const a=document.getElementById("chat-input");a?.addEventListener("input",()=>K(a));const n=document.getElementById("group-input");n?.addEventListener("input",()=>K(n));const r=document.getElementById("app"),o=s=>{r?.classList.toggle("kb-open",s)};a?.addEventListener("focus",()=>o(!0)),a?.addEventListener("blur",()=>window.setTimeout(()=>o(!1),120)),n?.addEventListener("focus",()=>o(!0)),n?.addEventListener("blur",()=>window.setTimeout(()=>o(!1),120));const c=async()=>{const s=document.getElementById("chat-input");if(!s||!i||!u||D)return;const d=s.value.trim();if(!d)return;const p=i;D=!0,s.value="",K(s),he.set(p,{text:d,atMs:Date.now()}),fe(p);const k=document.getElementById("btn-send-chat");k&&(k.disabled=!0);try{await u.rpc("relay.sendChat",{accountId:p,text:d},35e3),window.setTimeout(()=>i===p&&void A(p,!0),900)}catch(f){v(f instanceof Error?f.message:"Gagal mengirim")}finally{D=!1;const f=document.getElementById("btn-send-chat");f&&(f.disabled=!1)}};document.getElementById("btn-send-chat")?.addEventListener("click",()=>void c()),a?.addEventListener("keydown",s=>{s.key==="Enter"&&!s.shiftKey&&!s.isComposing&&(s.preventDefault(),c())});const h=async()=>{const s=document.getElementById("group-input");if(!s||!T||!u||D)return;const d=s.value.trim();if(!d)return;const p=T;D=!0,s.value="",K(s);const k=document.getElementById("btn-send-group");k&&(k.disabled=!0);try{await u.rpc("relay.sendGroup",{groupId:p,text:d},35e3),await me(p,!0)}catch(f){v(f instanceof Error?f.message:"Gagal mengirim pesan grup")}finally{D=!1;const f=document.getElementById("btn-send-group");f&&(f.disabled=!1)}};document.getElementById("btn-send-group")?.addEventListener("click",()=>void h()),n?.addEventListener("keydown",s=>{s.key==="Enter"&&!s.shiftKey&&!s.isComposing&&(s.preventDefault(),h())}),document.getElementById("btn-copy-pair-url")?.addEventListener("click",async()=>{if(!u)return;const s=Fe(u.config);try{await navigator.clipboard.writeText(s),v("Tautan pemasangan lengkap tersalin; bisa langsung dibuka di Safari")}catch{v("Salin saja tautan di bilah alamat browser",2800)}}),document.getElementById("btn-reconnect")?.addEventListener("click",()=>{u&&(xe(u.config),v("Menyambungkan ulang…"))}),document.getElementById("btn-unpair")?.addEventListener("click",()=>{u?.destroy(),u=null,E=null,_.clear(),ue.clear(),be.clear(),$=null,Be.clear(),oe.clear(),i=null,T=null,B=!1,I=!1,Ve(),v("Pemasangan diputuskan"),m(!1)})}window.addEventListener("message",e=>{const t=e.data;!t||t.type!=="__muse_phone_space_act__"||g!=="spaces"||!$||z||N("clickAct",{actId:typeof t.actId=="string"?t.actId:"",label:typeof t.label=="string"?t.label:"",wantSnapshot:!1})});if("serviceWorker"in navigator&&window.location.protocol!=="file:"){let e=!1;navigator.serviceWorker.addEventListener("controllerchange",()=>{e||(e=!0,window.location.reload())}),window.addEventListener("load",()=>{navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).then(t=>{t.update().catch(()=>{}),document.addEventListener("visibilitychange",()=>{document.hidden||t.update().catch(()=>{})})}).catch(()=>{})})}const mt=Je(),Ae=mt||ze();Ae?xe(Ae):m(!1);
