/* WorkUco — pestaña "Convocatorias" del panel de empresa: planes, Mi equipo, Nueva convocatoria y Enviadas. */
'use strict';

(function () {
  const W = window.WK;
  const { api, esc, toast, icon, fmtDate, timeAgo } = W;
  const money = (n) => `$ ${Number(n).toLocaleString('es-AR')}`;
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  let root = null; let ctx = {}; let view = 'new'; let st = null; let team = []; let callouts = []; let detail = null; let filter = 'all';

  async function render(el, opts = {}) {
    root = el; ctx = opts;
    root.innerHTML = '<div class="skeleton" style="height:260px"></div>';
    try {
      [st, { members: team }, { callouts }] = await Promise.all([
        api('/api/company/convoca'), api('/api/company/convoca/team'), api('/api/company/convoca/callouts')]);
    } catch (e) { root.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; return; }
    paint();
  }

  function paint() {
    if (detail) { root.innerHTML = detailHtml(); return; }
    if (!st.active) { root.innerHTML = salesHtml(); return; }
    const plan = st.plans.find((p) => p.id === st.plan);
    root.innerHTML = `
      <section class="co-panel-hero">
        <div>
          <p class="co-kicker"><span class="co-dot" aria-hidden="true"></span> ${esc(plan.name)} · activo hasta el ${fmtDate(st.until)}</p>
          <h1>Convocá a tu equipo <span class="lime">con un clic</span>.</h1>
          <p>Elegí a quiénes, escribí el mensaje y mandalo. Ves al toque quién dice <strong>Voy</strong> y quién <strong>No puedo</strong>.</p>
        </div>
        <div class="co-meter" aria-label="Personas en tu lista">
          <strong>${team.length}</strong><span>de ${st.maxMembers} personas</span>
          <i style="--w:${Math.min(100, Math.round((team.length / st.maxMembers) * 100))}%"></i>
        </div>
      </section>
      <div class="co-seg" role="tablist" aria-label="Convocatorias">
        ${[['new', 'Nueva convocatoria'], ['team', `Mi equipo (${team.length})`], ['sent', `Enviadas (${callouts.length})`]].map(([id, label]) =>
          `<button type="button" role="tab" aria-selected="${view === id}" class="${view === id ? 'is-on' : ''}" data-co-view="${id}">${esc(label)}</button>`).join('')}
      </div>
      <div class="co-body">${view === 'team' ? teamHtml() : view === 'sent' ? sentHtml() : newHtml()}</div>`;
  }

  /* ---------- sin plan: los dos planes, sólo lo que incluye de verdad ---------- */
  function salesHtml() {
    const req = st.reqPlan ? st.plans.find((p) => p.id === st.reqPlan) : null;
    return `
      <section class="co-sale">
        <p class="co-kicker"><span class="co-dot" aria-hidden="true"></span> Herramienta para empresas</p>
        <h1>Tu equipo, <span class="lime">convocado con un clic</span>.</h1>
        <p class="co-sale-sub">Cuando sale un trabajo para tu cuadrilla, no le escribas a cada uno. Cargá tu equipo una vez, escribí el mensaje y mandalo a todos o a un grupo. Cada persona responde <strong>Voy</strong> o <strong>No puedo</strong> desde su link y vos lo ves en una lista.</p>
        <ol class="co-steps">
          <li><b>1</b><span><strong>Cargá tu equipo</strong> desde una planilla (Excel o Google Sheets) o sumá a tus postulantes.</span></li>
          <li><b>2</b><span><strong>Escribí el mensaje</strong> y elegí a quiénes: todos o un grupo (poda, cosecha…).</span></li>
          <li><b>3</b><span><strong>Mirá las respuestas</strong>: quién va, quién no y quién no contestó todavía.</span></li>
        </ol>
        <p class="co-honest">${icon('bell', 16)} A quien tiene cuenta en WorkUco le llega a la campanita y al celular. Al resto se lo mandás vos por WhatsApp con el mensaje ya armado: un toque por persona, sin escribir nada.</p>
        <div class="co-plans">
          ${st.plans.map((p) => `
            <article class="co-plan${p.id === 'cuadrilla' ? ' is-big' : ''}">
              <h2>${esc(p.name.replace('Convocatoria ', ''))}</h2>
              <p class="co-price">${money(p.price)}<small> / 30 días</small></p>
              <ul>
                <li>${icon('users', 16)} <span>Hasta <strong>${p.maxMembers} personas</strong> en tu lista</span></li>
                <li>${icon('send', 16)} <span>Hasta 3 convocatorias por día</span></li>
                <li>${icon('check', 16)} <span>Respuestas Voy / No puedo y notas</span></li>
                <li>${icon('whatsapp', 16)} <span>Mensaje de WhatsApp armado para cada persona</span></li>
              </ul>
              ${st.payEnabled
                ? `<button class="btn ${p.id === 'cuadrilla' ? 'btn-primary' : 'btn-outline'}" type="button" data-co-pay="${p.id}">Pagar con Mercado Pago</button>`
                : req && req.id === p.id
                  ? '<p class="co-req">Lo pediste. Te contactamos para activarlo.</p><button class="link-btn" type="button" data-co-unreq>Cancelar pedido</button>'
                  : `<button class="btn ${p.id === 'cuadrilla' ? 'btn-primary' : 'btn-outline'}" type="button" data-co-req="${p.id}">Pedir este plan</button>`}
            </article>`).join('')}
        </div>
        <p class="co-fine">Pago único por 30 días, sin débito automático. Si renovás el mismo plan, los días se suman.</p>
      </section>
      ${callouts.length ? `<h2 class="co-h2">Tus convocatorias anteriores</h2>${sentHtml()}` : ''}`;
  }

  /* ---------- nueva convocatoria ---------- */
  const groups = () => [...new Set(team.map((m) => m.group).filter(Boolean))].sort();
  function audience(group) {
    const list = team.filter((m) => !group || m.group === group);
    const acc = list.filter((m) => m.hasAccount).length;
    return { total: list.length, acc, wa: list.length - acc };
  }
  function audienceText(group) {
    const a = audience(group);
    if (!a.total) return 'No hay personas en ese grupo.';
    return `Le llega a la campanita de WorkUco de <strong>${a.acc}</strong> (y al celular si activaron los avisos) · por WhatsApp se lo mandás vos a <strong>${a.wa}</strong>`;
  }
  function newHtml() {
    if (!team.length) {
      return `<div class="co-empty">${icon('users', 28)}<h2>Primero cargá tu equipo</h2><p>Subí la planilla con nombre y celular, o sumá a tus postulantes.</p>
        <button class="btn btn-primary" type="button" data-co-view="team">Cargar mi equipo</button></div>`;
    }
    return `
      <form class="co-form" id="co-new" novalidate>
        <div class="field"><label for="co-title">Título</label>
          <input class="input" id="co-title" maxlength="80" required placeholder="Ej.: Poda en finca, lunes 7 hs"></div>
        <div class="field"><label for="co-msg">Mensaje</label>
          <textarea class="input" id="co-msg" rows="6" maxlength="1000" required placeholder="Dónde, cuándo, qué tienen que llevar…"></textarea>
          <p class="field-hint"><span id="co-count">0</span> / 1000 · Texto simple: va igual para todos.</p></div>
        <div class="co-form-row">
          <div class="field"><label for="co-group">¿A quiénes?</label>
            <select class="input" id="co-group"><option value="">Todo el equipo (${team.length})</option>
              ${groups().map((g) => `<option value="${esc(g)}">${esc(g)} (${team.filter((m) => m.group === g).length})</option>`).join('')}</select></div>
          <div class="field"><label for="co-deadline">Responder hasta (opcional)</label>
            <input class="input" id="co-deadline" type="datetime-local"></div>
        </div>
        <p class="co-audience" id="co-aud">${audienceText('')}</p>
        <div class="alert alert-error" id="co-new-err" hidden></div>
        <button class="btn btn-primary btn-lg" type="submit">${icon('send', 18)} Enviar convocatoria</button>
        <p class="co-fine">El mensaje dice que lo manda ${esc(ctx.companyName || 'tu empresa')} a través de WorkUco y trae un link para responder y para darse de baja. Podés mandar una cada 10 minutos y hasta 3 por día.</p>
      </form>`;
  }

  /* ---------- mi equipo ---------- */
  function teamHtml() {
    const jobs = ctx.jobs || [];
    return `
      <div class="co-cards2">
        <form class="co-box" id="co-import" novalidate>
          <h2>${icon('file', 20)} Subir tu planilla</h2>
          <p>Columnas: <strong>Nombre</strong>, <strong>Celular</strong> y, si querés, <strong>Mail</strong> y <strong>Grupo</strong>. Guardala como CSV desde Excel o Google Sheets, o copiá las filas y pegalas acá.</p>
          <input class="input" type="file" id="co-file" accept=".csv,.txt,text/csv">
          <textarea class="input" id="co-paste" rows="4" placeholder="Nombre;Celular;Grupo&#10;Juan Pérez;261 555 1234;Poda"></textarea>
          <label class="check-row"><input type="checkbox" id="co-consent"><span>Declaro que estas personas son de mi equipo y aceptaron que las contacte por este medio.</span></label>
          <div class="alert alert-error" id="co-import-err" hidden></div>
          <div id="co-import-out"></div>
          <button class="btn btn-primary" type="submit">Cargar a mi lista</button>
        </form>
        <form class="co-box" id="co-apps" novalidate>
          <h2>${icon('users', 20)} Sumar postulantes</h2>
          <p>Traé a la gente que se postuló a tus avisos (incluidos los que cargaste a mano).</p>
          <select class="input" id="co-app-job"><option value="">Todos mis avisos</option>${jobs.map((j) => `<option value="${esc(j.id)}">${esc(j.title)}</option>`).join('')}</select>
          <select class="input" id="co-app-stage"><option value="">Todas las etapas</option>${(ctx.stages || []).map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('')}</select>
          <input class="input" id="co-app-group" maxlength="40" placeholder="Grupo (opcional), ej.: Cosecha">
          <button class="btn btn-outline" type="submit">Sumar a mi lista</button>
        </form>
      </div>
      <div class="co-list-head">
        <h2>Tu lista <small>${team.length} / ${st.maxMembers}</small></h2>
        <input class="input input-sm" id="co-q" placeholder="Buscar por nombre o grupo" aria-label="Buscar en tu lista">
        ${team.length ? '<button class="link-btn co-danger" type="button" data-co-clear>Borrar toda la lista</button>' : ''}
      </div>
      <ul class="co-people" id="co-people">${peopleHtml(team)}</ul>`;
  }
  function peopleHtml(list) {
    if (!list.length) return '<li class="co-none">Todavía no hay nadie en tu lista.</li>';
    return list.map((m) => `
      <li data-name="${esc(`${m.name} ${m.group}`.toLowerCase())}">
        <span class="co-av" aria-hidden="true">${esc(m.name.charAt(0))}</span>
        <span class="co-who"><strong>${esc(m.name)}</strong><small>${esc(m.phone ? `+${m.phone}` : m.email)}${m.group ? ` · ${esc(m.group)}` : ''}</small></span>
        <span class="co-chan ${m.hasAccount ? 'is-wk' : ''}">${m.hasAccount ? 'Cuenta WorkUco' : 'WhatsApp'}</span>
        <button class="icon-btn" type="button" data-co-del="${esc(m.id)}" aria-label="Sacar a ${esc(m.name)} de la lista">${icon('trash', 16)}</button>
      </li>`).join('');
  }

  /* ---------- enviadas ---------- */
  function counts(c) {
    return `<span class="co-n co-n-yes">✓ Voy <b>${c.voy}</b></span><span class="co-n co-n-no">✕ No puedo <b>${c.no}</b></span><span class="co-n co-n-wait">⏳ Sin respuesta <b>${c.pending}</b></span>`;
  }
  function sentHtml() {
    if (!callouts.length) return '<div class="co-empty"><h2>Todavía no mandaste convocatorias</h2><p>Cuando mandes una, acá vas a ver quién respondió.</p></div>';
    return `<div class="co-sent">${callouts.map((c) => `
      <button type="button" class="co-sent-card" data-co-open="${esc(c.id)}">
        <span class="co-sent-top"><strong>${esc(c.title)}</strong><small>${timeAgo(c.createdAt)}${c.deadline ? ` · hasta ${fmtDate(c.deadline)}` : ''}</small></span>
        <span class="co-counts">${counts(c.counts)}</span>
        <span class="co-bar" aria-hidden="true"><i class="y" style="flex:${c.counts.voy}"></i><i class="n" style="flex:${c.counts.no}"></i><i class="w" style="flex:${c.counts.pending}"></i></span>
      </button>`).join('')}</div>`;
  }
  function detailHtml() {
    const c = detail.callout;
    const rows = detail.recipients.filter((r) => filter === 'all' || (filter === 'pending' ? !r.response : r.response === filter));
    const waLeft = detail.recipients.filter((r) => !r.notified && r.waUrl && !r.response).length;
    const backTo = st.active ? 'Volver' : 'Volver a los planes';
    return `
      <button class="link-btn co-back" type="button" data-co-back>${icon('left', 16)} ${backTo}</button>
      <section class="co-detail-head">
        <div><p class="co-kicker">${c.closed ? 'Cerrada' : 'Abierta'} · enviada ${timeAgo(c.createdAt)}${c.deadline ? ` · responder hasta ${fmtDate(c.deadline)}` : ''}</p>
          <h1>${esc(c.title)}</h1><p class="co-msg-prev">${esc(c.message)}</p></div>
        <div class="co-big">
          <div class="co-big-yes"><b>${c.counts.voy}</b><span>Voy</span></div>
          <div class="co-big-no"><b>${c.counts.no}</b><span>No puedo</span></div>
          <div class="co-big-wait"><b>${c.counts.pending}</b><span>Sin respuesta</span></div>
        </div>
      </section>
      ${waLeft ? `<p class="co-honest">${icon('whatsapp', 16)} ${plural(waLeft, 'persona no tiene', 'personas no tienen')} cuenta en WorkUco: mandales el mensaje con el botón verde. Ya va armado, con su link para responder.</p>` : ''}
      <div class="co-filters" role="group" aria-label="Filtrar">
        ${[['all', 'Todos'], ['voy', 'Voy'], ['no', 'No puedo'], ['pending', 'Sin respuesta']].map(([id, l]) =>
          `<button type="button" class="chip-filter${filter === id ? ' is-on' : ''}" data-co-filter="${id}">${l}</button>`).join('')}
      </div>
      <ul class="co-rec">${rows.map((r) => `
        <li>
          <span class="co-who"><strong>${esc(r.name)}</strong><small>${r.optedOut ? 'Se dio de baja' : r.notified ? 'Le llegó por WorkUco' : r.phone ? `WhatsApp +${esc(r.phone)}` : 'Sin celular'}</small></span>
          <span class="co-resp ${r.response ? `is-${r.response}` : ''}">${r.response === 'voy' ? '✓ Voy' : r.response === 'no' ? '✕ No puedo' : '⏳'}${r.manual ? ' <small>(a mano)</small>' : ''}</span>
          <span class="co-note-txt">${r.note ? `“${esc(r.note)}”` : ''}</span>
          <span class="co-row-act">
            ${r.waUrl && !r.response ? `<a class="btn ${r.notified ? 'btn-outline' : 'btn-wa'} btn-sm" href="${esc(r.waUrl)}" target="_blank" rel="noopener" data-co-wa>${icon('whatsapp', 15)} Abrir WhatsApp</a>` : ''}
            ${r.optedOut ? '' : `<button class="icon-btn" type="button" data-co-mark="voy" data-id="${esc(r.id)}" aria-label="Marcar que ${esc(r.name)} va" title="Marcar Voy">✓</button>
            <button class="icon-btn" type="button" data-co-mark="no" data-id="${esc(r.id)}" aria-label="Marcar que ${esc(r.name)} no puede" title="Marcar No puedo">✕</button>
            ${r.response ? `<button class="icon-btn" type="button" data-co-mark="" data-id="${esc(r.id)}" aria-label="Borrar la respuesta de ${esc(r.name)}" title="Sin respuesta">↺</button>` : ''}`}
          </span>
        </li>`).join('') || '<li class="co-none">Nadie en este filtro.</li>'}</ul>`;
  }

  /* Excel en español guarda los CSV en Windows-1252: si no es UTF-8 válido, se lee así */
  async function readFileText(file) {
    const buf = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) { return new TextDecoder('windows-1252').decode(buf); }
  }
  async function reload() {
    [st, { members: team }, { callouts }] = await Promise.all([
      api('/api/company/convoca'), api('/api/company/convoca/team'), api('/api/company/convoca/callouts')]);
  }
  async function openDetail(id) {
    detail = await api(`/api/company/convoca/callouts/${encodeURIComponent(id)}`);
    filter = 'all'; paint(); window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.addEventListener('click', async (e) => {
    if (!root || !root.contains(e.target)) return;
    const t = e.target.closest('[data-co-view],[data-co-req],[data-co-unreq],[data-co-pay],[data-co-del],[data-co-clear],[data-co-open],[data-co-back],[data-co-filter],[data-co-mark]');
    if (!t) return;
    try {
      if (t.dataset.coView) { view = t.dataset.coView; detail = null; paint(); return; }
      if (t.dataset.coReq) { st = await api('/api/company/convoca/request', { method: 'POST', body: { plan: t.dataset.coReq } }); toast('Listo: te contactamos para activarlo', 'ok'); paint(); return; }
      if ('coUnreq' in t.dataset) { st = await api('/api/company/convoca/request', { method: 'DELETE' }); paint(); return; }
      if (t.dataset.coPay) { t.disabled = true; const r = await api('/api/company/convoca/checkout', { method: 'POST', body: { plan: t.dataset.coPay } }); window.location.href = r.url; return; }
      if (t.dataset.coDel) { await api(`/api/company/convoca/team/${encodeURIComponent(t.dataset.coDel)}`, { method: 'DELETE' }); team = team.filter((m) => m.id !== t.dataset.coDel); paint(); return; }
      if ('coClear' in t.dataset) {
        if (!window.confirm(`¿Borrar a las ${team.length} personas de tu lista? No se puede deshacer.`)) return;
        await api('/api/company/convoca/team', { method: 'DELETE' }); team = []; paint(); return;
      }
      if (t.dataset.coOpen) { await openDetail(t.dataset.coOpen); return; }
      if ('coBack' in t.dataset) { detail = null; await reload(); view = 'sent'; paint(); return; }
      if (t.dataset.coFilter) { filter = t.dataset.coFilter; paint(); return; }
      if ('coMark' in t.dataset) {
        const r = await api(`/api/company/convoca/callouts/${encodeURIComponent(detail.callout.id)}/recipients/${encodeURIComponent(t.dataset.id)}`, { method: 'POST', body: { response: t.dataset.coMark || null } });
        detail.recipients = detail.recipients.map((x) => (x.id === r.recipient.id ? r.recipient : x));
        detail.callout = { ...detail.callout, counts: r.callout.counts }; paint();
      }
    } catch (err) { toast(err.message, 'error'); t.disabled = false; }
  });
  document.addEventListener('input', (e) => {
    if (!root || !root.contains(e.target)) return;
    if (e.target.id === 'co-msg') root.querySelector('#co-count').textContent = e.target.value.length;
    if (e.target.id === 'co-q') {
      const q = e.target.value.trim().toLowerCase();
      root.querySelectorAll('#co-people li[data-name]').forEach((li) => { li.hidden = q && !li.dataset.name.includes(q); });
    }
  });
  document.addEventListener('change', (e) => {
    if (root && e.target.id === 'co-group') root.querySelector('#co-aud').innerHTML = audienceText(e.target.value);
  });
  document.addEventListener('submit', async (e) => {
    if (!root || !root.contains(e.target)) return;
    e.preventDefault();
    const f = e.target; const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      if (f.id === 'co-new') {
        const err = f.querySelector('#co-new-err'); err.hidden = true;
        const dl = f.querySelector('#co-deadline').value;
        const r = await api('/api/company/convoca/callouts', { method: 'POST', body: {
          title: f.querySelector('#co-title').value, message: f.querySelector('#co-msg').value,
          group: f.querySelector('#co-group').value, deadline: dl ? new Date(dl).getTime() : null } }).catch((x) => { err.textContent = x.message; err.hidden = false; throw x; });
        toast(`Convocatoria enviada a ${plural(r.callout.counts.total, 'persona', 'personas')}`, 'ok');
        await reload(); await openDetail(r.callout.id);
      } else if (f.id === 'co-import') {
        const err = f.querySelector('#co-import-err'); err.hidden = true;
        const file = f.querySelector('#co-file').files[0];
        const csv = file ? await readFileText(file) : f.querySelector('#co-paste').value;
        const r = await api('/api/company/convoca/team/import', { method: 'POST', body: { csv, consent: f.querySelector('#co-consent').checked } })
          .catch((x) => { err.textContent = x.message; err.hidden = false; throw x; });
        const sk = r.skipped;
        const notes = [sk.dup && `${sk.dup} ya estaban`, sk.optout && `${sk.optout} se dieron de baja de tus mensajes`, sk.full && `${sk.full} no entraron porque llegaste al tope de tu plan`]
          .filter(Boolean).concat(r.errors.map((x) => `Línea ${x.line}: ${x.reason}`));
        await reload(); paint();
        root.querySelector('#co-import-out').innerHTML = `<div class="alert alert-ok"><strong>Sumaste ${plural(r.added, 'persona', 'personas')}.</strong>${notes.length ? `<ul>${notes.slice(0, 12).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</div>`;
      } else if (f.id === 'co-apps') {
        const r = await api('/api/company/convoca/team/from-applicants', { method: 'POST', body: {
          jobId: f.querySelector('#co-app-job').value, stage: f.querySelector('#co-app-stage').value, group: f.querySelector('#co-app-group').value } });
        toast(`Sumaste ${plural(r.added, 'persona', 'personas')}${r.skipped.dup ? ` (${r.skipped.dup} ya estaban)` : ''}`, 'ok');
        await reload(); paint();
      }
    } catch (err) { if (!err.status || err.status >= 500) toast(err.message, 'error'); }
    if (btn.isConnected) btn.disabled = false;
  });

  window.WKConvoca = { render };
}());
