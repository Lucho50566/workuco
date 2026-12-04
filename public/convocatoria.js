/* Convocatoria: la persona responde Voy / No puedo (con nota opcional) o se da de baja, desde su link. */
(function () {
  'use strict';
  const card = document.querySelector('[data-co-token]');
  if (!card) return;
  const token = card.getAttribute('data-co-token');
  const state = card.querySelector('[data-co-state]');
  const note = card.querySelector('[data-co-note]');
  async function post(path, body) {
    const res = await fetch(`/api/convocatoria/${encodeURIComponent(token)}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No pudimos guardar tu respuesta. Probá de nuevo.');
    return data;
  }
  function show(text, kind) {
    if (!state) return;
    state.hidden = false;
    state.className = `co-state${kind ? ` co-state-${kind}` : ''}`;
    state.innerHTML = text;
  }
  card.querySelectorAll('[data-co-answer]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const response = btn.getAttribute('data-co-answer');
      card.querySelectorAll('[data-co-answer]').forEach((b) => { b.disabled = true; });
      try {
        await post('', { response, note: note ? note.value : '' });
        card.querySelectorAll('[data-co-answer]').forEach((b) => b.classList.toggle('is-on', b === btn));
        show(response === 'voy' ? 'Respondiste: <strong>Voy</strong>. ¡Gracias!' : 'Respondiste: <strong>No puedo</strong>. Gracias por avisar.', response === 'voy' ? 'yes' : 'no');
      } catch (e) { show(e.message.replace(/</g, '&lt;'), 'err'); }
      card.querySelectorAll('[data-co-answer]').forEach((b) => { b.disabled = false; });
    });
  });
  const baja = document.querySelector('[data-co-baja]');
  if (baja) {
    baja.addEventListener('click', async () => {
      if (!window.confirm('¿Seguro? No vas a recibir más mensajes de esta empresa por WorkUco.')) return;
      try { await post('/baja'); window.location.reload(); } catch (e) { show(e.message.replace(/</g, '&lt;'), 'err'); }
    });
  }
}());
