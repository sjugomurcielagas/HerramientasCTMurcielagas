'use strict';

const Cenard = (() => {
  const capacity = 22;
  const day = 86400000;
  const epoch = Date.UTC(1899, 11, 30);
  const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const text = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  const esc = value => text(value).replace(/[&<>]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;' })[c]);

  function dateParts(input) {
    let value = text(input);
    if (/^\d{5}(?:\.0+)?$/.test(value)) value = new Date(epoch + Number(value) * day).toISOString().slice(0, 10);
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
    const local = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(value);
    if (!iso && !local) return null;
    const [y,m,d] = (iso ? iso.slice(1) : [local[3],local[2],local[1]]).map(Number);
    const ms = Date.UTC(y, m - 1, d);
    const date = new Date(ms);
    return y >= 1900 && y <= 2100 && date.getUTCFullYear() === y && date.getUTCMonth() + 1 === m && date.getUTCDate() === d ? {y,m,d,ms} : null;
  }

  function isKeeper(person) {
    return /\barquer[ao]s?\b/.test(fold([person.Tipo_Integrante, person.tipoIntegrante, person.Rol, person.rol, person.Puesto, person.Posicion, person['Posición']].join(' ')));
  }

  function ordered(people) {
    const players = people.filter(p => p.player);
    const keepers = players.filter(p => p.keeper);
    const field = players.filter(p => !p.keeper);
    const arrangement = [];
    while (keepers.length && field.length >= 3) arrangement.push(keepers.shift(), ...field.splice(0, 3));
    return [...arrangement, ...keepers, ...field, ...people.filter(p => !p.player)];
  }

  function groupingIssue(people) {
    const players = people.filter(p => p.player);
    for (let i = 0; i < players.length; i += 4) {
      const group = players.slice(i, i + 4);
      if (!group[0].keeper || group.slice(1).some(p => p.keeper)) return true;
    }
    return false;
  }

  function rowData(person, ficha) {
    const value = (...v) => v.map(text).find(Boolean) || '';
    const dni = value(ficha?.DNI, ficha?.dni, person.dni).replace(/[.\s]/g, '');
    const birth = value(ficha?.Fecha_Nac, ficha?.FechaNac, ficha?.['Fecha de Nacimiento'], ficha?.fecha_nac, ficha?.fechaNacimiento, ficha?.fecha_nacimiento);
    const provincia = value(ficha?.Provincia, ficha?.provincia, person.provincia);
    const fields = [];
    if (!person.name) fields.push('nombre');
    if (!/^\d{7,8}$/.test(dni)) fields.push('DNI');
    const date = dateParts(birth);
    if (!date || date.ms > Date.now()) fields.push('fecha de nacimiento');
    if (!provincia) fields.push('provincia');
    if (fields.length) throw new Error(fields.join(', '));
    return { name:person.name, dni, birth:(date.ms - epoch) / day, provincia };
  }

  function worksheet(xml, rows, ingreso, egreso) {
    const from = dateParts(ingreso), to = dateParts(egreso);
    if (!from || !to || to.ms < from.ms) throw new Error('Revisá las fechas de ingreso y egreso del alojamiento.');
    if (!rows.length || rows.length > capacity) throw new Error('El modelo admite entre 1 y ' + capacity + ' personas.');
    const values = { L8: rows.length, D10:from.d, F10:from.m, G10:from.y % 100, K10:to.d, L10:to.m, M10:to.y % 100 };
    rows.forEach((r,i) => {
      if (!r.name || !/^\d{7,8}$/.test(r.dni) || !Number.isInteger(r.birth) || !r.provincia) throw new Error('Faltan datos en la fila ' + (i + 1) + '.');
      const n = i + 13;
      values['A'+n] = i+1;
      values['B'+n] = r.name;
      values['I'+n] = r.birth;
      values['J'+n] = Number(r.dni);
      values['K'+n] = r.provincia;
    });
    const pending = new Set(Object.keys(values));
    const result = xml.replace(/<c\b([^>]*\br="([A-Z]+\d+)"[^>]*?)(?:\/>|><\/c>)/g, (match,attrs,key) => {
      if (!pending.delete(key)) return match;
      const value = values[key];
      return typeof value === 'number' ? '<c'+attrs+'><v>'+value+'</v></c>' : '<c'+attrs+' t="inlineStr"><is><t>'+esc(value)+'</t></is></c>';
    });
    if (pending.size) throw new Error('El modelo de CeNARD no coincide con las celdas esperadas.');
    return result;
  }

  const crcTable = Uint32Array.from({length:256}, (_,i) => {
    let n=i;
    for(let b=0;b<8;b++) n=(n>>>1)^((n&1)?0xedb88320:0);
    return n;
  });
  function crc32(data) {
    let crc=0xffffffff;
    for(const b of data) crc=(crc>>>8)^crcTable[(crc^b)&255];
    return (crc^0xffffffff)>>>0;
  }
  function makeZip(entries) {
    const utf = new TextEncoder(), parts=[], central=[];
    let offset=0, directorySize=0;
    for (const [path, val] of entries) {
      const name=utf.encode(path), data=typeof val==='string'?utf.encode(val):val, crc=crc32(data);
      const h=new Uint8Array(30+name.length), d=new DataView(h.buffer);
      d.setUint32(0,0x04034b50,true); d.setUint16(4,20,true); d.setUint16(12,33,true);
      d.setUint32(14,crc,true); d.setUint32(18,data.length,true); d.setUint32(22,data.length,true); d.setUint16(26,name.length,true);
      h.set(name,30);
      const c=new Uint8Array(46+name.length), cd=new DataView(c.buffer);
      cd.setUint32(0,0x02014b50,true); cd.setUint16(4,20,true); cd.setUint16(6,20,true); cd.setUint16(14,33,true);
      cd.setUint32(16,crc,true); cd.setUint32(20,data.length,true); cd.setUint32(24,data.length,true); cd.setUint16(28,name.length,true);
      cd.setUint32(42,offset,true); c.set(name,46);
      parts.push(h,data); central.push(c); offset+=h.length+data.length; directorySize+=c.length;
    }
    const end=new Uint8Array(22), e=new DataView(end.buffer);
    e.setUint32(0,0x06054b50,true); e.setUint16(8,central.length,true); e.setUint16(10,central.length,true);
    e.setUint32(12,directorySize,true); e.setUint32(16,offset,true);
    return new Blob([...parts,...central,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }

  function workbook(template, rows, from, to) {
    const key='xl/worksheets/sheet1.xml';
    const content={...template.xml, [key]:worksheet(template.xml[key],rows,from,to)};
    return makeZip([...Object.entries(content),['xl/media/image1.jpg',Uint8Array.from(atob(template.logo), c=>c.charCodeAt(0))]]);
  }
  return { capacity, dateParts, isKeeper, ordered, groupingIssue, rowData, worksheet, workbook };
})();

if (typeof module !== 'undefined') module.exports = Cenard;
