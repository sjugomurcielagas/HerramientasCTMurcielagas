const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const C = require('../concentraciones/cenard.js');
const model = require('../concentraciones/cenard-modelo.json');

test('cuatro arqueras encabezan los grupos de jugadoras y luego sigue el cuerpo técnico', () => {
  const field = Array.from({length:12},(_,i)=>({player:true,name:'Campo '+i}));
  const keepers = Array.from({length:4},(_,i)=>({player:true,keeper:true,name:'Arquera '+i}));
  const staff = Array.from({length:4},(_,i)=>({player:false,name:'CT '+i}));
  const order = C.ordered([...staff,...field,...keepers]);
  assert.deepEqual([0,4,8,12].map(i=>order[i].name),keepers.map(p=>p.name));
  assert.deepEqual(order.slice(16),staff);
  assert.equal(C.groupingIssue(order),false);
  assert.equal(C.groupingIssue(field),true);
  assert.equal(C.isKeeper({Tipo_Integrante:'Jugadora','Posición':'Arquera'}),true);
});

test('valida los datos y las fechas sin devolver un Excel incompleto', () => {
  const person={name:'Prueba & Datos <',dni:'20.123.456',provincia:'Córdoba'};
  assert.throws(()=>C.rowData(person,{Fecha_Nac:'31/02/2000'}),/fecha de nacimiento/);
  assert.throws(()=>C.rowData({...person,dni:'OCR?'},{Fecha_Nac:'2000-02-29'}),/DNI/);
  const row=C.rowData(person,{Fecha_Nac:'29/02/2000'});
  const sheet=model.xml['xl/worksheets/sheet1.xml'];
  assert.throws(()=>C.worksheet(sheet,[row],'2027-02-04','2027-02-03'),/fechas/);
  assert.throws(()=>C.worksheet(sheet,Array(23).fill(row),'2027-02-03','2027-02-04'),/22 personas/);
  const result=C.worksheet(sheet,[row],'2027-02-03','2027-02-04');
  assert.match(result,/<c r="B13"[^>]*><is><t>Prueba &amp; Datos &lt;<\/t>/);
  assert.match(result,/<c r="J13"[^>]*><v>20123456<\/v>/);
  assert.match(result,/<mergeCells count="51">/);
  assert.match(result,/<drawing /);
});

test('el modelo publicable no contiene fichas ni metadatos de la nómina privada',async()=>{
  const source=model.xml['xl/worksheets/sheet1.xml'];
  assert.equal((source.match(/<is>/g)||[]).length,22);
  assert.doesNotMatch(source,/<v>/);
  const paths=Object.keys(model.xml);
  assert.equal(paths.some(p=>/metadata|core|sharedStrings/.test(p)),false);
  assert.ok(fs.readFileSync(path.join(__dirname,'../concentraciones/index.html'),'utf8').includes('cenard-modelo.json'));
  const zip=Buffer.from(await C.workbook(model,[{name:'De Prueba',dni:'20123456',birth:40000,provincia:'Córdoba'}],'2027-02-03','2027-02-04').arrayBuffer());
  assert.equal(zip.readUInt32LE(0),0x04034b50);
  assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
});
