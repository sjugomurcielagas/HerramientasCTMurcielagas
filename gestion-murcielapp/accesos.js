// Gestión: accesos del cuerpo técnico a Drive y protección de datos.
// Leer y revisar usa la sesión del CT (Murci.apiPost agrega el token).
// Aplicar cambios de acceso exige además la clave de cambios de acceso.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const ROLES = { lector: 'solo ver', editor: 'ver y editar', 'dueño': 'dueño' };
  const ACCIONES = { dar: 'Dar acceso', quitar: 'Quitar el acceso', cambiar_rol: 'Cambiar el permiso' };
  const ctStatus = $('ct-status');
  const pendingList = $('ct-pending-list');
  let data = null;
  let pending = [];
  let reviewed = null;

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([key, value]) => {
      if (key === 'text') node.textContent = value;
      else if (key === 'class') node.className = value;
      else node.setAttribute(key, value);
    });
    children.forEach(child => child && node.append(child));
    return node;
  }
  function say(target, text) { target.textContent = text; }
  function sessionHint(error) {
    const message = error && error.message ? error.message : 'No se pudo completar la operación.';
    if (/Acceso administrativo vencido/.test(message)) return 'La sesión del cuerpo técnico venció. Volvé a Inicio, ingresá y abrí Gestión de nuevo.';
    if (/Acceso administrativo inválido/.test(message)) return 'La clave de cambios de acceso no coincide. No es la clave del cuerpo técnico: es la que está guardada como MURCIELAPP_ADMIN_KEY en Apps Script.';
    if (/Falta configurar el acceso administrativo/.test(message)) return 'La clave de cambios de acceso no está configurada en Apps Script, o tiene menos de 32 caracteres (propiedad MURCIELAPP_ADMIN_KEY).';
    return message;
  }
  function describeRole(rol) { return ROLES[rol] || rol || ''; }
  function describeChange(change) {
    const base = `${ACCIONES[change.accion]}: ${change.correo}`;
    return change.accion === 'quitar' ? base : `${base}, ${describeRole(change.rol)}`;
  }

  // ── Lista pendiente ──────────────────────────────────────────────
  function addPending(change, source) {
    const exists = pending.findIndex(item => item.correo === change.correo);
    if (exists !== -1) pending.splice(exists, 1);
    pending.push(change);
    reviewed = null;
    $('ct-confirm').hidden = true;
    renderPending();
    if (source) { source.textContent = 'En la revisión'; source.disabled = true; }
    say(ctStatus, `Sumado a la revisión: ${describeChange(change)}. Hay ${pending.length} ${pending.length === 1 ? 'cambio' : 'cambios'} para revisar, arriba de la lista.`);
    const title = $('ct-pending-title');
    title.scrollIntoView({ behavior: 'smooth', block: 'start' });
    title.focus({ preventScroll: true });
  }
  function renderPending() {
    pendingList.replaceChildren();
    pending.forEach((change, index) => {
      const remove = el('button', { type: 'button', class: 'secondary', text: 'Sacar', 'aria-label': `Sacar de la revisión: ${describeChange(change)}` });
      remove.addEventListener('click', () => {
        pending.splice(index, 1);
        reviewed = null;
        $('ct-confirm').hidden = true;
        renderPending();
        say(ctStatus, `Se sacó de la revisión. Quedan ${pending.length}.`);
        $('ct-pending-title').focus();
      });
      pendingList.append(el('li', {}, el('span', { text: describeChange(change) + ' ' }), remove));
    });
    $('ct-pending').hidden = pending.length === 0;
    $('ct-pending-title').textContent = `Cambios para revisar (${pending.length})`;
  }

  // ── Listado ──────────────────────────────────────────────────────
  function stateText(mail) {
    const origen = mail.heredado ? ' Viene de la carpeta madre.' : '';
    switch (mail.situacion) {
      case 'con_acceso': return { text: `Tiene acceso: ${describeRole(mail.rol)}.${origen}`, warn: false };
      case 'falta_acceso': return { text: 'Falta darle acceso.', warn: true };
      case 'quitar_por_baja': return { text: `Está dado de baja y todavía tiene acceso: ${describeRole(mail.rol)}.${origen}`, warn: true };
      default: return { text: 'Sin acceso.', warn: false };
    }
  }
  function mailButtons(mail, nombre) {
    const out = [];
    const who = nombre ? ` de ${nombre}` : '';
    if (mail.protegido) { out.push(el('span', { class: 'state', text: 'Cuenta protegida: el panel no la cambia.' })); return out; }
    if (mail.situacion === 'falta_acceso') {
      const select = el('select', { class: 'form-input', 'aria-label': `Permiso para ${mail.correo}` },
        el('option', { value: 'lector', text: 'Solo ver' }), el('option', { value: 'editor', text: 'Ver y editar' }));
      select.style.width = 'auto';
      const give = el('button', { type: 'button', text: 'Dar acceso', 'aria-label': `Dar acceso a ${mail.correo}${who}` });
      give.addEventListener('click', () => addPending({ accion: 'dar', correo: mail.correo, rol: select.value }, give));
      out.push(select, give);
    } else if (mail.situacion === 'con_acceso' || mail.situacion === 'quitar_por_baja' || mail.rol) {
      if (mail.heredado) {
        const why = el('button', { type: 'button', class: 'secondary', text: 'Por qué no se puede cambiar', 'aria-label': `Por qué no se puede cambiar el acceso de ${mail.correo}` });
        why.addEventListener('click', () => {
          say(ctStatus, `${mail.correo} tiene acceso porque lo hereda de la carpeta madre, que es de otra cuenta. Para cambiarlo o quitarlo desde acá, primero hay que cortar la herencia con el botón Revisar corte de herencia, que conserva a todos con su mismo permiso.`);
          $('ct-inherit-check').focus();
        });
        out.push(why);
        return out;
      }
      const other = mail.rol === 'editor' ? 'lector' : 'editor';
      const change = el('button', { type: 'button', class: 'secondary', text: other === 'lector' ? 'Pasar a solo ver' : 'Pasar a ver y editar', 'aria-label': `Pasar ${mail.correo}${who} a ${describeRole(other)}` });
      change.addEventListener('click', () => addPending({ accion: 'cambiar_rol', correo: mail.correo, rol: other }, change));
      const remove = el('button', { type: 'button', class: 'danger', text: 'Quitar acceso', 'aria-label': `Quitar el acceso de ${mail.correo}${who}` });
      remove.addEventListener('click', () => addPending({ accion: 'quitar', correo: mail.correo }, remove));
      if (mail.situacion !== 'quitar_por_baja') out.push(change);
      out.push(remove);
    }
    return out;
  }
  function renderMail(mail, nombre) {
    const state = stateText(mail);
    const info = el('span', { class: 'mail' }, el('strong', { text: mail.correo }), el('span', { class: 'state' + (state.warn ? ' warn' : ''), text: state.text }));
    return el('li', {}, info, ...mailButtons(mail, nombre));
  }
  function renderEditMails(person, container) {
    const id = 'ct-mails-' + person.personaId.replace(/[^\w-]/g, '');
    const input = el('input', { class: 'form-input', id, type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': id + '-hint' });
    input.value = person.correos.map(mail => mail.correo).join(', ');
    const save = el('button', { type: 'button', class: 'secondary', text: 'Guardar correos', 'aria-label': `Guardar los correos de ${person.nombre}` });
    const details = el('details', { class: 'edit-mails' },
      el('summary', { text: `Cambiar los correos de ${person.nombre}` }),
      el('div', { class: 'field' },
        el('label', { for: id, text: 'Correos de acceso, separados por coma' }), input,
        el('p', { id: id + '-hint', class: 'hint', text: 'Guardar los correos no da ni quita acceso: después lo revisás abajo.' })),
      save);
    save.addEventListener('click', async () => {
      save.disabled = true;
      say(ctStatus, `Guardando los correos de ${person.nombre}…`);
      try {
        await Murci.apiPost({ action: 'accesos_guardarCorreos', personaId: person.personaId, correos: input.value });
        await load(`Se guardaron los correos de ${person.nombre}.`);
      } catch (error) { say(ctStatus, sessionHint(error)); save.disabled = false; }
    });
    container.append(details);
  }
  function render() {
    say($('ct-folder'), `Carpeta: ${data.carpeta.nombre}. ${data.carpeta.hereda ? 'Hereda accesos de la carpeta madre.' : 'No hereda accesos: lo que ves acá es todo.'}` +
      (data.otrosAccesos ? ` Además hay ${data.otrosAccesos} accesos que no son de una persona (por ejemplo, por enlace).` : ''));
    $('ct-inherit').hidden = !data.carpeta.hereda;
    const people = $('ct-people');
    people.replaceChildren();
    if (!data.personas.length) people.append(el('p', { text: 'No hay integrantes del cuerpo técnico en la base de datos.' }));
    data.personas.forEach(person => {
      const box = el('div', { class: 'person' }, el('h4', { text: person.nombre + (person.rol ? ` (${person.rol})` : '') + (person.activo ? '' : ', dado de baja') }));
      if (!person.correos.length) box.append(el('p', { class: 'state warn', text: 'No tiene correo cargado.' }));
      else box.append(el('ul', { class: 'mail-list' }, ...person.correos.map(mail => renderMail(mail, person.nombre))));
      if (person.activo) renderEditMails(person, box);
      people.append(box);
    });
    const others = $('ct-others');
    others.replaceChildren();
    if (!data.fueraDelCT.length) others.append(el('li', { text: 'Ninguna.' }));
    data.fueraDelCT.forEach(mail => others.append(renderMail({ ...mail, situacion: 'con_acceso' }, '')));
    $('ct-content').hidden = false;
  }
  async function load(message) {
    const button = $('ct-load');
    button.disabled = true;
    say(ctStatus, 'Consultando los accesos en Drive…');
    try {
      data = await Murci.apiPost({ action: 'accesos_listar' });
      render();
      const faltan = data.personas.reduce((n, p) => n + p.correos.filter(m => m.situacion === 'falta_acceso').length, 0);
      const bajas = data.personas.reduce((n, p) => n + p.correos.filter(m => m.situacion === 'quitar_por_baja').length, 0);
      say(ctStatus, `${message ? message + ' ' : ''}${data.personas.length} integrantes del cuerpo técnico. ${faltan} ${faltan === 1 ? 'correo sin acceso' : 'correos sin acceso'}, ${bajas} con baja y acceso, ${data.fueraDelCT.length} otras cuentas.`);
    } catch (error) { say(ctStatus, sessionHint(error)); }
    finally { button.disabled = false; }
  }

  // ── Revisar y aplicar ────────────────────────────────────────────
  async function review() {
    if (!pending.length) return;
    const button = $('ct-review');
    button.disabled = true;
    say(ctStatus, 'Revisando los cambios. Todavía no se aplica nada…');
    try {
      reviewed = await Murci.apiPost({ action: 'accesos_previsualizar', cambios: pending });
      const list = $('ct-review-list');
      list.replaceChildren();
      reviewed.cambios.forEach(change => {
        list.append(el('li', { class: change.aplicable ? '' : 'no', text: change.aplicable ? `Se va a hacer. ${describeChange(change)}.` : `No se va a hacer. ${describeChange(change)}. ${change.motivo}` }));
      });
      const ok = reviewed.cambios.filter(change => change.aplicable).length;
      $('ct-apply').disabled = ok === 0;
      $('ct-confirm').hidden = false;
      say(ctStatus, `${ok} de ${reviewed.cambios.length} cambios se pueden aplicar en ${reviewed.carpeta}.`);
      $('ct-confirm-title').focus();
    } catch (error) { say(ctStatus, sessionHint(error)); }
    finally { button.disabled = false; }
  }
  async function apply() {
    const key = $('ct-strong-key');
    if (!key.value) { say(ctStatus, 'Ingresá la clave de cambios de acceso.'); key.focus(); return; }
    const button = $('ct-apply');
    button.disabled = true;
    say(ctStatus, 'Aplicando los cambios en Drive…');
    try {
      const result = await Murci.apiPost({ action: 'accesos_aplicar', adminKey: key.value, cambios: pending, mensaje: $('ct-message').value });
      key.value = '';
      const done = result.cambios.filter(change => change.resultado === 'aplicado').length;
      const failed = result.cambios.filter(change => change.resultado === 'error');
      pending = [];
      renderPending();
      $('ct-confirm').hidden = true;
      await load(`Se aplicaron ${done} cambios.` + (failed.length ? ` No se pudieron ${failed.length}: ${failed.map(c => `${c.correo} (${c.motivo})`).join('; ')}.` : '') + ' Te llega un mail con el resumen.');
      $('ct-title').focus();
    } catch (error) {
      key.value = '';
      say(ctStatus, sessionHint(error));
      button.disabled = false;
      key.focus();
    }
  }

  // ── Cortar herencia ──────────────────────────────────────────────
  async function checkInherit() {
    say(ctStatus, 'Para revisar el corte de herencia necesito la clave de cambios de acceso.');
    const holder = $('ct-inherit');
    if (!$('ct-inherit-key')) {
      const id = 'ct-inherit-key';
      const input = el('input', { class: 'form-input', id, type: 'password', autocomplete: 'off', spellcheck: 'false' });
      const count = el('button', { type: 'button', class: 'secondary', text: 'Contar cuentas que se conservan' });
      const run = el('button', { type: 'button', class: 'danger', text: 'Cortar la herencia y conservar accesos' });
      run.hidden = true;
      const out = el('p', { id: 'ct-inherit-out', role: 'status', 'aria-live': 'polite' });
      holder.append(el('div', { class: 'field' }, el('label', { for: id, text: 'Clave de cambios de acceso' }), input), el('div', { class: 'actions' }, count, run), out);
      const call = async aplicar => {
        if (!input.value) { say(out, 'Ingresá la clave.'); input.focus(); return; }
        count.disabled = run.disabled = true;
        try {
          const r = await Murci.apiPost({ action: 'accesos_cortarHerencia', adminKey: input.value, aplicar });
          if (!r.hereda && !r.aplicado) { say(out, r.mensaje || 'La carpeta ya no hereda accesos.'); }
          else if (!r.aplicado) {
            say(out, `Se van a conservar ${r.conservar} accesos que hoy vienen de la carpeta madre, con el mismo permiso. El resto del contenido de la carpeta madre no cambia.`);
            run.hidden = false;
          } else {
            input.value = '';
            say(out, `Listo: la carpeta dejó de heredar y se conservaron ${r.conservar} accesos.`);
            run.hidden = true;
            await load('');
          }
        } catch (error) { say(out, sessionHint(error)); }
        finally { count.disabled = run.disabled = false; }
      };
      count.addEventListener('click', () => call(false));
      run.addEventListener('click', () => call(true));
      input.focus();
    } else {
      $('ct-inherit-key').focus();
    }
  }

  // ── Proteger datos ───────────────────────────────────────────────
  const protectStatus = $('protect-status');
  function scheduleText(r) {
    say($('protect-schedule-state'), r.programado
      ? 'Activa: los escaneos se protegen solos todas las noches.' + (r.ultimaVez ? ` Última vez: ${new Date(r.ultimaVez).toLocaleString('es-AR')}.` : '')
      : 'Apagada: la protección corre solo cuando tocás el botón.');
  }
  async function protect(aplicar) {
    const button = $(aplicar ? 'protect-run' : 'protect-count');
    button.disabled = true;
    say(protectStatus, aplicar ? 'Cerrando enlaces de los escaneos…' : 'Contando escaneos abiertos por enlace…');
    try {
      const r = await Murci.apiPost({ action: 'accesos_protegerDatos', aplicar });
      say(protectStatus, aplicar
        ? `Listo: se cerraron ${r.cerrados} enlaces de ${r.revisados} archivos revisados.` + (r.errores ? ` ${r.errores} no se pudieron cerrar (suelen ser archivos de otra cuenta).` : '')
        : `${r.abiertos} escaneos o carpetas se abren con solo tener el enlace, de ${r.revisados} archivos revisados.`);
      scheduleText(r);
    } catch (error) { say(protectStatus, sessionHint(error)); }
    finally { button.disabled = false; }
  }
  async function schedule(activar) {
    const button = $(activar ? 'protect-schedule-on' : 'protect-schedule-off');
    button.disabled = true;
    try {
      const r = await Murci.apiPost({ action: 'accesos_programarProteccion', activar });
      scheduleText(r);
      say(protectStatus, r.programado ? 'Protección automática activada.' : 'Protección automática apagada.');
    } catch (error) { say(protectStatus, sessionHint(error)); }
    finally { button.disabled = false; }
  }

  $('ct-load').addEventListener('click', () => load(''));
  $('ct-review').addEventListener('click', review);
  $('ct-apply').addEventListener('click', apply);
  $('ct-cancel').addEventListener('click', () => { $('ct-confirm').hidden = true; $('ct-strong-key').value = ''; say(ctStatus, 'No se aplicó nada.'); $('ct-pending-title').focus(); });
  $('ct-clear').addEventListener('click', () => { pending = []; reviewed = null; renderPending(); $('ct-confirm').hidden = true; say(ctStatus, 'Se vació la lista de cambios.'); $('ct-load').focus(); });
  $('ct-new-add').addEventListener('click', () => {
    const input = $('ct-new-mail');
    const mail = input.value.trim().toLowerCase();
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(mail)) { say(ctStatus, 'Revisá el correo: no parece válido.'); input.focus(); return; }
    const ya = data && [...data.personas.flatMap(p => p.correos), ...data.fueraDelCT].find(m => m.correo === mail && m.rol);
    if (ya) { say(ctStatus, `${mail} ya tiene acceso (${describeRole(ya.rol)}${ya.heredado ? ', heredado de la carpeta madre' : ''}). No hace falta darle acceso de nuevo.`); input.focus(); return; }
    addPending({ accion: 'dar', correo: mail, rol: $('ct-new-role').value });
    input.value = '';
  });
  $('ct-inherit-check').addEventListener('click', checkInherit);
  $('protect-count').addEventListener('click', () => protect(false));
  $('protect-run').addEventListener('click', () => protect(true));
  $('protect-schedule-on').addEventListener('click', () => schedule(true));
  $('protect-schedule-off').addEventListener('click', () => schedule(false));
})();
