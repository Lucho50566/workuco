/* =====================================================================
   WorkUco · Turnos de la Guía del Valle
   - Cliente: "Pedí tu turno" en la ficha (servicio → día → hora → datos) y /turno/:código.
   - Negocio: agenda del día y de la semana + configuración (desde "Tus fichas").
   Usa los helpers de app.js (window.WK). Las fechas son 'AAAA-MM-DD' de Mendoza:
   se leen siempre con getUTC* para que el navegador no las corra un día.
   ===================================================================== */
(function () {
  'use strict';
  const W = window.WK;
  const { $, $$, api, esc, toast } = W;

  const WD = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const WD_LONG = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const WEEK = [['lun', 'Lunes'], ['mar', 'Martes'], ['mie', 'Miércoles'], ['jue', 'Jueves'], ['vie', 'Viernes'], ['sab', 'Sábado'], ['dom', 'Domingo']];
  const DUR = [10, 15, 20, 30, 40, 45, 60, 75, 90, 120, 150, 180, 240, 300, 360, 480];
  /* duraciones rápidas para tocar; cualquier otra se escribe en minutos */
  const QUICK = [15, 20, 30, 40, 45, 60, 90];
  const STEP_OPTS = [10, 15, 20, 30, 40, 45, 60];
  const BUFFER_OPTS = [0, 5, 10, 15, 20, 30];
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  /* misma cuenta que el servidor (lib/turnos.js), para la vista previa sin turnos tomados */
  function previewSlots(ranges, minutes, step, gap) {
    const out = [];
    for (const [o, c] of ranges) {
      const O = toMin(o); const C = toMin(c);
      for (let t = O; t + minutes <= C; t += step || minutes + gap) out.push(hhmm(t));
    }
    return out;
  }
  const STATUS = {
    nuevo: ['Para confirmar', 'is-new'], confirmado: ['Confirmado', 'is-ok'], cancelado: ['Cancelado', 'is-off'], no_vino: ['No vino', 'is-miss'],
  };

  const dUTC = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const addDays = (day, n) => new Date(dUTC(day).getTime() + n * 86400e3).toISOString().slice(0, 10);
  const dayParts = (day) => { const t = dUTC(day); return { wd: WD[t.getUTCDay()], wdl: WD_LONG[t.getUTCDay()], d: t.getUTCDate(), m: MON[t.getUTCMonth()] }; };
  const longDay = (day) => { const p = dayParts(day); return `${p.wdl} ${p.d} de ${p.m}`; };
  const dur = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);
  const money = (n) => (n > 0 ? `$ ${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}` : '');
  const badge = (s) => `<span class="tn-status ${(STATUS[s] || [])[1] || ''}">${esc((STATUS[s] || [s])[0])}</span>`;
  const todayAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

  /* ================= CLIENTE: pedir turno en la ficha ================= */
  function bookingBox(p) {
    return `<section class="ficha-block tn-book" id="turnos" aria-labelledby="tn-book-title">
      <div class="tn-book-head">
        <h2 id="tn-book-title">Pedí tu turno</h2>
        <p class="soft-text">Elegí, tocá y listo. Sin crear cuenta.</p>
      </div>
      <div class="tn-steps" id="tn-steps"></div>
    </section>`;
  }

  function initBooking(root, p) {
    const box = $('#tn-steps', root);
    if (!box) return;
    const st = { service: p.services.length === 1 ? p.services[0].id : '', days: null, day: '', time: '', loading: false, done: null };
    const svc = () => p.services.find((s) => s.id === st.service);

    async function loadDays() {
      st.days = null; st.day = ''; st.time = ''; render();
      try {
        const d = await api(`/api/places/${encodeURIComponent(p.slug)}/turnos?service=${encodeURIComponent(st.service)}`);
        st.days = d.days;
        const first = d.days.find((x) => x.slots.length);
        st.day = first ? first.day : '';
      } catch (err) { st.days = []; toast(err.message, 'err'); }
      render();
    }

    function render() {
      if (st.done) { box.innerHTML = doneHtml(st.done); return; }
      const s = svc();
      const day = st.days && st.days.find((x) => x.day === st.day);
      const any = st.days && st.days.some((x) => x.slots.length);
      box.innerHTML = `
        <div class="tn-step${s ? ' is-done' : ''}">
          <h3><span class="tn-num">1</span> ¿Qué turno querés?</h3>
          <div class="tn-services" role="radiogroup" aria-label="Servicio">
            ${p.services.map((x) => `<button type="button" class="tn-svc${x.id === st.service ? ' is-on' : ''}" role="radio" aria-checked="${x.id === st.service}" data-tn-svc="${esc(x.id)}">
              <strong>${esc(x.name)}</strong><span>${dur(x.minutes)}${x.price ? ` · ${money(x.price)}` : ''}</span></button>`).join('')}
          </div>
        </div>
        ${s ? `<div class="tn-step${st.day ? ' is-done' : ''}">
          <h3><span class="tn-num">2</span> Elegí el día</h3>
          ${!st.days ? '<div class="skeleton" style="height:74px"></div>'
            : !any ? `<p class="tn-empty">No quedan turnos libres en los próximos días. Escribiles por WhatsApp y te dicen cuándo hay lugar.</p>`
              : `<div class="tn-days" role="radiogroup" aria-label="Día">${st.days.map((x) => { const dp = dayParts(x.day); const off = !x.slots.length; return `<button type="button" class="tn-day${x.day === st.day ? ' is-on' : ''}" role="radio" aria-checked="${x.day === st.day}" data-tn-day="${esc(x.day)}"${off ? ' disabled aria-disabled="true"' : ''} aria-label="${esc(longDay(x.day))}${off ? ': sin turnos' : ''}">
                <span class="tn-day-wd">${x.day === todayAR() ? 'Hoy' : dp.wd}</span><strong>${dp.d}</strong><span class="tn-day-m">${off ? '—' : dp.m}</span></button>`; }).join('')}</div>`}
        </div>` : ''}
        ${day ? `<div class="tn-step${st.time ? ' is-done' : ''}">
          <h3><span class="tn-num">3</span> Elegí la hora <small>${esc(longDay(day.day))} · dura ${dur(s.minutes)}</small></h3>
          <div class="tn-times" role="radiogroup" aria-label="Hora">${day.slots.map((t) => `<button type="button" class="tn-time${t === st.time ? ' is-on' : ''}" role="radio" aria-checked="${t === st.time}" data-tn-time="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        </div>` : ''}
        ${st.time ? `<form class="tn-step tn-form" id="tn-form" novalidate>
          <h3><span class="tn-num">4</span> Tus datos</h3>
          <div id="tn-alert" hidden></div>
          <div class="tn-fields">
            <div class="field"><label for="tn-name">Nombre</label><input class="input" id="tn-name" autocomplete="name" maxlength="60" placeholder="Ej.: Sofía Gómez" required><span class="error-text" data-error="name" hidden></span></div>
            <div class="field"><label for="tn-phone">Celular</label><input class="input" id="tn-phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="2622 555123" required><span class="error-text" data-error="phone" hidden></span></div>
            <div class="field tn-note"><label for="tn-note">Algo que quieras aclarar <span class="hint">(opcional)</span></label><input class="input" id="tn-note" maxlength="200" placeholder="Ej.: es para mi hijo"></div>
            <input class="tn-hp" type="text" name="website" id="tn-website" tabindex="-1" autocomplete="off" aria-hidden="true">
          </div>
          <p class="tn-privacy">${W.icon('lock', 14)} Tu celular lo ve sólo ${esc(p.name)}, para confirmarte el turno.</p>
          <button class="btn btn-lime btn-lg tn-submit" type="submit">${W.icon('check', 18)} Pedir turno · ${esc(dayParts(st.day).wd)} ${dayParts(st.day).d}, de ${esc(st.time)} a ${hhmm(toMin(st.time) + s.minutes)}</button>
        </form>` : ''}`;
      const name = $('#tn-name', box);
      if (name && st.focusForm) { st.focusForm = false; name.focus({ preventScroll: true }); $('#tn-form', box).scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    }

    function doneHtml(r) {
      const b = r.booking;
      return `<div class="tn-done" role="status">
        <div class="tn-done-icon">${W.icon('check', 30)}</div>
        <h3>¡Listo, ${esc(b.name.split(' ')[0])}! Tu turno quedó pedido</h3>
        <p class="tn-done-when"><strong>${esc(b.serviceName)}</strong><br>${esc(longDay(b.day))} a las ${esc(b.time)}</p>
        <p class="soft-text">${esc(p.name)} ya recibió el aviso y te va a confirmar el turno. Mientras tanto, el horario queda reservado para vos.</p>
        <div class="tn-done-actions">
          <a class="btn btn-outline" href="${esc(r.calendar.google)}" target="_blank" rel="noopener">${W.icon('clock', 16)} Agregar a Google Calendar</a>
          <a class="btn btn-outline" href="/api/turnos/${esc(r.token)}/ics" download="turno-workuco.ics">${W.icon('file', 16)} Agregar al calendario del celu</a>
        </div>
        <div class="tn-done-link">
          <span>Guardá este link para ver o cancelar tu turno:</span>
          <div class="tn-copy"><input class="input" readonly value="${esc(r.url)}" aria-label="Link de tu turno"><button class="btn btn-ghost btn-sm" type="button" data-tn-copy="${esc(r.url)}">${W.icon('copy', 15)} Copiar</button></div>
          <a class="link-inline" href="${esc(r.url)}">Ver mi turno</a>
        </div>
      </div>`;
    }

    box.addEventListener('click', async (e) => {
      const sv = e.target.closest('[data-tn-svc]');
      if (sv) { st.service = sv.dataset.tnSvc; loadDays(); return; }
      const dy = e.target.closest('[data-tn-day]');
      if (dy && !dy.disabled) { st.day = dy.dataset.tnDay; st.time = ''; render(); return; }
      const tm = e.target.closest('[data-tn-time]');
      if (tm) { st.time = tm.dataset.tnTime; st.focusForm = true; render(); return; }
      const cp = e.target.closest('[data-tn-copy]');
      if (cp) { try { await navigator.clipboard.writeText(cp.dataset.tnCopy); toast('Link copiado', 'ok'); } catch (_) { toast('No se pudo copiar', 'err'); } }
    });
    box.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const btn = $('[type=submit]', form);
      W.hideAlert($('#tn-alert', form));
      W.setFieldErrors(form, null);
      btn.disabled = true;
      try {
        const r = await api(`/api/places/${encodeURIComponent(p.slug)}/turnos`, { method: 'POST', body: {
          service: st.service, day: st.day, time: st.time, name: $('#tn-name', form).value, phone: $('#tn-phone', form).value,
          note: $('#tn-note', form).value, website: $('#tn-website', form).value,
        } });
        st.done = r;
        try { const k = 'wk-turnos'; const l = JSON.parse(localStorage.getItem(k) || '[]'); l.unshift({ url: r.url, place: p.name, day: r.booking.day, time: r.booking.time }); localStorage.setItem(k, JSON.stringify(l.slice(0, 10))); } catch (_) {}
        render();
        box.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch (err) {
        if (err.data && (err.data.code === 'taken' || err.data.code === 'outside')) {
          toast(err.message, 'err');
          const keep = st.day;
          await loadDays();
          if (st.days && st.days.some((x) => x.day === keep && x.slots.length)) { st.day = keep; render(); }
          return;
        }
        W.showAlert($('#tn-alert', form), err.message, 'error');
        W.setFieldErrors(form, err.fields);
        btn.disabled = false;
      }
    });
    if (st.service) loadDays(); else render();
  }

  /* ================= CLIENTE: /turno/:código ================= */
  async function initTurno() {
    const root = $('#turno-page');
    const token = location.pathname.split('/').pop();
    let d;
    try { d = await api(`/api/turnos/${encodeURIComponent(token)}`); } catch (err) {
      root.innerHTML = `<div class="empty"><h3>No encontramos ese turno</h3><p>${esc(err.message)}</p><a class="btn btn-primary" href="/guia">Ir a la guía</a></div>`;
      return;
    }
    let armed = false;
    const render = () => {
      const b = d.booking; const p = d.place;
      const txt = { nuevo: 'Pedido: el lugar te lo va a confirmar.', confirmado: '¡Confirmado! Te esperan.', cancelado: 'Este turno está cancelado.', no_vino: 'Este turno figura como "no vino".' }[b.status];
      root.innerHTML = `<article class="card tn-ticket">
        <p class="tn-ticket-kicker">Tu turno en</p>
        <h1>${esc(p.name)}</h1>
        ${badge(b.status)}
        <div class="tn-ticket-when"><span class="tn-ticket-day">${esc(longDay(b.day))}</span><strong>${esc(b.time)}</strong><span>${esc(b.serviceName)} · ${dur(b.minutes)}${b.price ? ` · ${money(b.price)}` : ''}</span></div>
        <p class="soft-text">${esc(txt || '')}</p>
        ${p.address ? `<p class="tn-ticket-addr">${W.icon('pin', 16)} ${esc(p.address)}${p.localities[0] ? `, ${esc(p.localities[0])}` : ''}${p.mapsUrl ? ` · <a class="link-inline" href="${esc(p.mapsUrl)}" target="_blank" rel="noopener">Cómo llegar</a>` : ''}</p>` : ''}
        <div class="tn-ticket-actions">
          ${['nuevo', 'confirmado'].includes(b.status) ? `<a class="btn btn-outline" href="${esc(d.calendar.google)}" target="_blank" rel="noopener">${W.icon('clock', 16)} Google Calendar</a>
          <a class="btn btn-outline" href="/api/turnos/${esc(token)}/ics" download="turno-workuco.ics">${W.icon('file', 16)} Calendario del celu</a>` : ''}
          ${p.waUrl ? `<a class="btn btn-wa" href="${esc(p.waUrl)}" target="_blank" rel="noopener">${W.icon('whatsapp', 16)} Escribirles</a>` : ''}
          <a class="btn btn-ghost" href="/guia/${esc(p.slug)}">Ver la ficha</a>
        </div>
        ${d.canCancel ? `<div class="tn-ticket-cancel"><button class="btn ${armed ? 'btn-danger' : 'btn-ghost btn-danger-text'}" type="button" data-tn-cancel>${armed ? '¿Seguro? Tocá de nuevo para cancelar' : 'No puedo ir: cancelar el turno'}</button></div>` : ''}
      </article>`;
    };
    root.addEventListener('click', async (e) => {
      if (!e.target.closest('[data-tn-cancel]')) return;
      if (!armed) { armed = true; render(); return; }
      try {
        await api(`/api/turnos/${encodeURIComponent(token)}/cancel`, { method: 'POST', body: {} });
        d.booking.status = 'cancelado'; d.canCancel = false; toast('Turno cancelado. Ya le avisamos al lugar.', 'ok');
      } catch (err) { toast(err.message, 'err'); }
      armed = false; render();
    });
    render();
  }

  /* ================= NEGOCIO: agenda + configuración ================= */
  async function manager(outer, place, { onBack } = {}) {
    /* todo vive en un contenedor propio: al volver a "Tus fichas" se descarta con sus eventos */
    outer.innerHTML = '';
    const root = document.createElement('div');
    outer.appendChild(root);
    const st = { tab: 'agenda', view: 'day', today: todayAR(), from: '', day: '', data: null, open: '', form: '' };
    st.from = st.today; st.day = st.today;

    async function load() {
      try { st.data = await api(`/api/my/places/${encodeURIComponent(place.id)}/turnos?from=${st.from}&days=7`); } catch (err) { toast(err.message, 'err'); return; }
      st.today = st.data.today;
      if (!st.data.settings.enabled && !st.data.bookings.length && st.tab === 'agenda' && !st.visited) st.tab = 'config';
      st.visited = true;
      render();
    }

    function head() {
      const d = st.data;
      return `<div class="tn-mgr-head">
        <button class="btn btn-ghost btn-sm" type="button" data-tn-back>${W.icon('left', 16)} Tus fichas</button>
        <div class="tn-mgr-title"><h2>Turnos · ${esc(place.name)}</h2>
          <p class="soft-text">${d.active ? '<span class="tn-dot is-on"></span> Recibiendo turnos online' : d.status !== 'approved' ? '<span class="tn-dot"></span> Se activan cuando la ficha esté publicada' : '<span class="tn-dot"></span> Turnos online apagados'}</p></div>
        <div class="tn-tabs" role="tablist">
          <button type="button" role="tab" class="tn-tab${st.tab === 'agenda' ? ' is-on' : ''}" aria-selected="${st.tab === 'agenda'}" data-tn-tab="agenda">${W.icon('clock', 16)} Agenda${d.pending ? ` <span class="tn-count">${d.pending}</span>` : ''}</button>
          <button type="button" role="tab" class="tn-tab${st.tab === 'config' ? ' is-on' : ''}" aria-selected="${st.tab === 'config'}" data-tn-tab="config">${W.icon('settings', 16)} Configurar</button>
        </div>
      </div>`;
    }

    function render() {
      root.innerHTML = `<div class="tn-mgr">${head()}<div class="tn-mgr-body">${st.tab === 'agenda' ? agendaHtml() : configHtml()}</div></div>`;
      if (st.tab === 'config') wireConfig();
    }

    /* ---------- agenda ---------- */
    const dayHours = (day) => {
      const s = st.data.settings;
      const k = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'][dUTC(day).getUTCDay()];
      if ((s.closed || []).includes(day)) return 'Día cerrado';
      const r = (s.week && s.week[k]) || [];
      return r.length ? `Atendés ${r.map(([a, b]) => `${a} a ${b}`).join(' y ')}` : 'No atendés este día';
    };
    function itemHtml(b) {
      const open = st.open === b.id;
      const active = ['nuevo', 'confirmado'].includes(b.status);
      const wa = b.wa || {};
      return `<li class="tn-item is-${esc(b.status)}${open ? ' is-open' : ''}">
        <div class="tn-item-time"><strong>${esc(b.time)}</strong><span>${esc(b.end)}</span></div>
        <div class="tn-item-main">
          <div class="tn-item-top"><strong class="tn-item-name">${esc(b.name)}</strong>${badge(b.status)}</div>
          <p class="tn-item-svc">${esc(b.serviceName)} · ${dur(b.minutes)}${b.price ? ` · ${money(b.price)}` : ''}${b.source === 'manual' ? ' · <span class="hint">cargado a mano</span>' : ''}</p>
          ${b.phone ? `<p class="tn-item-phone">${W.icon('phone', 14)} <a href="tel:+54${esc(b.phone)}">${esc(b.phone.replace(/^(\d{4})(\d+)/, '$1 $2'))}</a></p>` : ''}
          ${b.note ? `<p class="tn-item-note">“${esc(b.note)}”</p>` : ''}
          <div class="tn-item-actions">
            ${b.status === 'nuevo' ? (wa.confirm
              ? `<a class="btn btn-wa btn-sm" href="${esc(wa.confirm)}" target="_blank" rel="noopener" data-tn-set="confirmado" data-id="${esc(b.id)}">${W.icon('check', 15)} Confirmar y avisarle</a>
                 <button class="btn btn-outline btn-sm" type="button" data-tn-set="confirmado" data-id="${esc(b.id)}">Sólo confirmar</button>`
              : `<button class="btn btn-primary btn-sm" type="button" data-tn-set="confirmado" data-id="${esc(b.id)}">${W.icon('check', 15)} Confirmar</button>`) : ''}
            ${b.status === 'confirmado' && wa.remind ? `<a class="btn btn-wa btn-sm" href="${esc(wa.remind)}" target="_blank" rel="noopener">${W.icon('whatsapp', 15)} Recordatorio</a>` : ''}
            ${active ? `<button class="btn btn-ghost btn-sm" type="button" data-tn-more="${esc(b.id)}" aria-expanded="${open}">${open ? 'Menos' : 'Más opciones'}</button>` : ''}
            ${!active ? `<button class="btn btn-ghost btn-sm" type="button" data-tn-set="confirmado" data-id="${esc(b.id)}">Volver a activar</button>` : ''}
            ${b.status === 'cancelado' && wa.cancel ? `<a class="btn btn-ghost btn-sm" href="${esc(wa.cancel)}" target="_blank" rel="noopener">${W.icon('whatsapp', 15)} Avisarle que se canceló</a>` : ''}
          </div>
          ${open && active ? `<div class="tn-more">
            ${wa.chat ? `<a class="btn btn-ghost btn-sm" href="${esc(wa.chat)}" target="_blank" rel="noopener">${W.icon('whatsapp', 15)} Escribirle</a>` : ''}
            <button class="btn btn-ghost btn-sm" type="button" data-tn-move="${esc(b.id)}">${W.icon('clock', 15)} Cambiar día u hora</button>
            <button class="btn btn-ghost btn-sm" type="button" data-tn-set="no_vino" data-id="${esc(b.id)}">${W.icon('x', 15)} No vino</button>
            <button class="btn btn-ghost btn-sm btn-danger-text" type="button" data-tn-cancel-b="${esc(b.id)}">${st.armed === b.id ? '¿Seguro? Tocá de nuevo' : 'Cancelar turno'}</button>
          </div>` : ''}
          ${st.form === `move:${b.id}` ? `<form class="tn-inline" data-tn-move-form="${esc(b.id)}">
            <label>Día<input class="input" type="date" name="day" value="${esc(b.day)}" min="${esc(st.today)}" required></label>
            <label>Hora<input class="input" type="time" name="time" value="${esc(b.time)}" step="300" required></label>
            <button class="btn btn-primary btn-sm" type="submit">Guardar</button>
            <button class="btn btn-ghost btn-sm" type="button" data-tn-form-close>Cerrar</button>
          </form>` : ''}
          ${st.movedWa && st.movedWa.id === b.id ? `<a class="btn btn-wa btn-sm tn-moved" href="${esc(st.movedWa.url)}" target="_blank" rel="noopener">${W.icon('whatsapp', 15)} Avisarle el cambio por WhatsApp</a>` : ''}
        </div>
      </li>`;
    }
    function addFormHtml() {
      const s = st.data.settings;
      return `<form class="card tn-add" id="tn-add" novalidate>
        <h3>Cargar un turno <span class="hint">(te lo pidieron por teléfono o en persona)</span></h3>
        <div id="tn-add-alert" hidden></div>
        <div class="tn-add-grid">
          <label class="field">Servicio<select class="input" name="service">${(s.services || []).map((x) => `<option value="${esc(x.id)}">${esc(x.name)} (${dur(x.minutes)})</option>`).join('')}<option value="">Otro…</option></select></label>
          <label class="field tn-other" hidden>Duración<select class="input" name="minutes">${DUR.map((m) => `<option value="${m}"${m === 30 ? ' selected' : ''}>${dur(m)}</option>`).join('')}</select></label>
          <label class="field">Día<input class="input" type="date" name="day" value="${esc(st.day)}" min="${esc(st.today)}" required></label>
          <label class="field">Hora<input class="input" type="time" name="time" step="300" required></label>
          <label class="field">Nombre<input class="input" name="name" maxlength="60" required placeholder="Ej.: Juan Pérez"><span class="error-text" data-error="name" hidden></span></label>
          <label class="field"><span>Celular <span class="hint">(opcional)</span></span><input class="input" name="phone" type="tel" inputmode="tel" placeholder="2622 555123"><span class="error-text" data-error="phone" hidden></span></label>
        </div>
        <div class="tn-add-actions"><button class="btn btn-primary" type="submit">${W.icon('plus', 16)} Guardar turno</button><button class="btn btn-ghost" type="button" data-tn-form-close>Cancelar</button></div>
      </form>`;
    }
    function agendaHtml() {
      const d = st.data;
      const days = Array.from({ length: 7 }, (_, i) => addDays(st.from, i));
      const byDay = {};
      for (const b of d.bookings) (byDay[b.day] = byDay[b.day] || []).push(b);
      const count = (day) => (byDay[day] || []).filter((b) => ['nuevo', 'confirmado'].includes(b.status)).length;
      const link = `${location.origin}/guia/${place.slug}#turnos`;
      const shareText = `Ahora podés pedir turno online en ${place.name}: ${link}`;
      const list = st.view === 'day'
        ? `<div class="tn-dayhead"><h3>${esc(longDay(st.day))}${st.day === st.today ? ' <span class="hint">· hoy</span>' : ''}</h3><p class="soft-text">${esc(dayHours(st.day))}</p></div>
           ${(byDay[st.day] || []).length ? `<ul class="tn-list">${byDay[st.day].map(itemHtml).join('')}</ul>` : '<p class="tn-empty">No hay turnos este día.</p>'}`
        : days.map((day) => `<div class="tn-weekday"><button type="button" class="tn-weekday-h" data-tn-goday="${day}"><strong>${esc(longDay(day))}</strong><span>${count(day) ? `${count(day)} turno${count(day) > 1 ? 's' : ''}` : 'Libre'}</span></button>
            ${(byDay[day] || []).length ? `<ul class="tn-list is-compact">${byDay[day].map(itemHtml).join('')}</ul>` : ''}</div>`).join('');
      return `
        ${d.active ? `<div class="tn-sharebar"><span>${W.icon('share', 16)} Tu link para pedir turno</span><code>${esc(link.replace(/^https?:\/\//, ''))}</code>
          <button class="btn btn-ghost btn-sm" type="button" data-tn-copy="${esc(link)}">${W.icon('copy', 15)} Copiar</button>
          <a class="btn btn-wa btn-sm" href="https://wa.me/?text=${encodeURIComponent(shareText)}" target="_blank" rel="noopener">${W.icon('whatsapp', 15)} Compartir</a></div>`
          : `<div class="tn-callout">${W.icon('bell', 18)}<p>${d.status !== 'approved' ? 'Podés dejar todo configurado: los turnos online se activan solos cuando la ficha esté publicada.' : 'Los turnos online están apagados. Igual podés usar la agenda para anotar los turnos que te piden por teléfono.'} <button class="link-inline" type="button" data-tn-tab="config">Configurar turnos</button></p></div>`}
        <div class="tn-toolbar">
          <div class="tn-weeknav">
            <button class="btn btn-ghost btn-sm btn-icon" type="button" data-tn-week="-7" aria-label="Semana anterior">${W.icon('left', 16)}</button>
            <button class="btn btn-ghost btn-sm" type="button" data-tn-week="0">Hoy</button>
            <button class="btn btn-ghost btn-sm btn-icon" type="button" data-tn-week="7" aria-label="Semana siguiente">${W.icon('right', 16)}</button>
          </div>
          <div class="tn-viewsw" role="group" aria-label="Vista"><button type="button" class="${st.view === 'day' ? 'is-on' : ''}" data-tn-view="day" aria-pressed="${st.view === 'day'}">Día</button><button type="button" class="${st.view === 'week' ? 'is-on' : ''}" data-tn-view="week" aria-pressed="${st.view === 'week'}">Semana</button></div>
          <button class="btn btn-primary btn-sm" type="button" data-tn-add>${W.icon('plus', 15)} Cargar turno</button>
        </div>
        <div class="tn-strip" role="tablist" aria-label="Días">${days.map((day) => { const p = dayParts(day); const n = count(day); return `<button type="button" role="tab" class="tn-sday${day === st.day && st.view === 'day' ? ' is-on' : ''}${day === st.today ? ' is-today' : ''}" aria-selected="${day === st.day}" data-tn-goday="${day}">
          <span>${day === st.today ? 'Hoy' : p.wd}</span><strong>${p.d}</strong><em>${n ? n : ''}</em></button>`; }).join('')}</div>
        ${st.form === 'add' ? addFormHtml() : ''}
        <div class="tn-agenda">${list}</div>`;
    }

    /* ---------- configuración ---------- */
    let svcSeq = 0;
    const svcRow = (x = {}) => {
      const m = x.minutes || 30;
      const other = !QUICK.includes(m);
      const uid = `svc${++svcSeq}`;
      return `<div class="tn-svc-row" data-svc-row>
        <div class="tn-svc-top">
          <input class="input tn-svc-name" data-k="name" maxlength="60" value="${esc(x.name || '')}" placeholder="Ej.: Corte de pelo" aria-label="Nombre del servicio">
          <button class="btn btn-ghost btn-sm btn-icon" type="button" data-tn-svc-del aria-label="Quitar servicio">${W.icon('trash', 16)}</button>
        </div>
        <div class="tn-dur" role="radiogroup" aria-label="Cuánto dura">
          <span class="tn-dur-label">Dura</span>
          ${QUICK.map((q) => `<button type="button" class="tn-dur-chip${!other && q === m ? ' is-on' : ''}" role="radio" aria-checked="${!other && q === m}" data-dur="${q}">${dur(q)}</button>`).join('')}
          <button type="button" class="tn-dur-chip tn-dur-otra${other ? ' is-on' : ''}" role="radio" aria-checked="${other}" data-dur="otra">Otra</button>
          <label class="tn-dur-custom"${other ? '' : ' hidden'} for="${uid}"><input class="input" id="${uid}" type="number" inputmode="numeric" min="5" max="600" step="5" data-k="custom" value="${other ? m : ''}" aria-label="Duración en minutos"><span>min</span></label>
        </div>
        <input type="hidden" data-k="minutes" value="${m}">
        <span class="tn-price"><span>$</span><input class="input" data-k="price" inputmode="numeric" value="${x.price ? esc(String(x.price)) : ''}" placeholder="Precio (opcional)" aria-label="Precio (opcional)"></span>
        <input type="hidden" data-k="id" value="${esc(x.id || '')}">
      </div>`;
    };
    /* configuraciones viejas sin `step` usaban una grilla de 30 */
    const stepOf = (s) => (s.step === undefined || s.step === null ? 30 : Number(s.step) || 0);
    function configHtml() {
      const s = st.data.settings;
      const dayRow = ([k, label]) => {
        const r = (s.week && s.week[k]) || [];
        const on = r.length > 0;
        const v = (i, j) => esc((r[i] && r[i][j]) || '');
        return `<div class="tn-wday${on ? ' is-on' : ''}" data-wday="${k}">
          <label class="tn-switch"><input type="checkbox" data-w-on${on ? ' checked' : ''}><span class="tn-switch-ui" aria-hidden="true"></span><span class="tn-wday-name">${label}</span></label>
          <div class="tn-wday-ranges">
            <span class="tn-range"><input class="input" type="time" data-w="0a" value="${v(0, 0) || '09:00'}" aria-label="${label}: desde"><span>a</span><input class="input" type="time" data-w="0b" value="${v(0, 1) || '13:00'}" aria-label="${label}: hasta"></span>
            <span class="tn-range tn-range-2${r[1] ? '' : ' is-empty'}"><span class="tn-break">y de</span><input class="input" type="time" data-w="1a" value="${v(1, 0)}" aria-label="${label}: vuelve después del descanso"><span>a</span><input class="input" type="time" data-w="1b" value="${v(1, 1)}" aria-label="${label}: hasta (tarde)"></span>
            <span class="tn-closed-txt">Cerrado</span>
          </div>
        </div>`;
      };
      const sel = (name, opts, val) => `<select class="input" name="${name}">${opts.map(([v, l]) => `<option value="${v}"${Number(v) === Number(val) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
      return `<form class="tn-config" id="tn-config" novalidate>
        <div id="tn-cfg-alert" hidden></div>
        <label class="tn-enable card">
          <span class="tn-switch"><input type="checkbox" name="enabled"${s.enabled ? ' checked' : ''}><span class="tn-switch-ui" aria-hidden="true"></span></span>
          <span><strong>Recibir turnos online</strong><small>Aparece el botón "Pedir turno" en tu ficha. Te avisamos de cada turno nuevo.</small></span>
        </label>

        <section class="card tn-cfg-block">
          <h3><span class="tn-num">1</span> ¿Qué turnos das?</h3>
          <p class="soft-text">Cada servicio con cuánto tarda. El precio es opcional.</p>
          <div class="tn-svc-list" id="tn-svc-list">${(s.services.length ? s.services : [{}]).map(svcRow).join('')}</div>
          <button class="btn btn-ghost btn-sm" type="button" data-tn-svc-add>${W.icon('plus', 15)} Sumar otro servicio</button>
        </section>

        <section class="card tn-cfg-block">
          <h3><span class="tn-num">2</span> ¿Qué días y en qué horario?</h3>
          <p class="soft-text">Si cortás al mediodía, completá el segundo horario (ej.: 9 a 13 y de 16 a 20).</p>
          <div class="tn-week">${WEEK.map(dayRow).join('')}</div>
          <button class="btn btn-ghost btn-sm" type="button" data-tn-copy-mon>${W.icon('copy', 15)} Usar el horario del lunes de martes a viernes</button>
        </section>

        <section class="card tn-cfg-block">
          <h3><span class="tn-num">3</span> ¿Cómo se ordenan los turnos?</h3>
          <div class="tn-mode" role="radiogroup" aria-label="Cómo se ordenan los turnos">
            <label class="tn-mode-opt"><input type="radio" name="mode" value="seguido"${stepOf(s) ? '' : ' checked'}>
              <span><strong>Uno detrás de otro</strong><small>Cada turno empieza cuando termina el anterior. Sirve para cualquier duración, como 40 minutos.</small></span></label>
            <label class="tn-mode-opt"><input type="radio" name="mode" value="fijo"${stepOf(s) ? ' checked' : ''}>
              <span><strong>En horarios fijos</strong><small>Siempre a la misma hora, por ejemplo 9:00, 9:30 y 10:00.</small>
              <span class="tn-mode-step">Cada ${sel('step', STEP_OPTS.map((v) => [v, `${v} minutos`]), stepOf(s) || 30)}</span></span></label>
          </div>
          <div class="tn-buffer">
            <span class="tn-buffer-label">Margen entre turnos <span class="hint">(para limpiar, preparar o descansar)</span></span>
            <div class="tn-buffer-chips" role="radiogroup" aria-label="Margen entre turnos">${BUFFER_OPTS.map((b) => `<label class="tn-dur-chip${b === (s.buffer || 0) ? ' is-on' : ''}"><input type="radio" name="buffer" value="${b}"${b === (s.buffer || 0) ? ' checked' : ''}>${b ? `${b} min` : 'Sin margen'}</label>`).join('')}</div>
          </div>
          <div class="tn-preview" id="tn-preview" aria-live="polite"></div>
        </section>

        <section class="card tn-cfg-block">
          <h3><span class="tn-num">4</span> ¿Cuándo te pueden pedir?</h3>
          <div class="tn-rules">
            <label class="field">Pedir con al menos${sel('minNotice', [[0, 'Sin mínimo'], [30, '30 minutos'], [60, '1 hora'], [120, '2 horas'], [240, '4 horas'], [720, '12 horas'], [1440, '1 día']], s.minNotice)}</label>
            <label class="field">Se puede pedir hasta${sel('daysAhead', [[7, '1 semana antes'], [14, '2 semanas antes'], [21, '3 semanas antes'], [30, '1 mes antes'], [60, '2 meses antes']], s.daysAhead)}</label>
          </div>
        </section>

        <section class="card tn-cfg-block">
          <h3><span class="tn-num">5</span> Días que no atendés <span class="hint">(feriados, vacaciones)</span></h3>
          <div class="tn-closed-add"><input class="input" type="date" id="tn-closed-day" min="${esc(st.today)}" aria-label="Día cerrado"><button class="btn btn-ghost btn-sm" type="button" data-tn-closed-add>${W.icon('plus', 15)} Agregar</button></div>
          <div class="tn-closed-list" id="tn-closed-list">${(s.closed || []).map((d) => `<span class="tn-chip" data-closed="${esc(d)}">${esc(longDay(d))}<button type="button" data-tn-closed-del aria-label="Quitar ${esc(longDay(d))}">${W.icon('x', 13)}</button></span>`).join('') || '<span class="hint">Ninguno</span>'}</div>
        </section>

        <div class="tn-save"><button class="btn btn-primary btn-lg" type="submit">${W.icon('check', 18)} Guardar</button></div>
      </form>`;
    }
    function readRow(r) {
      return { id: $('[data-k=id]', r).value, name: $('[data-k=name]', r).value.trim(), minutes: Number($('[data-k=minutes]', r).value),
        price: Number(String($('[data-k=price]', r).value).replace(/\D/g, '')) || 0 };
    }
    function readWeek(form) {
      const week = {};
      for (const row of $$('.tn-wday', form)) {
        const g = (n) => $(`[data-w="${n}"]`, row).value;
        week[row.dataset.wday] = $('[data-w-on]', row).checked ? [[g('0a'), g('0b')], [g('1a'), g('1b')]].filter(([a, b]) => a && b && b > a) : [];
      }
      return week;
    }
    /* "Así lo ve tu cliente": los horarios del primer día abierto para el primer servicio */
    function renderPreview(form) {
      const box = $('#tn-preview', form);
      if (!box) return;
      form.classList.toggle('is-fijo', form.mode.value === 'fijo');
      const svc = $$('[data-svc-row]', form).map(readRow).find((x) => x.minutes >= 5) || { name: 'tu servicio', minutes: 30 };
      const week = readWeek(form);
      const day = WEEK.find(([k]) => week[k].length);
      if (!day) { box.innerHTML = '<p class="tn-preview-empty">Marcá al menos un día de atención para ver tus horarios.</p>'; return; }
      const step = form.mode.value === 'fijo' ? Number(form.step.value) : 0;
      const gap = Number((form.querySelector('[name=buffer]:checked') || {}).value) || 0;
      const slots = previewSlots(week[day[0]], svc.minutes, step, gap);
      const shown = slots.slice(0, 11);
      box.innerHTML = `<p class="tn-preview-title">Así lo ve tu cliente un ${esc(day[1].toLowerCase())}, para <strong>${esc(svc.name || 'tu servicio')}</strong> (${dur(svc.minutes)}):</p>
        <div class="tn-preview-slots">${shown.map((t) => `<span>${t}</span>`).join('')}${slots.length > shown.length ? `<span class="is-more">+${slots.length - shown.length}</span>` : ''}${!slots.length ? '<span class="is-more">No entra ningún turno: revisá el horario o la duración</span>' : ''}</div>`;
    }
    function setDur(row, minutes) {
      $('[data-k=minutes]', row).value = minutes;
    }
    function wireConfig() {
      const form = $('#tn-config', root);
      if (!form) return;
      form.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-dur]');
        if (!chip) return;
        const row = chip.closest('[data-svc-row]');
        $$('[data-dur]', row).forEach((c) => { const on = c === chip; c.classList.toggle('is-on', on); c.setAttribute('aria-checked', on); });
        const custom = $('.tn-dur-custom', row);
        if (chip.dataset.dur === 'otra') {
          custom.hidden = false;
          const inp = $('input', custom);
          if (!inp.value) inp.value = $('[data-k=minutes]', row).value;
          inp.focus(); inp.select();
          setDur(row, Number(inp.value) || 30);
        } else {
          custom.hidden = true;
          setDur(row, Number(chip.dataset.dur));
        }
        renderPreview(form);
      });
      form.addEventListener('change', (e) => {
        const on = e.target.closest('[data-w-on]');
        if (on) on.closest('.tn-wday').classList.toggle('is-on', on.checked);
        if (e.target.name === 'buffer') $$('.tn-buffer-chips .tn-dur-chip', form).forEach((l) => l.classList.toggle('is-on', $('input', l).checked));
        renderPreview(form);
      });
      form.addEventListener('input', (e) => {
        const r2 = e.target.closest('.tn-range-2');
        if (r2) r2.classList.toggle('is-empty', !$$('input', r2).some((i) => i.value));
        const cu = e.target.closest('[data-k=custom]');
        if (cu) setDur(cu.closest('[data-svc-row]'), Math.round(Number(cu.value)) || 0);
        renderPreview(form);
      });
      renderPreview(form);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const week = readWeek(form);
        const services = $$('[data-svc-row]', form).map(readRow).filter((x) => x.name);
        const bad = services.find((x) => !(x.minutes >= 5 && x.minutes <= 600));
        if (bad) {
          W.showAlert($('#tn-cfg-alert', form), `Poné cuánto dura "${bad.name}" (entre 5 y 600 minutos).`, 'error');
          $('#tn-cfg-alert', form).scrollIntoView({ block: 'center', behavior: 'smooth' });
          return;
        }
        const closed = $$('[data-closed]', form).map((x) => x.dataset.closed);
        const body = {
          enabled: form.enabled.checked, services, week, closed,
          step: form.mode.value === 'fijo' ? Number(form.step.value) : 0,
          buffer: Number((form.querySelector('[name=buffer]:checked') || {}).value) || 0, minNotice: Number(form.minNotice.value), daysAhead: Number(form.daysAhead.value),
        };
        const btn = $('[type=submit]', form);
        btn.disabled = true;
        try {
          const r = await api(`/api/my/places/${encodeURIComponent(place.id)}/turnos`, { method: 'PUT', body });
          toast(r.message, 'ok');
          st.tab = body.enabled ? 'agenda' : 'config';
          await load();
        } catch (err) {
          W.showAlert($('#tn-cfg-alert', form), err.message, 'error');
          $('#tn-cfg-alert', form).scrollIntoView({ block: 'center', behavior: 'smooth' });
          btn.disabled = false;
        }
      });
    }

    async function setStatus(id, status, msg) {
      try {
        await api(`/api/my/places/${encodeURIComponent(place.id)}/turnos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
        if (msg) toast(msg, 'ok');
      } catch (err) { toast(err.message, 'err'); }
      st.open = ''; st.armed = '';
      await load();
    }

    root.addEventListener('click', async (e) => {
      const t = e.target;
      if (t.closest('[data-tn-back]')) { if (onBack) onBack(); return; }
      const tab = t.closest('[data-tn-tab]');
      if (tab) { st.tab = tab.dataset.tnTab; render(); return; }
      const cp = t.closest('[data-tn-copy]');
      if (cp) { try { await navigator.clipboard.writeText(cp.dataset.tnCopy); toast('Link copiado', 'ok'); } catch (_) { toast('No se pudo copiar', 'err'); } return; }
      /* agenda */
      const wk = t.closest('[data-tn-week]');
      if (wk) {
        const n = Number(wk.dataset.tnWeek);
        st.from = n ? addDays(st.from, n) : st.today;
        st.day = n ? st.from : st.today;
        st.form = ''; st.movedWa = null; await load(); return;
      }
      const vw = t.closest('[data-tn-view]');
      if (vw) { st.view = vw.dataset.tnView; render(); return; }
      const gd = t.closest('[data-tn-goday]');
      if (gd) { st.day = gd.dataset.tnGoday; st.view = 'day'; st.movedWa = null; render(); return; }
      if (t.closest('[data-tn-add]')) { st.form = st.form === 'add' ? '' : 'add'; render(); const f = $('#tn-add [name=time]', root); if (f) f.focus(); return; }
      if (t.closest('[data-tn-form-close]')) { st.form = ''; render(); return; }
      const more = t.closest('[data-tn-more]');
      if (more) { st.open = st.open === more.dataset.tnMore ? '' : more.dataset.tnMore; st.armed = ''; render(); return; }
      const set = t.closest('[data-tn-set]');
      if (set) {
        /* "Confirmar y avisarle" es un link a WhatsApp: se abre solo y acá sólo se guarda el estado */
        const msgs = { confirmado: 'Turno confirmado', no_vino: 'Anotado: no vino' };
        setStatus(set.dataset.id, set.dataset.tnSet, msgs[set.dataset.tnSet]);
        return;
      }
      const cb = t.closest('[data-tn-cancel-b]');
      if (cb) {
        if (st.armed !== cb.dataset.tnCancelB) { st.armed = cb.dataset.tnCancelB; render(); return; }
        const id = st.armed;
        await setStatus(id, 'cancelado', 'Turno cancelado');
        st.open = ''; render();
        return;
      }
      const mv = t.closest('[data-tn-move]');
      if (mv) { st.form = `move:${mv.dataset.tnMove}`; render(); return; }
      /* configuración */
      if (t.closest('[data-tn-svc-add]')) {
        const list = $('#tn-svc-list', root);
        list.insertAdjacentHTML('beforeend', svcRow());
        $('.tn-svc-row:last-child [data-k=name]', list).focus();
        renderPreview($('#tn-config', root));
        return;
      }
      const sd = t.closest('[data-tn-svc-del]');
      if (sd) {
        const rows = $$('.tn-svc-row', root);
        if (rows.length > 1) sd.closest('.tn-svc-row').remove();
        else $$('input:not([type=hidden])', rows[0]).forEach((i) => { i.value = ''; });
        renderPreview($('#tn-config', root));
        return;
      }
      if (t.closest('[data-tn-copy-mon]')) {
        const mon = $('.tn-wday[data-wday="lun"]', root);
        const on = $('[data-w-on]', mon).checked;
        for (const k of ['mar', 'mie', 'jue', 'vie']) {
          const row = $(`.tn-wday[data-wday="${k}"]`, root);
          $('[data-w-on]', row).checked = on;
          row.classList.toggle('is-on', on);
          for (const n of ['0a', '0b', '1a', '1b']) $(`[data-w="${n}"]`, row).value = $(`[data-w="${n}"]`, mon).value;
          $('.tn-range-2', row).classList.toggle('is-empty', !$('[data-w="1a"]', mon).value);
        }
        renderPreview($('#tn-config', root));
        toast('Listo: de martes a viernes igual que el lunes', 'ok');
        return;
      }
      if (t.closest('[data-tn-closed-add]')) {
        const inp = $('#tn-closed-day', root);
        const v = inp.value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { inp.focus(); return; }
        const list = $('#tn-closed-list', root);
        if (!$(`[data-closed="${v}"]`, list)) {
          if (!$('[data-closed]', list)) list.innerHTML = '';
          list.insertAdjacentHTML('beforeend', `<span class="tn-chip" data-closed="${esc(v)}">${esc(longDay(v))}<button type="button" data-tn-closed-del aria-label="Quitar">${W.icon('x', 13)}</button></span>`);
        }
        inp.value = '';
        return;
      }
      const cd = t.closest('[data-tn-closed-del]');
      if (cd) { cd.closest('[data-closed]').remove(); }
    });
    root.addEventListener('change', (e) => {
      const s = e.target.closest('#tn-add [name=service]');
      if (s) $('.tn-other', root).hidden = !!s.value;
    });
    root.addEventListener('submit', async (e) => {
      const add = e.target.closest('#tn-add');
      const move = e.target.closest('[data-tn-move-form]');
      if (!add && !move) return;
      e.preventDefault();
      const f = e.target;
      const btn = $('[type=submit]', f);
      btn.disabled = true;
      try {
        if (add) {
          const body = { service: f.service.value, minutes: Number(f.minutes.value), serviceName: f.service.value ? '' : 'Turno', day: f.day.value, time: f.time.value, name: f.name.value, phone: f.phone.value };
          await api(`/api/my/places/${encodeURIComponent(place.id)}/turnos`, { method: 'POST', body });
          toast('Turno cargado', 'ok');
          st.form = ''; st.day = body.day;
          if (body.day < st.from || body.day > addDays(st.from, 6)) st.from = body.day;
          st.view = 'day';
        } else {
          const id = move.dataset.tnMoveForm;
          const r = await api(`/api/my/places/${encodeURIComponent(place.id)}/turnos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { day: f.day.value, time: f.time.value } });
          toast('Turno cambiado', 'ok');
          st.form = ''; st.open = ''; st.day = r.booking.day;
          if (r.booking.day < st.from || r.booking.day > addDays(st.from, 6)) st.from = r.booking.day;
          st.movedWa = r.booking.wa && r.booking.wa.moved ? { id, url: r.booking.wa.moved } : null;
        }
        await load();
      } catch (err) {
        if (add) { W.showAlert($('#tn-add-alert', f), err.message, 'error'); W.setFieldErrors(f, err.fields); } else toast(err.message, 'err');
        btn.disabled = false;
      }
    });

    root.innerHTML = '<div class="skeleton" style="height:240px"></div>';
    await load();
  }

  window.WKTurnos = { bookingBox, initBooking, initTurno, manager };
}());
