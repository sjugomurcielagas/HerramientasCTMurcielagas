/**
 * Accesos.js — Gestión de accesos del cuerpo técnico a Drive.
 *
 * El panel "Gestión" lista al CT de la planilla base, compara sus correos con
 * los permisos de la carpeta administrada y permite dar, quitar o cambiar el
 * rol de un acceso. Leer y revisar usa la sesión del CT; aplicar cambios exige
 * además MURCIELAPP_ADMIN_KEY en cada pedido.
 *
 * Configuración (Script Properties, nunca en el código):
 *   ACCESOS_CARPETA_ID   carpeta administrada. Si falta, la carpeta madre de
 *                        CONFIG.DRIVE_RAIZ_ID ("Base de Datos").
 *   ACCESOS_PROTEGIDOS   correos que el panel nunca quita, separados por coma.
 *
 * Requiere el servicio avanzado de Drive (v3) habilitado en appsscript.json.
 */

var ACCESOS_COLUMNA_ = 'Correos_Acceso';
var ACCESOS_LOG_SHEET_ = 'Accesos_Log';
var ACCESOS_LOG_HEADERS_ = ['Fecha', 'Correo', 'Accion', 'Rol', 'Carpeta', 'Resultado', 'Detalle'];
var ACCESOS_ROLES_ = { lector: 'reader', editor: 'writer' };
var ACCESOS_EMAIL_RE_ = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]+$/;

function accesos_normEmail_(value) {
  return String(value || '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .trim()
    .toLowerCase();
}

function accesos_esEmail_(value) {
  return ACCESOS_EMAIL_RE_.test(accesos_normEmail_(value));
}

function accesos_splitEmails_(value) {
  return String(value || '')
    .split(/[,;\s]+/)
    .map(accesos_normEmail_)
    .filter(function(email) { return email; });
}

function accesos_rolPanel_(driveRole) {
  if (driveRole === 'owner') return 'dueño';
  if (driveRole === 'writer' || driveRole === 'organizer' || driveRole === 'fileOrganizer') return 'editor';
  if (driveRole === 'reader' || driveRole === 'commenter') return 'lector';
  return String(driveRole || '');
}

function accesos_props_() {
  return PropertiesService.getScriptProperties();
}

function accesos_protegidos_() {
  var lista = accesos_splitEmails_(accesos_props_().getProperty('ACCESOS_PROTEGIDOS') || '');
  try {
    var efectivo = accesos_normEmail_(Session.getEffectiveUser().getEmail());
    if (efectivo && lista.indexOf(efectivo) === -1) lista.push(efectivo);
  } catch (e) { /* sin sesión: solo la lista configurada */ }
  return lista;
}

function accesos_carpetaId_() {
  var configurada = String(accesos_props_().getProperty('ACCESOS_CARPETA_ID') || '').trim();
  if (configurada) return configurada;
  var raiz = Drive.Files.get(CONFIG.DRIVE_RAIZ_ID, { fields: 'parents', supportsAllDrives: true });
  if (!raiz || !raiz.parents || !raiz.parents.length) throw new Error('No se encontró la carpeta administrada.');
  return raiz.parents[0];
}

function accesos_carpeta_(folderId) {
  return Drive.Files.get(folderId, {
    fields: 'id,name,parents,inheritedPermissionsDisabled,owners(emailAddress)',
    supportsAllDrives: true
  });
}

function accesos_permisos_(fileId) {
  var out = [];
  var pageToken;
  do {
    var resp = Drive.Permissions.list(fileId, {
      fields: 'nextPageToken,permissions(id,type,role,emailAddress,displayName)',
      supportsAllDrives: true,
      pageToken: pageToken
    });
    (resp.permissions || []).forEach(function(p) { out.push(p); });
    pageToken = resp.nextPageToken;
  } while (pageToken);
  return out;
}

/**
 * Estado de la carpeta: permisos por correo, marcando los heredados de la
 * carpeta madre mientras la herencia siga activa.
 */
function accesos_estadoCarpeta_() {
  var folderId = accesos_carpetaId_();
  var carpeta = accesos_carpeta_(folderId);
  var hereda = carpeta.inheritedPermissionsDisabled !== true;
  var madre = {};
  if (hereda && carpeta.parents && carpeta.parents.length) {
    try {
      accesos_permisos_(carpeta.parents[0]).forEach(function(p) {
        if (p.type === 'user' && p.emailAddress) madre[accesos_normEmail_(p.emailAddress)] = p.role;
      });
    } catch (e) { /* sin acceso a la madre: no se marca herencia */ }
  }
  var porCorreo = {};
  var otros = [];
  accesos_permisos_(folderId).forEach(function(p) {
    if (p.type !== 'user' || !p.emailAddress) {
      otros.push({ tipo: p.type, rol: accesos_rolPanel_(p.role) });
      return;
    }
    var email = accesos_normEmail_(p.emailAddress);
    porCorreo[email] = {
      permisoId: p.id,
      driveRole: p.role,
      rol: accesos_rolPanel_(p.role),
      heredado: hereda && Object.prototype.hasOwnProperty.call(madre, email),
      dueño: p.role === 'owner'
    };
  });
  return { folderId: folderId, nombre: carpeta.name, hereda: hereda, porCorreo: porCorreo, otros: otros };
}

function accesos_personaActiva_(r) {
  if (/^no$/i.test(String(r.Activo || '').trim())) return false;
  if (/inact|baja/i.test(String(r.Estado_Plantel || ''))) return false;
  if (/baja/i.test(String(r.Estado_Convocatoria || ''))) return false;
  return true;
}

function accesos_ct_() {
  return getAllRows_().filter(function(r) { return _esCuerpoTecnicoPersona_(r); }).map(function(r) {
    var correos = accesos_splitEmails_(r[ACCESOS_COLUMNA_]);
    if (!correos.length) correos = accesos_splitEmails_(r.Email);
    var nombre = [r.Apellido, r.Nombre].filter(function(v) { return String(v || '').trim(); }).join(', ');
    return {
      personaId: String(r[PERSONA_ID_COLUMN] || ''),
      nombre: nombre || String(r.Nombre || ''),
      rol: String(r.Rol || r.Tipo_Integrante || '').trim(),
      activo: accesos_personaActiva_(r),
      correos: correos
    };
  });
}

/** Lista para el panel. Lectura: alcanza con la sesión del CT. */
function accesos_listar() {
  var estado = accesos_estadoCarpeta_();
  var protegidos = accesos_protegidos_();
  var usados = {};
  var personas = accesos_ct_().map(function(persona) {
    var correos = persona.correos.map(function(email) {
      usados[email] = true;
      var permiso = estado.porCorreo[email];
      var situacion;
      if (permiso && persona.activo) situacion = 'con_acceso';
      else if (permiso && !persona.activo) situacion = 'quitar_por_baja';
      else if (persona.activo) situacion = 'falta_acceso';
      else situacion = 'sin_acceso';
      return {
        correo: email,
        situacion: situacion,
        rol: permiso ? permiso.rol : '',
        heredado: !!(permiso && permiso.heredado),
        protegido: protegidos.indexOf(email) !== -1 || !!(permiso && permiso.dueño)
      };
    });
    return { personaId: persona.personaId, nombre: persona.nombre, rol: persona.rol, activo: persona.activo, correos: correos };
  }).filter(function(p) {
    return p.activo || p.correos.some(function(c) { return c.situacion === 'quitar_por_baja'; });
  });
  var fueraDelCT = Object.keys(estado.porCorreo).filter(function(email) { return !usados[email]; }).map(function(email) {
    var permiso = estado.porCorreo[email];
    return {
      correo: email,
      rol: permiso.rol,
      heredado: permiso.heredado,
      protegido: protegidos.indexOf(email) !== -1 || permiso.dueño
    };
  });
  return {
    carpeta: { nombre: estado.nombre, hereda: estado.hereda },
    personas: personas,
    fueraDelCT: fueraDelCT,
    otrosAccesos: estado.otros.length
  };
}

/**
 * Revisa una lista de cambios sin tocar nada.
 * cambios: [{ accion: 'dar'|'quitar'|'cambiar_rol', correo, rol: 'lector'|'editor' }]
 */
function accesos_plan_(cambios, estado, protegidos) {
  if (!Array.isArray(cambios) || !cambios.length) throw new Error('No hay cambios para revisar.');
  if (cambios.length > 30) throw new Error('Revisá como máximo 30 cambios por vez.');
  var vistos = {};
  return cambios.map(function(c) {
    var accion = String(c && c.accion || '');
    var email = accesos_normEmail_(c && c.correo);
    var rol = String(c && c.rol || 'lector').toLowerCase();
    var item = { accion: accion, correo: email, rol: rol, aplicable: false, motivo: '' };
    var permiso = estado.porCorreo[email];
    if (['dar', 'quitar', 'cambiar_rol'].indexOf(accion) === -1) { item.motivo = 'Acción desconocida.'; return item; }
    if (!accesos_esEmail_(email)) { item.motivo = 'El correo no es válido.'; return item; }
    if (vistos[email]) { item.motivo = 'Ese correo aparece dos veces en la revisión.'; return item; }
    vistos[email] = true;
    if (accion !== 'quitar' && !ACCESOS_ROLES_[rol]) { item.motivo = 'El rol tiene que ser lector o editor.'; return item; }
    if (accion !== 'dar' && (protegidos.indexOf(email) !== -1 || (permiso && permiso.dueño))) {
      item.motivo = 'Es una cuenta protegida: el panel no la cambia.'; return item;
    }
    if (accion === 'dar') {
      if (permiso && permiso.rol === rol) { item.motivo = 'Ya tiene ese acceso.'; return item; }
      if (permiso) { item.motivo = 'Ya tiene acceso como ' + permiso.rol + '. Usá cambiar rol.'; return item; }
    } else {
      if (!permiso) { item.motivo = 'No tiene acceso a la carpeta.'; return item; }
      if (permiso.heredado) { item.motivo = 'El acceso viene de la carpeta madre. Se puede cambiar cuando la carpeta deje de heredar.'; return item; }
      if (accion === 'cambiar_rol' && permiso.rol === rol) { item.motivo = 'Ya tiene ese rol.'; return item; }
      item.permisoId = permiso.permisoId;
    }
    item.aplicable = true;
    return item;
  });
}

function accesos_publicItem_(item) {
  return { accion: item.accion, correo: item.correo, rol: item.rol, aplicable: item.aplicable, motivo: item.motivo, resultado: item.resultado || '' };
}

function accesos_previsualizar(payload) {
  var estado = accesos_estadoCarpeta_();
  var plan = accesos_plan_(payload && payload.cambios, estado, accesos_protegidos_());
  return { carpeta: estado.nombre, cambios: plan.map(accesos_publicItem_) };
}

function accesos_logSheet_() {
  var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  var sheet = ss.getSheetByName(ACCESOS_LOG_SHEET_);
  if (!sheet) {
    sheet = ss.insertSheet(ACCESOS_LOG_SHEET_);
    sheet.appendRow(ACCESOS_LOG_HEADERS_);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** Aplica los cambios. Exige MURCIELAPP_ADMIN_KEY en el mismo pedido. */
function accesos_aplicar(payload) {
  murcielapp_admin_({ adminKey: payload && payload.adminKey });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Hay otro cambio de accesos en curso. Probá de nuevo en un minuto.');
  try {
    var estado = accesos_estadoCarpeta_();
    var plan = accesos_plan_(payload.cambios, estado, accesos_protegidos_());
    var log = accesos_logSheet_();
    var aviso = String(payload.mensaje || '').slice(0, 500) ||
      'Te sumamos a la carpeta de documentos del cuerpo técnico de Las Murciélagas.';
    plan.forEach(function(item) {
      if (!item.aplicable) { item.resultado = 'sin cambios'; return; }
      try {
        if (item.accion === 'dar') {
          Drive.Permissions.create(
            { type: 'user', role: ACCESOS_ROLES_[item.rol], emailAddress: item.correo },
            estado.folderId,
            { sendNotificationEmail: true, emailMessage: aviso, supportsAllDrives: true }
          );
        } else if (item.accion === 'quitar') {
          Drive.Permissions.remove(estado.folderId, item.permisoId, { supportsAllDrives: true });
        } else {
          Drive.Permissions.update({ role: ACCESOS_ROLES_[item.rol] }, estado.folderId, item.permisoId, { supportsAllDrives: true });
        }
        item.resultado = 'aplicado';
      } catch (e) {
        item.resultado = 'error';
        item.motivo = e && e.message ? e.message : String(e);
      }
      log.appendRow([new Date(), item.correo, item.accion, item.accion === 'quitar' ? '' : item.rol, estado.nombre, item.resultado, item.motivo || '']);
    });
    accesos_avisarDueño_(estado.nombre, plan);
    return { carpeta: estado.nombre, cambios: plan.map(accesos_publicItem_) };
  } finally {
    lock.releaseLock();
  }
}

function accesos_avisarDueño_(carpeta, plan, lineasExtra) {
  var hechos = plan.filter(function(item) { return item.resultado === 'aplicado' || item.resultado === 'error'; });
  if (!hechos.length && !(lineasExtra && lineasExtra.length)) return;
  try {
    var destino = Session.getEffectiveUser().getEmail();
    if (!destino) return;
    var textos = { dar: 'Se dio acceso', quitar: 'Se quitó el acceso', cambiar_rol: 'Se cambió el rol' };
    var lineas = hechos.map(function(item) {
      var base = textos[item.accion] + ' a ' + item.correo + (item.accion === 'quitar' ? '' : ' (' + item.rol + ')');
      return item.resultado === 'error' ? base + ': no se pudo, ' + item.motivo : base + '.';
    }).concat(lineasExtra || []);
    MailApp.sendEmail({
      to: destino,
      subject: 'Cambios de acceso en ' + carpeta,
      body: 'Desde el panel de Gestión se aplicaron estos cambios en la carpeta ' + carpeta + ':\n\n' + lineas.join('\n') +
        '\n\nSi no los hiciste vos, cambiá la clave administrativa y revisá la hoja Accesos_Log.'
    });
  } catch (e) { /* el registro en la hoja ya quedó */ }
}

/**
 * Guarda los correos de acceso de una persona del CT. No cambia permisos:
 * el acceso se da o se quita aparte, con la clave administrativa.
 */
function accesos_guardarCorreos(payload) {
  var personaId = String(payload && payload.personaId || '').trim();
  if (!personaId) throw new Error('Falta la persona.');
  var correos = accesos_splitEmails_(Array.isArray(payload.correos) ? payload.correos.join(',') : payload.correos);
  var invalidos = correos.filter(function(email) { return !accesos_esEmail_(email); });
  if (invalidos.length) throw new Error('Revisá estos correos: ' + invalidos.join(', '));
  if (correos.length > 5) throw new Error('Cargá como máximo 5 correos por persona.');
  var persona = accesos_ct_().filter(function(p) { return p.personaId === personaId; })[0];
  if (!persona) throw new Error('Esa persona no figura en el cuerpo técnico.');
  guardarCambios(personaId, (function() { var c = {}; c[ACCESOS_COLUMNA_] = correos.join(', '); return c; })(), 'Panel de accesos');
  return { personaId: personaId, correos: correos };
}

/**
 * Corta la herencia de la carpeta madre conservando a quienes hoy tienen
 * acceso. Primero da acceso directo con el mismo rol a cada cuenta heredada,
 * después desactiva la herencia y verifica. Con aplicar=false solo cuenta.
 * Exige MURCIELAPP_ADMIN_KEY.
 */
function accesos_cortarHerencia(payload) {
  murcielapp_admin_({ adminKey: payload && payload.adminKey });
  var estado = accesos_estadoCarpeta_();
  if (!estado.hereda) return { carpeta: estado.nombre, hereda: false, mensaje: 'La carpeta ya no hereda accesos.' };
  var heredados = Object.keys(estado.porCorreo).filter(function(email) {
    var p = estado.porCorreo[email];
    return p.heredado && !p.dueño;
  });
  if (payload.aplicar !== true) {
    return { carpeta: estado.nombre, hereda: true, conservar: heredados.length, aplicado: false };
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Hay otro cambio de accesos en curso. Probá de nuevo en un minuto.');
  try {
    var log = accesos_logSheet_();
    heredados.forEach(function(email) {
      var p = estado.porCorreo[email];
      Drive.Permissions.create(
        { type: 'user', role: p.driveRole, emailAddress: email },
        estado.folderId,
        { sendNotificationEmail: false, supportsAllDrives: true }
      );
    });
    Drive.Files.update({ inheritedPermissionsDisabled: true }, estado.folderId, null, { supportsAllDrives: true });
    var despues = accesos_estadoCarpeta_();
    var perdidos = heredados.filter(function(email) { return !despues.porCorreo[email]; });
    perdidos.forEach(function(email) {
      Drive.Permissions.create(
        { type: 'user', role: estado.porCorreo[email].driveRole, emailAddress: email },
        estado.folderId,
        { sendNotificationEmail: false, supportsAllDrives: true }
      );
    });
    log.appendRow([new Date(), '', 'cortar_herencia', '', estado.nombre, 'aplicado',
      'Se conservaron ' + heredados.length + ' accesos' + (perdidos.length ? '; ' + perdidos.length + ' se volvieron a dar' : '')]);
    accesos_avisarDueño_(estado.nombre, [], ['La carpeta dejó de heredar accesos de la carpeta madre. Se conservaron ' + heredados.length + ' accesos con su mismo rol.']);
    return { carpeta: estado.nombre, hereda: false, conservar: heredados.length, reintentados: perdidos.length, aplicado: true };
  } finally {
    lock.releaseLock();
  }
}

// ── PROTEGER DATOS ────────────────────────────────────────────────────────────
// Cierra el acceso por enlace de los escaneos (DNI, aptos, pasaportes, CUD,
// antidoping, TUE, IBSA). Las fotos quedan como están porque la app las
// muestra con la miniatura de Drive, y los documentos generados se manejan
// aparte. Quien tiene acceso con su cuenta sigue viendo todo.

var PROTEGER_SALTEAR_ = ['01_Fotos', 'Documentos Generados'];

function proteger_recorrer_(folder, resumen, ruta) {
  var files = folder.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    resumen.revisados++;
    if (/^FOTO_/i.test(file.getName())) continue;
    var acceso;
    try { acceso = file.getSharingAccess(); } catch (e) { resumen.errores++; continue; }
    if (acceso === DriveApp.Access.PRIVATE) continue;
    if (resumen.aplicar) {
      try { file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); resumen.cerrados++; }
      catch (e) { resumen.errores++; }
    } else {
      resumen.abiertos++;
    }
  }
  var subs = folder.getFolders();
  while (subs.hasNext()) {
    var sub = subs.next();
    if (ruta === '' && PROTEGER_SALTEAR_.indexOf(sub.getName()) !== -1) continue;
    try {
      if (sub.getSharingAccess() !== DriveApp.Access.PRIVATE) {
        if (resumen.aplicar) { sub.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); resumen.cerrados++; }
        else resumen.abiertos++;
      }
    } catch (e) { resumen.errores++; }
    proteger_recorrer_(sub, resumen, ruta + '/' + sub.getName());
  }
}

/** aplicar=false solo cuenta; aplicar=true cierra los enlaces. Alcanza la sesión del CT. */
function accesos_protegerDatos(payload) {
  var aplicar = !!(payload && payload.aplicar === true);
  var resumen = { aplicar: aplicar, revisados: 0, abiertos: 0, cerrados: 0, errores: 0 };
  proteger_recorrer_(DriveApp.getFolderById(CONFIG.DRIVE_RAIZ_ID), resumen, '');
  if (aplicar) {
    accesos_props_().setProperty('PROTEGER_ULTIMA_VEZ', new Date().toISOString());
    if (resumen.cerrados || resumen.errores) {
      accesos_logSheet_().appendRow([new Date(), '', 'proteger_datos', '', 'Documentos digitalizados', 'aplicado',
        'Enlaces cerrados: ' + resumen.cerrados + '; errores: ' + resumen.errores]);
    }
  }
  return {
    revisados: resumen.revisados,
    abiertos: resumen.abiertos,
    cerrados: resumen.cerrados,
    errores: resumen.errores,
    ultimaVez: accesos_props_().getProperty('PROTEGER_ULTIMA_VEZ') || '',
    programado: accesos_proteccionProgramada_()
  };
}

/** Lo corre el disparador diario. */
function accesos_protegerDatosProgramado() {
  accesos_protegerDatos({ aplicar: true });
}

function accesos_proteccionProgramada_() {
  return ScriptApp.getProjectTriggers().some(function(t) {
    return t.getHandlerFunction() === 'accesos_protegerDatosProgramado';
  });
}

/** activar=true crea el disparador diario (madrugada); activar=false lo quita. */
function accesos_programarProteccion(payload) {
  var activar = !!(payload && payload.activar === true);
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'accesos_protegerDatosProgramado') ScriptApp.deleteTrigger(t);
  });
  if (activar) {
    ScriptApp.newTrigger('accesos_protegerDatosProgramado').timeBased().everyDays(1).atHour(4)
      .inTimezone('America/Argentina/Buenos_Aires').create();
  }
  return { programado: accesos_proteccionProgramada_() };
}
