/* WorkUco — CV Pro: CV con IA guiada.
   Empezar (PDF, fotos, perfil o desde cero) → análisis gratis → charla: la IA pregunta de a una cosa lo que falta →
   vista previa (parte tapada) → pago → CV completo: PDF, editar el texto, ajustes con IA y usarlo al postularse. */
(function () {
  'use strict';
  const W = window.WK;
  const { $, $$, api, esc, toast, icon } = W;

  /* sobrios: una columna, lo mejor para sistemas automáticos; con diseño: más lindos para imprimir o mandar por WhatsApp */
  const GROUPS = {
    sobrio: { label: 'Sobrio', sub: 'Lo mejor si lo mandás por mail o a empresas grandes: lo leen bien los sistemas automáticos.', designs: [['clasico', 'Clásico'], ['moderno', 'Moderno']] },
    diseno: { label: 'Con diseño', sub: 'Más lindo para imprimir, entregar en mano o mandar por WhatsApp.', designs: [['banda', 'Banda'], ['lateral', 'Columna de color'], ['elegante', 'Elegante'], ['creativo', 'Creativo'], ['suave', 'Suave']] },
  };
  const DESIGNS = [...GROUPS.sobrio.designs, ...GROUPS.diseno.designs];
  const ACCENTS = { verde: '#0a8263', malbec: '#7a1f4d', azul: '#1f4e79', terracota: '#b5521b', grafito: '#2d2d2d', uva: '#5b4fa3',
    petroleo: '#0e5e6f', rosa: '#b8336a', naranja: '#d9622b', dorado: '#9a7404' };
  const SIDE = ['habilidades', 'idiomas', 'cursos', 'disponibilidad', 'referencias'];
  const initials = (n) => String(n || '').replace(/\(.*?\)/g, '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
  /* CV de muestra para las miniaturas de la galería (no es de nadie) */
  const SAMPLE = { sections: ['resumen', 'experiencia', 'estudios', 'habilidades', 'idiomas'], name: 'Nombre Apellido', headline: 'Puesto que buscás',
    contact: { phone: '2622 000000', email: 'tu@mail.com', locality: 'Valle de Uco' }, summary: 'Dos o tres líneas con lo más fuerte de tu experiencia y lo que sabés hacer bien.',
    experience: [{ role: 'Puesto', company: 'Empresa', from: '2023', to: 'actual', bullets: ['Una tarea o un logro concreto', 'Otra tarea importante'] },
      { role: 'Otro puesto', company: 'Otra empresa', from: '2021', to: '2023', bullets: ['Lo que hacías ahí'] }],
    education: [{ title: 'Secundario completo', institution: 'Escuela', year: '2020' }], skills: ['Habilidad', 'Otra', 'Una más'], languages: [{ name: 'Español', level: 'nativo' }],
    courses: [], achievements: [], volunteering: [], availability: '', references: '' };
  const LOCK = '▇▇▇▇▇▇▇▇▇▇▇▇';
  const TITLES = { resumen: 'Perfil', experiencia: 'Experiencia', estudios: 'Estudios', habilidades: 'Habilidades', idiomas: 'Idiomas',
    cursos: 'Cursos y capacitaciones', logros: 'Logros', voluntariado: 'Voluntariado y actividades', disponibilidad: 'Disponibilidad', referencias: 'Referencias' };
  const money = (n) => `$ ${Number(n || 0).toLocaleString('es-AR')}`;
  const root = () => $('#cvp-root');
  let meta = null;

  /* ---------- el CV en pantalla: igual al PDF (una columna) ---------- */
  function sectionHtml(s, cv) {
    const h = `<h3 class="cvp-h">${TITLES[s]}</h3>`;
    const bullet = (b) => (b === LOCK ? '<li class="cvp-lock"><span></span></li>' : `<li>${esc(b)}</li>`);
    const lockLine = cv.locked ? '<p class="cvp-lock-line"></p>' : '';
    switch (s) {
      case 'resumen': return cv.summary ? `<section class="cvp-sec">${h}<p>${esc(cv.summary)}</p></section>` : '';
      case 'experiencia': return cv.experience.length ? `<section class="cvp-sec">${h}${cv.experience.map((e) => `<div class="cvp-item">
          <div class="cvp-item-top"><strong>${esc(e.role || e.company)}</strong>${e.from || e.to ? `<span class="cvp-date">${esc([e.from, e.to].filter(Boolean).join(' – '))}</span>` : ''}</div>
          ${e.role && e.company ? `<div class="cvp-org">${esc(e.company)}</div>` : ''}
          ${e.bullets.length ? `<ul>${e.bullets.map(bullet).join('')}</ul>` : ''}</div>`).join('')}</section>` : '';
      case 'estudios': return cv.education.length ? `<section class="cvp-sec">${h}${cv.education.map((e) => `<div class="cvp-item">
          <div class="cvp-item-top"><strong>${esc(e.title || e.institution)}</strong>${e.year ? `<span class="cvp-date">${esc(e.year)}</span>` : ''}</div>
          ${e.title ? `<div class="cvp-org">${esc(e.institution)}</div>` : ''}</div>`).join('')}${lockLine}</section>` : '';
      case 'habilidades': return cv.skills.length ? `<section class="cvp-sec">${h}<p class="cvp-inline cvp-skills">${cv.skills.map((x) => `<span>${esc(x)}</span>`).join('<i class="cvp-sep">  ·  </i>')}</p>${lockLine}</section>` : '';
      case 'idiomas': return cv.languages.length ? `<section class="cvp-sec">${h}<p class="cvp-inline">${cv.languages.map((l) => esc(l.level ? `${l.name}: ${l.level}` : l.name)).join('  ·  ')}</p></section>` : '';
      case 'cursos': return cv.courses.length ? `<section class="cvp-sec">${h.replace('Cursos y capacitaciones', s === 'cursos' && cv.design === 'lateral' ? 'Cursos' : 'Cursos y capacitaciones')}<ul>${cv.courses.map(bullet).join('')}</ul>${lockLine}</section>` : '';
      case 'logros': return cv.achievements.length ? `<section class="cvp-sec">${h}<ul>${cv.achievements.map(bullet).join('')}</ul>${lockLine}</section>` : '';
      case 'voluntariado': return cv.volunteering.length ? `<section class="cvp-sec">${h}<ul>${cv.volunteering.map(bullet).join('')}</ul></section>` : '';
      case 'disponibilidad': return cv.availability ? `<section class="cvp-sec">${h}<p>${esc(cv.availability)}</p></section>` : '';
      case 'referencias': return cv.references ? `<section class="cvp-sec">${h}<p>${esc(cv.references)}</p></section>` : '';
      default: return '';
    }
  }
  function cvHtml(cv) {
    const c = cv.contact || {};
    const contact = [c.phone, c.email, c.locality, c.extra].filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('');
    const design = DESIGNS.some(([d]) => d === cv.design) ? cv.design : 'clasico';
    const name = cv.name || 'Tu nombre';
    const water = cv.locked ? '<div class="cvp-water" aria-hidden="true"><span>Vista previa · WorkUco</span><span>Vista previa · WorkUco</span><span>Vista previa · WorkUco</span></div>' : '';
    const open = `<article class="cvp-sheet" data-design="${design}" style="--cvp-accent:${ACCENTS[cv.accent] || ACCENTS.verde}">${water}`;
    const nameHtml = design === 'creativo' ? `<span class="cvp-first">${esc(name.split(/\s+/)[0])}</span> ${esc(name.split(/\s+/).slice(1).join(' '))}` : esc(name);
    const title = cv.headline ? `<p class="cvp-title">${esc(cv.headline)}</p>` : '';
    /* con foto: va donde estaban las iniciales (columna de color, suave) o al costado del nombre; sin foto, como siempre */
    const pic = cv.photo ? `<img class="cvp-photo" src="${esc(cv.photo)}" alt="">` : '';
    const mono = pic ? pic.replace('cvp-photo', 'cvp-mono cvp-photo') : `<div class="cvp-mono">${esc(initials(name))}</div>`;
    const sidePic = pic && design !== 'suave';
    if (design === 'lateral') {
      return `${open}<div class="cvp-lat">
        <div class="cvp-main"><header class="cvp-head"><h2 class="cvp-name">${nameHtml}</h2>${title}</header>
          ${cv.sections.filter((s) => !SIDE.includes(s)).map((s) => sectionHtml(s, cv)).join('')}</div>
        <aside class="cvp-side">${mono}
          ${contact ? `<section class="cvp-sec"><h3 class="cvp-h">Contacto</h3><ul class="cvp-contact">${contact}</ul></section>` : ''}
          ${cv.sections.filter((s) => SIDE.includes(s)).map((s) => sectionHtml(s, cv)).join('')}</aside></div></article>`;
    }
    return `${open}
      <header class="cvp-head${sidePic ? ' has-photo' : ''}">
        ${design === 'suave' ? `${mono}` : ''}
        <div class="cvp-head-txt"><h2 class="cvp-name">${nameHtml}</h2>${title}
        ${contact ? `<ul class="cvp-contact">${contact}</ul>` : ''}</div>${sidePic ? pic : ''}
      </header>
      ${cv.sections.map((s) => sectionHtml(s, cv)).join('')}
    </article>`;
  }
  /* la hoja A4 se muestra a escala para que entre en el ancho disponible; si pasa de una hoja, se marca el corte */
  function fitSheet(sheet) {
    if (!sheet) return;
    sheet.style.zoom = '1';
    sheet.classList.toggle('is-two', sheet.scrollHeight > 297 * (96 / 25.4) + 2);
    scaleSheet(sheet);
  }
  function scaleSheet(sheet) {
    const stage = sheet && sheet.parentElement;
    if (!stage) return;
    const cs = getComputedStyle(stage);
    const room = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    sheet.style.zoom = String(Math.min(1, room / (210 * (96 / 25.4))));
  }
  window.addEventListener('resize', () => { const sh = document.querySelector('.cvp-stage .cvp-sheet'); if (sh) scaleSheet(sh); });

  /* ---------- la charla: preguntas de a una, con respuestas rápidas ---------- */
  function mountChat(el, { title, sub }) {
    el.innerHTML = `<div class="card cvp-chat">
      <div class="cvp-chat-head"><span class="cvp-bot">${icon('sparkles', 18)}</span><div><b>${esc(title)}</b><small>${esc(sub)}</small></div><span class="cvp-progress" data-prog></span></div>
      <div class="cvp-msgs" data-msgs aria-live="polite"></div>
      <div class="cvp-reply" data-reply hidden></div>
      <div class="cvp-ready" data-ready hidden></div>
    </div>`;
    const msgs = $('[data-msgs]', el); const reply = $('[data-reply]', el);
    const scroll = () => { msgs.scrollTop = msgs.scrollHeight; };
    function say(html, who = 'bot') {
      const d = document.createElement('div');
      d.className = `cvp-msg is-${who}`;
      d.innerHTML = html;
      msgs.appendChild(d); scroll();
      return d;
    }
    function ask(q) {
      say(`${esc(q.q)}${q.why ? `<small>${esc(q.why)}</small>` : ''}${q.example ? `<small>Ej.: ${esc(q.example)}</small>` : ''}`);
      reply.hidden = false;
      reply.innerHTML = `${(q.options || []).length || q.skip !== false ? `<div class="cvp-quick">${(q.options || []).map((o) => `<button type="button" data-opt="${esc(o)}">${esc(o)}</button>`).join('')}
          ${q.skip === false ? '' : `<button type="button" class="is-skip" data-opt="">${esc(q.skipLabel || 'No sé / saltear')}</button>`}</div>` : ''}
        ${q.noText ? '' : `<form class="cvp-say"><textarea class="input" rows="1" maxlength="${q.max || 500}" placeholder="${esc(q.placeholder || 'Escribí tu respuesta…')}" aria-label="Tu respuesta"></textarea>
        <button class="btn btn-primary" type="submit" aria-label="Enviar">${icon('send', 18)}</button></form>`}`;
      const ta = $('textarea', reply);
      if (ta && window.matchMedia('(min-width: 700px)').matches) ta.focus();
      /* en el celular, que la pregunta y las respuestas queden a la vista */
      else requestAnimationFrame(() => { const r = reply.getBoundingClientRect(); if (r.bottom > innerHeight || r.top < 0) reply.scrollIntoView({ behavior: 'smooth', block: 'end' }); });
      return new Promise((resolve) => {
        let answered = false;
        const done = (v) => {
          if (answered) return;
          answered = true;
          reply.hidden = true; reply.innerHTML = '';
          if (v) say(esc(v), 'me'); else say('<em>Salteado</em>', 'me');
          resolve(v);
        };
        /* onclick (no addEventListener): el cuadro de respuestas es el mismo en todas las preguntas, y si se suman
           escuchadores cada respuesta se repite una vez más por cada pregunta anterior */
        reply.onclick = (e) => { const b = e.target.closest('[data-opt]'); if (b) done(b.dataset.opt); };
        const f = $('form', reply);
        if (f) {
          f.addEventListener('submit', (e) => { e.preventDefault(); const v = ta.value.trim(); if (!v) { ta.focus(); return; } done(v); });
          ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } });
        }
      });
    }
    /* respuestas a medida (la foto): mismo cuadro, sin texto libre */
    const custom = (html) => { reply.hidden = false; reply.onclick = null; reply.innerHTML = html; return reply; };
    const close = () => { reply.hidden = true; reply.onclick = null; reply.innerHTML = ''; };
    return { say, ask, custom, close, progress: (i, n) => { $('[data-prog]', el).textContent = n ? `${Math.min(i, n)} de ${n}` : ''; }, ready: $('[data-ready]', el) };
  }

  /* respuestas ya dadas: se ven en la charla y se pueden corregir (antes de pagar es lo que se edita) */
  function showAnswered(chat, order, onFix) {
    for (const a of order.answers) {
      chat.say(esc(a.q));
      const me = chat.say(`${a.a ? esc(a.a) : '<em>Salteado</em>'}<br><button type="button" class="link-btn" data-fix="${esc(a.id)}">Corregir</button>`, 'me');
      me.querySelector('[data-fix]').addEventListener('click', () => onFix(a, me));
    }
  }
  function fixAnswer(order, a, bubble) {
    bubble.innerHTML = `<textarea class="input" rows="2" maxlength="600">${esc(a.a || '')}</textarea><button type="button" class="link-btn">Guardar</button>`;
    bubble.querySelector('button').addEventListener('click', async () => {
      const v = bubble.querySelector('textarea').value.trim();
      try {
        const { order: o } = await api(`/api/cvpro/${order.id}/answers`, { method: 'POST', body: { answers: [{ id: a.id, a: v }] } });
        Object.assign(order, o);
        bubble.innerHTML = v ? esc(v) : '<em>Salteado</em>';
        toast('Respuesta corregida. Se usa en la próxima versión.', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });
  }
  /** Hace las preguntas pendientes de a una y guarda cada respuesta. */
  async function runQuestions(chat, order) {
    const pending = order.pending.slice();
    let i = 0;
    for (const q of pending) {
      i += 1; chat.progress(i, pending.length);
      const a = await chat.ask(q);
      try {
        const r = await api(`/api/cvpro/${order.id}/answers`, { method: 'POST', body: { answers: [{ id: q.id, a }] } });
        Object.assign(order, r.order);
      } catch (err) { toast(err.message, 'err'); }
    }
    chat.progress(0, 0);
  }

  /* ---------- "Desde cero": charla fija, sin IA ---------- */
  const RUBROS = ['Finca y cosecha', 'Bodega', 'Gastronomía', 'Comercio', 'Turismo y hotelería', 'Oficios y construcción', 'Administración', 'Lo que salga'];
  async function scratchFlow(chat) {
    const ans = { trabajos: [] };
    const ask = (q) => chat.ask(q);
    chat.say('¡Hola! Vamos a armar tu CV juntos. Te hago preguntas cortas, de a una. Si algo no lo sabés, lo salteás. <small>No inventamos nada: el CV sale sólo de lo que me cuentes.</small>');
    ans.puesto = await ask({ q: '¿Qué trabajo estás buscando?', example: 'Cosechador, moza, cajera, administrativa', skip: false, max: 120 });
    ans.rubro = await ask({ q: '¿En qué rubro te gustaría trabajar?', options: RUBROS, noText: true, skip: false });
    let more = await ask({ q: '¿Trabajaste alguna vez? Las changas, la cosecha por temporada y ayudar en un negocio familiar también cuentan.', options: ['Sí', 'Todavía no'], noText: true, skip: false });
    while (more === 'Sí' && ans.trabajos.length < 5) {
      const t = {};
      t.lugar = await ask({ q: '¿Dónde? Nombre de la finca, el comercio o la persona.', example: 'Finca Los Álamos, Tupungato', skip: false, max: 90 });
      t.puesto = await ask({ q: '¿Cuál era tu puesto?', example: 'Cosechador, ayudante de cocina, vendedora', max: 90 });
      t.desde = await ask({ q: '¿Desde cuándo? Alcanza con mes y año aproximados.', example: 'Marzo 2023', max: 30 });
      t.hasta = await ask({ q: '¿Hasta cuándo?', options: ['Sigo ahí'], example: 'Abril 2024', max: 30 });
      t.tareas = await ask({ q: '¿Qué hacías ahí? Y si podés, algo que hacías bien: gente a cargo, cuánto cosechabas, cuántas mesas atendías… sólo si es real.', example: 'Cosechaba uva y cargaba el camión; llegaba a 40 gamelas por día', max: 500 });
      ans.trabajos.push(t);
      more = ans.trabajos.length < 5 ? await ask({ q: '¿Tuviste otro trabajo o changa?', options: ['Sí', 'No'], noText: true, skip: false }) : 'No';
    }
    ans.estudios = await ask({ q: '¿Hasta dónde llegaste con los estudios? Si querés, sumá el nombre de la escuela.', options: ['Primaria completa', 'Secundaria incompleta', 'Secundaria completa', 'Terciario o universidad'], max: 300 });
    ans.cursos = await ask({ q: '¿Hiciste algún curso? (manipulación de alimentos, poda, computación, autoelevador…)', options: ['No hice cursos'], max: 300 });
    ans.habilidades = await ask({ q: '¿Qué sabés usar o hacer? Herramientas, máquinas, programas.', example: 'Tijera de poda, tractor, Excel, caja registradora', max: 300 });
    ans.idiomas = await ask({ q: '¿Hablás algún idioma además del español?', options: ['Sólo español', 'Inglés básico', 'Inglés intermedio', 'Inglés avanzado'], max: 120 });
    ans.movilidad = await ask({ q: '¿Tenés carnet de conducir o movilidad propia?', options: ['Carnet B1', 'Moto propia', 'Bicicleta', 'No tengo'], max: 120 });
    ans.disponibilidad = await ask({ q: '¿Cuándo podés trabajar?', options: ['Tiempo completo', 'Medio día', 'Fines de semana', 'Por temporada'], max: 200 });
    ans.sobre = await ask({ q: 'Última: ¿algo que quieras que sepan de vos? (cómo trabajás, qué te gusta)', example: 'Soy puntual y aprendo rápido', max: 500 });
    /* 'No tengo' también es una respuesta: se guarda clara para que la IA no lo vuelva a preguntar */
    if (/^no hice cursos$/i.test(ans.cursos || '')) ans.cursos = '';
    if (/^sólo español$/i.test(ans.idiomas || '')) ans.idiomas = 'Español';
    if (/^no tengo$/i.test(ans.movilidad || '')) ans.movilidad = 'Sin carnet de conducir ni movilidad propia';
    for (const t of ans.trabajos) if (t.hasta === 'Sigo ahí') t.hasta = 'actualidad';
    return ans;
  }

  /* ---------- pantallas ---------- */
  function gate(title, text, cta) {
    root().innerHTML = `<div class="card cvp-gate"><h2>${title}</h2><p>${text}</p>${cta || ''}</div>`;
  }
  const PRIVACY = `<div class="cvp-privacy"><b>Tus datos:</b> para analizar y escribir tu CV lo procesa una IA externa (DeepSeek), con servidores fuera de Argentina.
    Antes de mandarlo le quitamos tu nombre, teléfono, mail y DNI (si mandás <b>fotos</b>, van tal cual: tapá esos datos antes de sacarlas). El archivo que subís no se guarda; si no pagás, todo se borra a los 30 días. <a class="link-inline" href="/privacidad" target="_blank" rel="noopener">Privacidad</a></div>`;

  async function listAndStart(jobId) {
    let orders = []; let job = null;
    try { ({ orders } = await api('/api/cvpro')); } catch (_) { /* sigue */ }
    if (jobId) { try { ({ job } = await api(`/api/jobs/${encodeURIComponent(jobId)}`)); } catch (_) { job = null; } }
    const paidOrders = orders.filter((o) => o.status === 'pagado' && o.rewritesLeft > 0);
    const opts = [['pdf', 'file', 'Tengo un CV en PDF', 'El que hiciste en Word o Canva'],
      ...(meta.cvPro.vision ? [['fotos', 'camera', 'Sacarle fotos', 'Hasta 3, si lo tenés impreso']] : []),
      ['perfil', 'user', 'Usar mi perfil', 'Lo que cargaste en WorkUco'], ['cero', 'sparkles', 'Armarlo desde cero', 'Te pregunto todo, de a una cosa']];
    root().innerHTML = `
      ${job ? `<div class="cvp-job">${icon('check', 16)} <span>Vas a armar tu CV para <strong>${esc(job.title)}</strong>${job.companyName ? ` · ${esc(job.companyName)}` : ''}. La IA lo adapta al aviso sin inventar nada.</span></div>` : ''}
      ${job && paidOrders.length ? `<div class="card cvp-upload"><h2>¿Adaptamos el CV que ya tenés?</h2><p class="soft-text">Usa 1 de los ajustes con IA de tu CV pago (te quedan ${paidOrders[0].rewritesLeft}).</p>
        <button class="btn btn-lime btn-lg" type="button" id="cvp-adapt">${icon('wand', 18)} Adaptar mi CV a este aviso</button></div>` : ''}
      ${orders.length ? `<div class="cvp-mine"><h2>Mis CV</h2><div class="cvp-mine-list">${orders.map((o) => `<a class="cvp-mine-item" href="/cv-pro/${esc(o.id)}">
        <span class="cvp-mine-dot" style="background:${o.cv ? ACCENTS[o.cv.accent] || ACCENTS.verde : '#ccc'}"></span>
        <span><strong>${o.status === 'pagado' ? 'CV listo' : o.status === 'generado' ? 'Vista previa' : 'En preparación'}</strong>
        <small>${W.fmtDate(o.createdAt)}${o.job ? ` · ${esc(o.job.title)}` : ''}</small></span>
        <span class="badge ${o.status === 'pagado' ? 'badge-green' : ''}">${o.status === 'pagado' ? 'Pago' : 'Seguir'}</span></a>`).join('')}</div></div>` : ''}
      <form class="card cvp-upload" id="cvp-form">
        <h2>¿Cómo empezamos?</h2>
        <p class="soft-text">El análisis y las preguntas son gratis. Ves cómo queda antes de pagar.</p>
        <div class="cvp-src" role="radiogroup" aria-label="Cómo empezar">${opts.map(([v, ic, b, sm], i) => `<label class="cvp-src-opt"><input type="radio" name="src" value="${v}" ${i === 0 ? 'checked' : ''}><span>${icon(ic, 20)}<b>${b}</b><small>${sm}</small></span></label>`).join('')}</div>
        <div class="cvp-file" data-for="pdf"><input class="input" type="file" id="cvp-pdf" accept="application/pdf,.pdf"></div>
        <div class="cvp-file" data-for="fotos" hidden><input class="input" type="file" id="cvp-photos" accept="image/*" multiple></div>
        ${PRIVACY}
        <label class="cvp-consent"><input type="checkbox" id="cvp-consent"> <span>Entiendo y acepto que mi CV se procese con esa IA para analizarlo y mejorarlo.</span></label>
        <button class="btn btn-primary btn-lg" type="submit" id="cvp-go">${icon('sparkles', 18)} Empezar gratis</button>
        <p class="cvp-price-note">El CV completo, en PDF y listo para postularte, cuesta <strong>${money(meta.cvPro.price)}</strong>. Lo pagás sólo si te gusta.</p>
      </form>
      <div id="cvp-scratch"></div>`;
    const adapt = $('#cvp-adapt');
    if (adapt) adapt.addEventListener('click', async () => {
      adapt.disabled = true; adapt.innerHTML = '<span class="cvp-spin"></span> Adaptando…';
      try { const { order } = await api(`/api/cvpro/${paidOrders[0].id}/rewrite`, { method: 'POST', body: { jobId: job.id } }); location.href = `/cv-pro/${order.id}`; }
      catch (err) { toast(err.message, 'err'); adapt.disabled = false; adapt.innerHTML = `${icon('wand', 18)} Adaptar mi CV a este aviso`; }
    });
    const form = $('#cvp-form');
    form.addEventListener('change', (e) => {
      if (e.target.name !== 'src') return;
      $$('.cvp-file', form).forEach((f) => { f.hidden = f.dataset.for !== e.target.value; });
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const src = form.querySelector('input[name=src]:checked').value;
      if (!$('#cvp-consent').checked) { toast('Para seguir, aceptá el uso de IA', 'err'); $('#cvp-consent').focus(); return; }
      const body = { source: src, consent: true, jobId: job ? job.id : undefined };
      try {
        if (src === 'pdf') {
          const f = $('#cvp-pdf').files[0];
          if (!f) { toast('Elegí el PDF de tu CV', 'err'); return; }
          if (f.size > 5 * 1024 * 1024) { toast('El PDF supera los 5 MB', 'err'); return; }
          body.pdf = { name: f.name, data: await W.fileToBase64(f) };
        } else if (src === 'fotos') {
          const fs = [...$('#cvp-photos').files].slice(0, 3);
          if (!fs.length) { toast('Elegí al menos una foto', 'err'); return; }
          body.photos = await Promise.all(fs.map((f) => W.shrinkImage(f, 1800, 0.88)));
        }
      } catch (_) { toast('No pudimos leer el archivo', 'err'); return; }
      if (src === 'cero') {
        form.hidden = true;
        const chat = mountChat($('#cvp-scratch'), { title: 'Armemos tu CV', sub: 'Respondé con tus palabras o tocá una opción' });
        $('#cvp-scratch').scrollIntoView({ behavior: 'smooth', block: 'start' });
        body.answers = await scratchFlow(chat);
        chat.say('<span class="cvp-spin"></span> Listo, ahora lo leo y te digo qué más hace falta…');
      }
      const btn = $('#cvp-go');
      btn.disabled = true; btn.innerHTML = '<span class="cvp-spin"></span> Leyendo tu CV…';
      try {
        const { order } = await api('/api/cvpro/analyze', { method: 'POST', body });
        history.pushState(null, '', `/cv-pro/${order.id}`);
        renderOrder(order);
      } catch (err) {
        toast(err.message, 'err'); form.hidden = false; $('#cvp-scratch').innerHTML = '';
        btn.disabled = false; btn.innerHTML = `${icon('sparkles', 18)} Empezar gratis`;
      }
    });
  }

  const STATUS_ICON = { ok: ['check', 'is-ok', 'Bien'], mejorable: ['clock', 'is-warn', 'Mejorable'], falta: ['x', 'is-miss', 'Falta'] };
  function analysisHtml(a, { compact = false } = {}) {
    const deg = Math.round((a.score / 100) * 360);
    return `<div class="card cvp-analysis${compact ? ' is-compact' : ''}">
      <div class="cvp-score" style="--deg:${deg}deg"><b>${a.score}</b><small>/100</small></div>
      <div class="cvp-analysis-txt">
        <h2>${a.score >= 75 ? 'Tu CV está bien, y puede estar mejor' : a.score >= 50 ? 'Buen punto de partida' : 'Le faltan cosas importantes: las completamos juntos'}</h2>
        ${a.rubro ? `<p class="soft-text">Rubro: <strong>${esc(a.rubro)}</strong></p>` : ''}
        ${a.strengths.length ? `<p class="cvp-good">${icon('check', 15)} ${a.strengths.map(esc).join(' · ')}</p>` : ''}
      </div>
      ${compact ? '' : `<details class="cvp-sugs"><summary><strong>Ver el detalle del análisis</strong></summary>
        <ul class="cvp-checks">${a.checks.map((c) => { const s = STATUS_ICON[c.status]; return `<li class="${s[1]}">
        <span class="cvp-ck">${icon(s[0], 14)}</span><span><b>${esc(c.label)}</b>${c.note ? `<small>${esc(c.note)}</small>` : ''}</span><em>${s[2]}</em></li>`; }).join('')}</ul>
        ${a.suggestions.length ? `<h3>Sugerencias</h3><ul>${a.suggestions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</details>`}
    </div>`;
  }

  /* miniatura de un diseño: el CV de muestra (o el de la persona) a escala */
  function thumb(id, label, { on = false, cv = SAMPLE, accent = 'verde' } = {}) {
    return `<button type="button" class="cvp-thumb${on ? ' is-on' : ''}" data-design="${id}" aria-pressed="${on}">
      <span class="cvp-thumb-page" aria-hidden="true">${cvHtml({ ...cv, locked: false, design: id, accent })}</span><b>${label}</b></button>`;
  }
  function accentsHtml(current) {
    return `<div class="cvp-accents">${Object.entries(ACCENTS).map(([id, hx]) => `<button type="button" class="cvp-dot${current === id ? ' is-on' : ''}" data-accent="${id}" style="background:${hx}" aria-label="Color ${id}" aria-pressed="${current === id}"></button>`).join('')}</div>`;
  }
  function stylePicker(cv) {
    const sample = { ...SAMPLE, name: cv.name || SAMPLE.name, headline: cv.headline || SAMPLE.headline, photo: cv.photo || null };
    return `<div class="cvp-style">
      ${Object.values(GROUPS).map((g) => `<div><span class="cvp-lbl">${g.label}</span><small class="cvp-group-sub">${g.sub}</small>
        <div class="cvp-thumbs">${g.designs.map(([id, label]) => thumb(id, label, { on: cv.design === id, cv: sample, accent: cv.accent })).join('')}</div></div>`).join('')}
      <div><span class="cvp-lbl">Color ${cv.design === 'clasico' ? '<small class="soft-text">(el Clásico va en gris; el color se ve en los demás)</small>' : ''}</span>${accentsHtml(cv.accent)}</div>
    </div>`;
  }
  /* ---------- la foto (opcional) ---------- */
  const profilePhoto = () => ((W.state.user || {}).candidate || {}).photo || '';
  /** Foto → JPEG cuadrado y chico (el PDF sólo acepta JPEG; las fotos del perfil se guardan en WebP). */
  async function squareJpeg(src, size = 480) {
    const blob = typeof src === 'string' ? await (await fetch(src, { credentials: 'same-origin' })).blob() : src;
    let img;
    try { img = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
    catch (_) {
      img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('No pudimos leer esa foto. Si es del iPhone (HEIC), sacale una captura y subí la captura.')); i.src = URL.createObjectURL(blob); });
    }
    const w = img.width || img.naturalWidth; const h = img.height || img.naturalHeight; const s = Math.min(w, h);
    const out = Math.min(size, s);
    const c = document.createElement('canvas'); c.width = out; c.height = out;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out, out);
    /* recorte cuadrado: centrado a lo ancho y algo más arriba a lo alto, donde suele estar la cara */
    ctx.drawImage(img, (w - s) / 2, (h - s) * 0.3, s, s, 0, 0, out, out);
    if (img.close) img.close(); else URL.revokeObjectURL(img.src); /* libera la imagen decodificada */
    return c.toDataURL('image/jpeg', 0.86);
  }
  const putPhoto = async (o, src) => (await api(`/api/cvpro/${o.id}/photo`, { method: 'PUT', body: { image: await squareJpeg(src) } })).order;
  const dropPhoto = async (o) => (await api(`/api/cvpro/${o.id}/photo`, { method: 'DELETE' })).order;
  /** En la charla: si no tiene foto, le ofrece subir una; si no quiere, el CV va sin foto y los diseños se acomodan. */
  function askPhoto(chat, o) {
    const prof = profilePhoto();
    chat.say(prof ? '¿Ponemos tu foto en el CV? <small>Es opcional. Puede ser la de tu perfil u otra.</small>'
      : 'No tenés una foto cargada. ¿Querés sumar una al CV? <small>Es opcional: una foto clara, de frente y con fondo liso le da un toque más cercano. Si no, va sin foto y los diseños se acomodan solos.</small>');
    const el = chat.custom(`<div class="cvp-quick cvp-photo-ask">
        ${prof ? `<button type="button" data-ph="perfil"><img src="${esc(prof)}" alt=""> Usar la de mi perfil</button>` : ''}
        <label class="cvp-pick">${icon('camera', 16)} ${prof ? 'Subir otra' : 'Subir una foto'}<input type="file" accept="image/*" hidden></label>
        <button type="button" class="is-skip" data-ph="no">Sin foto</button></div>`);
    requestAnimationFrame(() => { const r = el.getBoundingClientRect(); if (r.bottom > innerHeight || r.top < 0) el.scrollIntoView({ behavior: 'smooth', block: 'end' }); });
    return new Promise((resolve) => {
      let busy = false;
      const run = async (fn) => {
        if (busy) return; busy = true; el.classList.add('is-busy');
        try {
          const order = await fn();
          Object.assign(o, order);
          chat.close();
          if (order.photo) { chat.say(`<img class="cvp-msg-photo" src="${esc(order.photo)}" alt="Tu foto">`, 'me'); chat.say('¡Buena foto! Va en tu CV. La podés cambiar o sacar después.'); }
          else { chat.say('Sin foto', 'me'); chat.say('Listo, va sin foto: los diseños se acomodan solos.'); }
          resolve();
        } catch (err) { toast(err.message || 'No pudimos usar esa foto. Probá con otra.', 'err'); }
        busy = false; el.classList.remove('is-busy');
      };
      el.onclick = (e) => { const b = e.target.closest('[data-ph]'); if (b) run(() => (b.dataset.ph === 'no' ? dropPhoto(o) : putPhoto(o, prof))); };
      $('input[type=file]', el).addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) run(() => putPhoto(o, f)); });
    });
  }
  /** En la vista previa: cambiar, sumar o sacar la foto (también con el CV pago: el PDF se arma con lo que elija). */
  function photoBoxHtml(o) {
    const prof = profilePhoto();
    return `<div class="cvp-photo-box" id="cvp-photo-box"><span class="cvp-lbl">Foto</span>
      <div class="cvp-photo-row">${o.photo ? `<img src="${esc(o.photo)}" alt="Tu foto">` : `<span class="cvp-photo-none">${icon('user', 22)}</span>`}
        <div class="cvp-photo-acts"><small>${o.photo ? 'Va en tu CV.' : 'Tu CV va sin foto: los diseños se acomodan.'}</small>
          <div><label class="btn btn-outline btn-sm">${icon('camera', 14)} ${o.photo ? 'Cambiar' : 'Subir una foto'}<input type="file" accept="image/*" hidden></label>
          ${!o.photo && prof ? '<button type="button" class="btn btn-outline btn-sm" data-ph="perfil">Usar la de mi perfil</button>' : ''}
          ${o.photo ? '<button type="button" class="link-btn" data-ph="no">Sacar la foto</button>' : ''}</div></div></div></div>`;
  }
  function bindPhotoBox(o) {
    const box = $('#cvp-photo-box');
    if (!box) return;
    const run = async (fn, el) => { if (el) el.disabled = true; try { renderOrder(await fn()); } catch (err) { if (el) el.disabled = false; toast(err.message || 'No pudimos usar esa foto. Probá con otra.', 'err'); } };
    box.addEventListener('click', (e) => { const b = e.target.closest('[data-ph]'); if (b) run(() => (b.dataset.ph === 'no' ? dropPhoto(o) : putPhoto(o, profilePhoto())), b); });
    $('input[type=file]', box).addEventListener('change', (e) => { const f = e.target.files[0]; if (f) run(() => putPhoto(o, f)); });
  }
  function scaleThumbs(scope) {
    $$('.cvp-thumb-page:not(.cvp-thumb-auto)', scope).forEach((p) => { const sh = p.firstElementChild; if (sh) sh.style.zoom = String(p.clientWidth / (210 * (96 / 25.4))); });
  }

  /* Paso 1: análisis + charla (antes de la primera versión) */
  async function renderTalk(o) {
    root().innerHTML = `${o.job ? `<div class="cvp-job">${icon('check', 16)} <span>CV para <strong>${esc(o.job.title)}</strong></span></div>` : ''}
      ${analysisHtml(o.analysis)}<div id="cvp-talk"></div>`;
    const chat = mountChat($('#cvp-talk'), { title: 'Completemos tu CV', sub: 'Una pregunta por vez · si no sabés, salteala' });
    showAnswered(chat, o, (a, b) => fixAnswer(o, a, b));
    if (o.pending.length) {
      chat.say(`${o.answers.length ? 'Sigamos.' : 'Leí tu CV.'} Te hago ${o.pending.length === 1 ? 'una pregunta' : `${o.pending.length} preguntas`} cortas para que quede mejor. <small>No inventamos nada: si no me lo contás, no va.</small>`);
      await runQuestions(chat, o);
    }
    if (!o.photoAsked) await askPhoto(chat, o);
    chat.say('¡Gracias! Ya tengo lo necesario. Si querés sumar algo más, escribilo abajo; si no, armamos tu CV.');
    chat.ready.hidden = false;
    chat.ready.innerHTML = `<label class="field"><span>¿Algo más? <small>(opcional)</small></span><textarea class="input" id="cvp-extra" rows="2" maxlength="600" placeholder="Ej.: también sé manejar tractor; tengo el carnet de manipulador de alimentos"></textarea></label>
      <div class="cvp-ask-style" id="cvp-ask-style">
        <span class="cvp-lbl">¿Cómo querés que se vea tu CV?</span>
        <div class="cvp-kinds" role="radiogroup" aria-label="Estilo del CV">${Object.entries(GROUPS).map(([k, g], i) => `<label class="cvp-src-opt"><input type="radio" name="cvp-kind" value="${k}" ${i === 0 ? 'checked' : ''}><span><b>${g.label}</b><small>${g.sub}</small></span></label>`).join('')}</div>
        <div id="cvp-kind-designs"></div>
        <span class="cvp-lbl">Color</span>${accentsHtml('')}
        <label class="field"><span>¿Algo más del estilo? <small>(opcional)</small></span><input class="input" id="cvp-req" maxlength="160" placeholder="Ej.: más formal, más juvenil, que sea corto"></label>
      </div>
      <button class="btn btn-primary btn-lg" type="button" id="cvp-gen-btn">${icon('sparkles', 18)} Armar mi CV</button>`;
    const style = { kind: 'sobrio', design: '', accent: '' };
    const box = $('#cvp-ask-style');
    const drawDesigns = () => {
      const g = GROUPS[style.kind];
      $('#cvp-kind-designs').innerHTML = `<div class="cvp-thumbs"><button type="button" class="cvp-thumb cvp-thumb-ai${style.design ? '' : ' is-on'}" data-design="" aria-pressed="${!style.design}"><span class="cvp-thumb-page cvp-thumb-auto">${icon('sparkles', 22)}<small>La IA elige el que mejor te queda</small></span><b>Que elija la IA</b></button>${g.designs.map(([id, label]) => thumb(id, label, { on: style.design === id, cv: { ...SAMPLE, photo: o.photo || null }, accent: style.accent || (style.kind === 'sobrio' ? 'grafito' : 'verde') })).join('')}</div>`;
      scaleThumbs(box);
    };
    drawDesigns();
    box.addEventListener('change', (e) => { if (e.target.name === 'cvp-kind') { style.kind = e.target.value; style.design = ''; drawDesigns(); } });
    box.addEventListener('click', (e) => {
      const d = e.target.closest('[data-design]'); const c = e.target.closest('[data-accent]');
      if (d) { style.design = d.dataset.design; drawDesigns(); }
      if (c) { style.accent = style.accent === c.dataset.accent ? '' : c.dataset.accent; $$('[data-accent]', box).forEach((b) => { const on = b.dataset.accent === style.accent; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }); drawDesigns(); }
    });
    $('#cvp-gen-btn').addEventListener('click', async (e) => {
      const extra = $('#cvp-extra').value.trim();
      if (extra) { try { await api(`/api/cvpro/${o.id}/answers`, { method: 'POST', body: { answers: [{ id: 'extra', a: extra }] } }); } catch (err) { toast(err.message, 'err'); return; } }
      await generate(o, { style: { ...style, note: $('#cvp-req').value.trim() } }, e.currentTarget);
    });
  }

  /* editor del texto (sólo con el CV pago) */
  function editorHtml(cv) {
    const v = (x) => esc(x || '');
    const lines = (a) => esc((a || []).join('\n'));
    return `<form class="card cvp-edit" id="cvp-edit">
      <h3>Editar el texto</h3>
      <label class="field"><span>Puesto / titular</span><input class="input" name="headline" maxlength="90" value="${v(cv.headline)}"></label>
      <label class="field"><span>Perfil</span><textarea class="input" name="summary" rows="4" maxlength="900">${v(cv.summary)}</textarea></label>
      <div class="row2"><label class="field"><span>Localidad</span><input class="input" name="locality" maxlength="80" value="${v(cv.contact.locality)}"></label>
        <label class="field"><span>Carnet / movilidad</span><input class="input" name="extra" maxlength="120" value="${v(cv.contact.extra)}"></label></div>
      ${cv.experience.map((e, i) => `<fieldset data-exp="${i}"><legend>Trabajo ${i + 1}</legend>
        <div class="row2"><input class="input" name="role" placeholder="Puesto" value="${v(e.role)}"><input class="input" name="company" placeholder="Empresa o lugar" value="${v(e.company)}"></div>
        <div class="row2"><input class="input" name="from" placeholder="Desde" value="${v(e.from)}"><input class="input" name="to" placeholder="Hasta" value="${v(e.to)}"></div>
        <textarea class="input" name="bullets" rows="4" placeholder="Una tarea o logro por renglón">${lines(e.bullets)}</textarea></fieldset>`).join('')}
      <button class="btn btn-outline btn-sm" type="button" id="cvp-add-exp">${icon('plus', 14)} Agregar trabajo</button>
      ${cv.education.map((e, i) => `<fieldset data-edu="${i}"><legend>Estudio ${i + 1}</legend>
        <div class="row2"><input class="input" name="title" placeholder="Título" value="${v(e.title)}"><input class="input" name="institution" placeholder="Institución" value="${v(e.institution)}"></div>
        <input class="input" name="year" placeholder="Año" value="${v(e.year)}"></fieldset>`).join('')}
      <label class="field"><span>Habilidades <small>(separadas por coma)</small></span><input class="input" name="skills" value="${v((cv.skills || []).join(', '))}"></label>
      <label class="field"><span>Idiomas <small>(uno por renglón, ej.: Inglés: básico)</small></span><textarea class="input" name="languages" rows="2">${esc((cv.languages || []).map((l) => (l.level ? `${l.name}: ${l.level}` : l.name)).join('\n'))}</textarea></label>
      <label class="field"><span>Cursos <small>(uno por renglón)</small></span><textarea class="input" name="courses" rows="2">${lines(cv.courses)}</textarea></label>
      <label class="field"><span>Logros <small>(uno por renglón)</small></span><textarea class="input" name="achievements" rows="2">${lines(cv.achievements)}</textarea></label>
      <label class="field"><span>Disponibilidad</span><input class="input" name="availability" value="${v(cv.availability)}"></label>
      <label class="field"><span>Referencias</span><input class="input" name="references" value="${v(cv.references)}"></label>
      <div class="cvp-actions"><button class="btn btn-primary" type="submit">${icon('check', 16)} Guardar cambios</button><button class="btn btn-outline" type="button" id="cvp-edit-cancel">Cancelar</button></div>
    </form>`;
  }
  function readEditor(form, cv) {
    const val = (n, el = form) => (el.querySelector(`[name="${n}"]`) || {}).value || '';
    const split = (s, re = /\n/) => s.split(re).map((x) => x.trim()).filter(Boolean);
    const sections = cv.sections.slice();
    const out = {
      headline: val('headline'), summary: val('summary'), contact: { locality: val('locality'), extra: val('extra') },
      experience: $$('[data-exp]', form).map((f) => ({ role: val('role', f), company: val('company', f), from: val('from', f), to: val('to', f), bullets: split(val('bullets', f)) })),
      education: $$('[data-edu]', form).map((f) => ({ title: val('title', f), institution: val('institution', f), year: val('year', f) })),
      skills: split(val('skills'), /,/), languages: split(val('languages')).map((l) => { const [name, level = ''] = l.split(':'); return { name: name.trim(), level: level.trim() }; }),
      courses: split(val('courses')), achievements: split(val('achievements')), volunteering: cv.volunteering,
      availability: val('availability'), references: val('references'),
    };
    /* si se escribió algo en una sección que no estaba, se suma al final */
    const add = (s, has) => { if (has && !sections.includes(s)) sections.push(s); };
    add('cursos', out.courses.length); add('logros', out.achievements.length); add('idiomas', out.languages.length);
    add('disponibilidad', out.availability); add('referencias', out.references); add('experiencia', out.experience.length);
    return { ...out, sections };
  }

  /* Paso 2: vista previa / CV pago */
  function renderResult(o) {
    const paid = o.status === 'pagado';
    const left = meta.cvPro.versions - o.versions;
    root().innerHTML = `${o.job ? `<div class="cvp-job">${icon('check', 16)} <span>Adaptado a <strong>${esc(o.job.title)}</strong></span></div>` : ''}
    <div class="cvp-result">
      <div class="cvp-stage">${cvHtml(o.cv)}</div>
      <aside class="cvp-panel no-print">
        ${paid ? `<div class="card cvp-paid"><span class="cvp-kicker is-dark">${icon('check', 14)} CV Pro</span><h2>¡Tu CV está listo!</h2>
            <div class="cvp-actions">
              <a class="btn btn-primary btn-lg" href="/api/cvpro/${esc(o.id)}/pdf" download>${icon('file', 18)} Descargar PDF</a>
              <button class="btn btn-lime" type="button" id="cvp-use">${icon('send', 16)} Usarlo en mis postulaciones</button>
              <button class="btn btn-outline" type="button" id="cvp-edit-btn">${icon('edit', 16)} Editar el texto</button>
            </div>
            <p class="cvp-hint">Revisalo antes de mandarlo: vos conocés tu historia mejor que nadie.</p></div>`
          : `<div class="card cvp-buy"><span class="cvp-kicker is-dark">Vista previa</span><h2>Así queda tu CV</h2>
            <p class="soft-text">Parte del contenido está tapado. Con el pago de <strong>${money(o.price)}</strong>:</p>
            <ul class="cvp-incl"><li>CV completo en PDF profesional</li><li>Editás todo el texto, cuantas veces quieras</li>
              <li>${meta.cvPro.rewrites} ajustes con IA (por ejemplo, adaptarlo a otro aviso)</li><li>Se adjunta solo cuando te postulás en WorkUco</li></ul>
            ${meta.cvPro.canPay ? `<button class="btn btn-lime btn-lg cvp-pay" type="button" id="cvp-pay">Pagar ${money(o.price)} con Mercado Pago</button>`
              : '<p class="cvp-soon">El pago en línea se habilita muy pronto. Tu vista previa queda guardada.</p>'}</div>`}
        <div id="cvp-side-talk"></div>
        <div class="card">${stylePicker(o.cv)}${photoBoxHtml(o)}</div>
        <form class="card cvp-again" id="cvp-again">
          <h3>${paid ? `Ajustar con IA <small>(te quedan ${o.rewritesLeft})</small>` : `Otra versión <small>(te quedan ${left})</small>`}</h3>
          <input class="input" id="cvp-req2" maxlength="300" placeholder="${paid ? 'Ej.: orientalo a turismo, más corto' : 'Ej.: más corto, más formal'}">
          <button class="btn btn-outline" type="submit" ${(paid ? o.rewritesLeft : left) <= 0 ? 'disabled' : ''}>${icon('wand', 16)} ${paid ? 'Ajustar' : 'Generar otra'}</button>
        </form>
        ${analysisHtml(o.analysis, { compact: true })}
      </aside>
    </div>`;
    fitSheet($('.cvp-stage .cvp-sheet'));
    scaleThumbs($('.cvp-style'));
    bindPhotoBox(o);
    /* lo que todavía falta: la IA lo pide antes de la próxima versión */
    if (o.pending.length && (paid ? o.rewritesLeft : left) > 0) {
      const chat = mountChat($('#cvp-side-talk'), { title: 'Para que quede mejor', sub: `Me faltan ${o.pending.length === 1 ? 'un dato' : `${o.pending.length} datos`}` });
      runQuestions(chat, o).then(() => chat.say(`Gracias. Tocá <b>${paid ? 'Ajustar' : 'Generar otra'}</b> para sumarlo al CV.`));
    }
    $('.cvp-style').addEventListener('click', async (e) => {
      const d = e.target.closest('[data-design]'); const c = e.target.closest('[data-accent]');
      if (!d && !c) return;
      try { const { order } = await api(`/api/cvpro/${o.id}/style`, { method: 'PATCH', body: d ? { design: d.dataset.design } : { accent: c.dataset.accent } }); renderOrder(order); }
      catch (err) { toast(err.message, 'err'); }
    });
    $('#cvp-again').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button');
      if (paid) await rewrite(o, $('#cvp-req2').value.trim(), btn);
      else await generate(o, { request: $('#cvp-req2').value.trim() }, btn);
    });
    const pay = $('#cvp-pay');
    if (pay) pay.addEventListener('click', async () => {
      pay.disabled = true; pay.textContent = 'Abriendo Mercado Pago…';
      try { const r = await api(`/api/cvpro/${o.id}/checkout`, { method: 'POST' }); location.href = r.url; }
      catch (err) { toast(err.message, 'err'); pay.disabled = false; pay.textContent = `Pagar ${money(o.price)} con Mercado Pago`; }
    });
    const use = $('#cvp-use');
    if (use) use.addEventListener('click', async () => {
      use.disabled = true;
      try { await api(`/api/cvpro/${o.id}/use`, { method: 'POST' }); toast('Listo: es tu CV en WorkUco y se adjunta cuando te postulás', 'ok'); }
      catch (err) { toast(err.message, 'err'); }
      use.disabled = false;
    });
    const eb = $('#cvp-edit-btn');
    if (eb) eb.addEventListener('click', () => {
      const panel = $('.cvp-panel');
      panel.insertAdjacentHTML('afterbegin', editorHtml(o.cv));
      eb.closest('.card').hidden = true;
      const form = $('#cvp-edit');
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('#cvp-edit-cancel').addEventListener('click', () => renderOrder(o));
      $('#cvp-add-exp').addEventListener('click', (ev) => {
        const n = $$('[data-exp]', form).length;
        ev.currentTarget.insertAdjacentHTML('beforebegin', `<fieldset data-exp="${n}"><legend>Trabajo ${n + 1}</legend>
          <div class="row2"><input class="input" name="role" placeholder="Puesto"><input class="input" name="company" placeholder="Empresa o lugar"></div>
          <div class="row2"><input class="input" name="from" placeholder="Desde"><input class="input" name="to" placeholder="Hasta"></div>
          <textarea class="input" name="bullets" rows="4" placeholder="Una tarea o logro por renglón"></textarea></fieldset>`);
      });
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try { const { order } = await api(`/api/cvpro/${o.id}/text`, { method: 'PUT', body: { cv: readEditor(form, o.cv) } }); renderOrder(order); toast('Cambios guardados', 'ok'); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function renderOrder(o) {
    document.body.classList.add('cvp-in-order');
    if (!o.cv) renderTalk(o); else renderResult(o);
  }

  async function generate(o, body, btn) {
    const label = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<span class="cvp-spin"></span> Escribiendo tu CV…';
    try { const { order } = await api(`/api/cvpro/${o.id}/generate`, { method: 'POST', body }); renderOrder(order); window.scrollTo({ top: $('#cvp-root').offsetTop - 80, behavior: 'smooth' }); }
    catch (err) { toast(err.message, 'err'); btn.disabled = false; btn.innerHTML = label; }
  }
  async function rewrite(o, request, btn) {
    const label = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<span class="cvp-spin"></span> Ajustando…';
    try { const { order } = await api(`/api/cvpro/${o.id}/rewrite`, { method: 'POST', body: { request } }); renderOrder(order); toast('Listo: nueva versión', 'ok'); }
    catch (err) { toast(err.message, 'err'); btn.disabled = false; btn.innerHTML = label; }
  }

  async function init() {
    /* app.js crea WK.ready al cargar la página: se espera a que exista y a que traiga la sesión */
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    await W.ready;
    meta = await W.loadMeta();
    const u = W.state.user;
    if (!meta.cvPro || !meta.cvPro.enabled) { gate('Muy pronto', 'El servicio de CV con IA todavía no está disponible. Mientras tanto podés armar tu CV gratis desde tu perfil.', '<a class="btn btn-primary" href="/mi-perfil">Ir a mi perfil</a>'); return; }
    if (!u || u.role !== 'candidate') {
      gate(u ? 'Es para personas que buscan trabajo' : 'Ingresá para empezar',
        u ? 'Entrá con tu cuenta de persona para armar tu CV.' : 'Necesitás una cuenta de persona (es gratis) para guardar tu CV.',
        u ? '' : `<div class="gate-actions"><a class="btn btn-primary" href="/acceder?rol=empleado&next=${encodeURIComponent(location.pathname + location.search)}">Ingresar</a><a class="btn btn-outline" href="/acceder?rol=empleado&modo=registro&next=${encodeURIComponent(location.pathname + location.search)}">Crear cuenta</a></div>`);
      return;
    }
    const q = new URLSearchParams(location.search);
    const id = (location.pathname.match(/^\/cv-pro\/(cv[a-f0-9]{16})$/) || [])[1];
    if (!id) { await listAndStart((q.get('aviso') || '').replace(/[^a-z0-9]/gi, '')); return; }
    /* vuelta desde Mercado Pago */
    if (q.get('pago')) {
      const pid = q.get('payment_id') || q.get('collection_id') || '';
      history.replaceState(null, '', `/cv-pro/${id}`);
      if (q.get('pago') === 'error') toast('El pago no se completó. Podés intentarlo de nuevo.', 'err');
      else if (/^\d{1,20}$/.test(pid)) {
        try { const r = await api('/api/cvpro/payments/confirm', { method: 'POST', body: { paymentId: pid } }); toast(r.status === 'approved' ? '¡Pago aprobado! Tu CV está listo.' : 'Tu pago está en proceso: el CV se habilita solo cuando se apruebe.', 'ok'); }
        catch (err) { toast(err.message, 'err'); }
      } else toast('Tu pago está en proceso: el CV se habilita solo cuando se apruebe.', 'ok');
    }
    try { const { order } = await api(`/api/cvpro/${id}`); renderOrder(order); }
    catch (err) { gate('No encontramos ese CV', err.message, '<a class="btn btn-primary" href="/cv-pro">Ver mis CV</a>'); }
  }
  window.WKCvPro = { cvHtml, fitSheet }; // para revisar los diseños
  window.addEventListener('popstate', () => location.reload());
  init().catch((e) => { console.error(e); toast(e.message || 'Ocurrió un error', 'err'); });
}());
