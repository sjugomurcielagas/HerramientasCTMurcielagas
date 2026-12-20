const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

// Datos 100% ficticios.
const ADMIN_KEY = 'k'.repeat(40);

function setup({ hereda = true } = {}) {
  const properties = new Map([['MURCIELAPP_ADMIN_KEY', ADMIN_KEY], ['ACCESOS_PROTEGIDOS', 'segunda@ejemplo.org']]);
  const calls = [];
  const mails = [];
  const logRows = [];
  const saved = [];
  const folder = { id: 'CARPETA', name: 'Base de Datos', parents: ['MADRE'], inheritedPermissionsDisabled: !hereda };
  const perms = {
    CARPETA: [
      { id: 'p0', type: 'user', role: 'owner', emailAddress: 'duenio@ejemplo.org' },
      { id: 'p1', type: 'user', role: 'writer', emailAddress: 'heredada@ejemplo.org' },
      { id: 'p2', type: 'user', role: 'writer', emailAddress: 'directa@ejemplo.org' },
      { id: 'p3', type: 'user', role: 'reader', emailAddress: 'sobra@ejemplo.org' },
      { id: 'p4', type: 'user', role: 'writer', emailAddress: 'segunda@ejemplo.org' },
    ],
    MADRE: [
      { id: 'm0', type: 'user', role: 'owner', emailAddress: 'otra@ejemplo.org' },
      { id: 'p1', type: 'user', role: 'writer', emailAddress: 'heredada@ejemplo.org' },
    ],
  };
  const rows = [
    { Persona_ID: 'C1', Apellido: 'Uno', Nombre: 'Ce', Tipo_Integrante: 'Cuerpo técnico', Rol: 'DT', Email: 'directa@ejemplo.org', Activo: 'SI' },
    { Persona_ID: 'C2', Apellido: 'Dos', Nombre: 'Ce', Tipo_Integrante: 'Cuerpo técnico', Rol: 'PF', Email: 'x@ejemplo.org', Correos_Acceso: 'nueva@ejemplo.org, heredada@ejemplo.org', Activo: 'SI' },
    { Persona_ID: 'C3', Apellido: 'Tres', Nombre: 'Ce', Tipo_Integrante: 'Cuerpo técnico', Rol: 'Kine', Email: 'sobra@ejemplo.org', Activo: 'NO' },
    { Persona_ID: 'J1', Apellido: 'Jug', Nombre: 'Ana', Tipo_Integrante: 'Jugadora', Email: 'jugadora@ejemplo.org', Activo: 'SI' },
  ];
  const Drive = {
    Files: {
      get: (id) => (id === 'RAIZ' ? { parents: ['CARPETA'] } : { ...folder }),
      update: (body, id) => { calls.push(['files.update', id, body]); Object.assign(folder, body); },
    },
    Permissions: {
      list: (id) => ({ permissions: perms[id] || [] }),
      create: (body, id, opts) => { calls.push(['create', id, body.emailAddress, body.role, opts.sendNotificationEmail]); perms[id].push({ id: 'n' + calls.length, type: 'user', role: body.role, emailAddress: body.emailAddress }); },
      remove: (id, permId) => { calls.push(['remove', id, permId]); perms[id] = perms[id].filter(p => p.id !== permId); },
      update: (body, id, permId) => { calls.push(['update', id, permId, body.role]); },
    },
  };
  const context = vm.createContext({
    CONFIG: { SPREADSHEET_ID: 'fake', DRIVE_RAIZ_ID: 'RAIZ' },
    PERSONA_ID_COLUMN: 'Persona_ID',
    Drive,
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => properties.get(k) || null, setProperty: (k, v) => properties.set(k, v) }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'duenio@ejemplo.org' }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    MailApp: { sendEmail: m => mails.push(m) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => ({ appendRow: r => logRows.push(r) }) }) },
    getAllRows_: () => rows,
    _esCuerpoTecnicoPersona_: r => /t[eé]cnico/i.test(r.Tipo_Integrante || ''),
    guardarCambios: (id, cambios) => saved.push([id, cambios]),
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_, value) => [...crypto.createHash('sha256').update(value).digest()].map(x => (x > 127 ? x - 256 : x)),
      getUuid: () => crypto.randomUUID(),
    },
  });
  for (const file of ['MurcielApp.js', 'Accesos.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gas', 'base-deporte', file), 'utf8'), context);
  }
  return { context, calls, mails, logRows, saved, perms, folder };
}

const plain = v => JSON.parse(JSON.stringify(v));

test('lista al CT, marca herencia, bajas y cuentas fuera del CT', () => {
  const { context } = setup();
  const r = plain(context.accesos_listar());
  assert.equal(r.carpeta.nombre, 'Base de Datos');
  assert.equal(r.carpeta.hereda, true);
  assert.deepEqual(r.personas.map(p => p.personaId), ['C1', 'C2', 'C3']);
  const c2 = r.personas.find(p => p.personaId === 'C2');
  assert.deepEqual(c2.correos.map(c => [c.correo, c.situacion, c.heredado]), [
    ['nueva@ejemplo.org', 'falta_acceso', false],
    ['heredada@ejemplo.org', 'con_acceso', true],
  ]);
  assert.equal(r.personas.find(p => p.personaId === 'C3').correos[0].situacion, 'quitar_por_baja');
  const fuera = Object.fromEntries(r.fueraDelCT.map(c => [c.correo, c.protegido]));
  assert.deepEqual(fuera, { 'duenio@ejemplo.org': true, 'segunda@ejemplo.org': true });
  assert.ok(!JSON.stringify(r).includes('jugadora@ejemplo.org'));
});

test('la revisión no toca nada y explica lo que no se puede', () => {
  const { context, calls } = setup();
  const r = plain(context.accesos_previsualizar({ cambios: [
    { accion: 'dar', correo: 'Nueva@Ejemplo.org ', rol: 'lector' },
    { accion: 'quitar', correo: 'heredada@ejemplo.org' },
    { accion: 'quitar', correo: 'duenio@ejemplo.org' },
    { accion: 'quitar', correo: 'segunda@ejemplo.org' },
    { accion: 'dar', correo: 'no-es-correo', rol: 'lector' },
    { accion: 'cambiar_rol', correo: 'directa@ejemplo.org', rol: 'lector' },
  ] }));
  assert.deepEqual(r.cambios.map(c => c.aplicable), [true, false, false, false, false, true]);
  assert.match(r.cambios[1].motivo, /carpeta madre/);
  assert.match(r.cambios[2].motivo, /protegida/);
  assert.match(r.cambios[3].motivo, /protegida/);
  assert.equal(calls.length, 0);
});

test('aplicar exige la clave administrativa, no alcanza la sesión del CT', () => {
  const { context, calls } = setup();
  const cambios = [{ accion: 'dar', correo: 'nueva@ejemplo.org', rol: 'lector' }];
  assert.throws(() => context.accesos_aplicar({ adminToken: 'a'.repeat(64), cambios }), /administrativ/);
  assert.throws(() => context.accesos_aplicar({ adminKey: 'incorrecta', cambios }), /administrativ/);
  assert.equal(calls.length, 0);
});

test('aplicar da, quita y cambia rol, registra y avisa al dueño', () => {
  const { context, calls, mails, logRows } = setup();
  const r = plain(context.accesos_aplicar({ adminKey: ADMIN_KEY, cambios: [
    { accion: 'dar', correo: 'nueva@ejemplo.org', rol: 'lector' },
    { accion: 'quitar', correo: 'sobra@ejemplo.org' },
    { accion: 'cambiar_rol', correo: 'directa@ejemplo.org', rol: 'lector' },
    { accion: 'quitar', correo: 'duenio@ejemplo.org' },
  ] }));
  assert.deepEqual(r.cambios.map(c => c.resultado), ['aplicado', 'aplicado', 'aplicado', 'sin cambios']);
  assert.deepEqual(plain(calls), [
    ['create', 'CARPETA', 'nueva@ejemplo.org', 'reader', true],
    ['remove', 'CARPETA', 'p3'],
    ['update', 'CARPETA', 'p2', 'reader'],
  ]);
  assert.equal(logRows.length, 3);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'duenio@ejemplo.org');
});

test('guardar correos valida y no cambia permisos', () => {
  const { context, saved, calls } = setup();
  assert.throws(() => context.accesos_guardarCorreos({ personaId: 'C1', correos: 'mal correo' }), /Revisá/);
  assert.throws(() => context.accesos_guardarCorreos({ personaId: 'J1', correos: 'a@ejemplo.org' }), /cuerpo técnico/);
  context.accesos_guardarCorreos({ personaId: 'C1', correos: ['A@Ejemplo.org', 'b@ejemplo.org'] });
  assert.deepEqual(plain(saved), [['C1', { Correos_Acceso: 'a@ejemplo.org, b@ejemplo.org' }]]);
  assert.equal(calls.length, 0);
});

test('cortar herencia: primero cuenta, después conserva a todos con acceso directo', () => {
  const { context, calls, folder } = setup();
  assert.throws(() => context.accesos_cortarHerencia({ aplicar: true }), /administrativ/);
  const vista = plain(context.accesos_cortarHerencia({ adminKey: ADMIN_KEY }));
  assert.deepEqual(vista, { carpeta: 'Base de Datos', hereda: true, conservar: 1, aplicado: false });
  assert.equal(calls.length, 0);
  const r = plain(context.accesos_cortarHerencia({ adminKey: ADMIN_KEY, aplicar: true }));
  assert.equal(r.aplicado, true);
  assert.deepEqual(plain(calls)[0], ['create', 'CARPETA', 'heredada@ejemplo.org', 'writer', false]);
  assert.deepEqual(plain(calls)[1], ['files.update', 'CARPETA', { inheritedPermissionsDisabled: true }]);
  assert.equal(folder.inheritedPermissionsDisabled, true);
});

test('proteger datos: cuenta, después cierra escaneos y saltea fotos y generados', () => {
  const { context } = setup();
  const Access = { PRIVATE: 'PRIVATE', ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' };
  const mkFile = (name, access) => ({ name, access, getName() { return this.name; }, getSharingAccess() { return this.access; }, setSharing(a) { this.access = a; } });
  const iter = list => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
  const mkFolder = (name, files, folders = [], access = 'PRIVATE') => ({ name, access, getName() { return name; }, getFiles: () => iter(files), getFolders: () => iter(folders), getSharingAccess() { return this.access; }, setSharing(a) { this.access = a; } });
  const dni = mkFile('DNI_X_Y.pdf', 'ANYONE_WITH_LINK');
  const viejo = mkFile('APTO_MEDICO_X.pdf', 'ANYONE_WITH_LINK');
  const foto = mkFile('FOTO_X.jpg', 'ANYONE_WITH_LINK');
  const generado = mkFile('Licencia.docx', 'ANYONE_WITH_LINK');
  const hist = mkFolder('HISTORICO', [viejo], [], 'ANYONE_WITH_LINK');
  const raiz = mkFolder('Documentos', [], [
    mkFolder('01b_DNI', [dni]), mkFolder('02_Aptos_Medicos', [], [hist]),
    mkFolder('01_Fotos', [foto]), mkFolder('Documentos Generados', [generado]),
  ]);
  context.DriveApp = { Access, Permission: { NONE: 'NONE', VIEW: 'VIEW' }, getFolderById: () => raiz };
  context.ScriptApp = { getProjectTriggers: () => [] };
  const vista = plain(context.accesos_protegerDatos({}));
  assert.equal(vista.abiertos, 3);
  assert.equal(dni.access, 'ANYONE_WITH_LINK');
  const r = plain(context.accesos_protegerDatos({ aplicar: true }));
  assert.equal(r.cerrados, 3);
  assert.deepEqual([dni.access, viejo.access, hist.access], ['PRIVATE', 'PRIVATE', 'PRIVATE']);
  assert.equal(foto.access, 'ANYONE_WITH_LINK');
  assert.equal(generado.access, 'ANYONE_WITH_LINK');
});
