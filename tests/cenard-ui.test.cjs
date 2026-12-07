const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('@playwright/test');

test('desde Concentraciones descarga la nómina con selección, orden y fechas de alojamiento', async () => {
  const browser = await chromium.launch({headless:true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_EXECUTABLE} : {})
  });
  const root = path.resolve(__dirname,'..');
  const origin = 'https://ct.test', base='/HerramientasCTMurcielagas/';
  const people = [
    {persona_id:'A',Nombre:'Arquera',Apellido:'Una',Tipo_Integrante:'Arquera',DNI:'20123456',Provincia:'Córdoba'},
    {persona_id:'B',Nombre:'Campo',Apellido:'Dos',Tipo_Integrante:'Jugadora',DNI:'20123457',Provincia:'Córdoba'},
    {persona_id:'C',Nombre:'Técnico',Apellido:'Tres',Tipo_Integrante:'Cuerpo técnico',DNI:'20123458',Provincia:'Buenos Aires'},
    {persona_id:'D',Nombre:'Campo',Apellido:'Cuatro',Tipo_Integrante:'Jugadora',DNI:'20123459',Provincia:'Córdoba'}
  ];
  try{
    const page = await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});
    page.setDefaultTimeout(6000);
    await page.addInitScript(()=>localStorage.setItem('murcielapp.adminSession.v1','a'.repeat(64)));
    const calls=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    let missing=true;
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin===origin && u.pathname.startsWith(base)){
        let file=u.pathname.slice(base.length);
        if(file==='concentraciones/')file+='index.html';
        if(!/^((concentraciones|assets)\/[a-z0-9_.-]+)$/i.test(file))return route.fulfill({status:404});
        const p=path.join(root,file);
        return fs.existsSync(p)?route.fulfill({path:p}):route.fulfill({status:404});
      }
      if(!u.hostname.endsWith('.workers.dev'))return route.abort();
      const arg=route.request().postDataJSON(), {action, personaId}=arg;
      calls.push({action,personaId,auth:arg.adminToken==='a'.repeat(64)});
      if(action==='site_getPlantel')return route.fulfill({json:{ok:true,plantel:people}});
      if(action==='concentraciones_getConcentraciones')return route.fulfill({json:{ok:true,data:[{
        id:'test',nombre:'Diciembre de prueba',fecha_inicio:'2026-12-07',fecha_fin:'2026-12-11',convocadas_json:'["B","A"]'
      }]}});
      if(action==='base_getFicha')return route.fulfill({json:{ok:true,data:{...people.find(x=>x.persona_id===personaId),Fecha_Nac:personaId==='B'&&missing?'':'2000-06-17'}}});
      return route.fulfill({json:{ok:true,data:[]}});
    });
    await page.goto(origin+base+'concentraciones/');
    await page.getByRole('button',{name:'Abrir',exact:true}).click();
    await page.getByRole('button',{name:'Nómina de alojamiento CeNARD',exact:true}).click();
    assert.match(await page.locator('#cenardPeople').innerText(),/1\. Una, Arquera[\s\S]*2\. Dos, Campo[\s\S]*3\. Tres, Técnico/);
    assert.equal(await page.locator('#cenardIn').inputValue(),'');
    await page.getByLabel('Ingreso al alojamiento').fill('2026-12-08');
    await page.getByLabel('Egreso del alojamiento').fill('2026-12-11');
    await page.getByRole('button',{name:'Descargar Excel'}).click();
    await page.getByText(/Completá estos datos en Base de datos: Dos, Campo/).waitFor();
    assert.equal(calls.filter(x=>x.action==='base_getFicha').every(x=>x.auth),true);
    missing=false;
    await page.getByRole('checkbox',{name:'Incluir a Tres, Técnico'}).uncheck();
    await page.getByLabel('Agregar a alguien del plantel solo al alojamiento').selectOption('D');
    await page.getByRole('button',{name:'Agregar',exact:true}).click();
    const download=page.waitForEvent('download');
    await page.getByRole('button',{name:'Descargar Excel'}).click();
    const file=await download;
    assert.equal(file.suggestedFilename(),'Nomina_CeNARD_2026-12-08_al_2026-12-11.xlsx');
    const bytes=fs.readFileSync(await file.path());
    assert.equal(bytes.readUInt32LE(0),0x04034b50);
    assert.ok(bytes.includes(Buffer.from('Una, Arquera')));
    assert.ok(bytes.includes(Buffer.from('Cuatro, Campo')));
    assert.ok(!bytes.includes(Buffer.from('Tres, Técnico')));
    assert.equal(calls.filter(x=>x.action==='base_getFicha'&&x.personaId==='C').length,1);
    assert.equal(calls.some(x=>x.action==='concentraciones_editarConcentracion'),false);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
