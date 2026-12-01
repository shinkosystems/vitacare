const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

async function capturarPrints() {
  const assetsDir = path.join(__dirname, 'assets');
  if (!fs.existsSync(assetsDir)) fs.mkdirSync(assetsDir, { recursive: true });

  console.log('🚀 Iniciando navegador Chrome nativo...');
  const browser = await puppeteer.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: 'new',
    defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();

  console.log('🌐 Navegando para https://shinkosos.com.br/vitacare/ ...');
  await page.goto('https://shinkosos.com.br/vitacare/', { waitUntil: 'networkidle2', timeout: 30000 });

  console.log('🔑 Realizando login com peboorba@gmail.com...');
  await page.waitForSelector('#login-email', { timeout: 10000 });
  await page.type('#login-email', 'peboorba@gmail.com');
  await page.type('#login-senha', '10Doverd3*');
  
  await Promise.all([
    page.click('#login-submit-btn'),
    page.waitForSelector('#app-view', { timeout: 15000 })
  ]);

  console.log('✅ Login efetuado com sucesso!');
  await new Promise(r => setTimeout(r, 2500));

  // 1. Print da Central Multiatendente WhatsApp (com conversa aberta)
  console.log('📸 1. Capturando Central Multiatendente WhatsApp...');
  try {
    const cardConversa = await page.waitForSelector('#conversas-lista > div', { timeout: 5000 });
    if (cardConversa) {
      await cardConversa.click();
      await new Promise(r => setTimeout(r, 2000));
    }
  } catch (e) {
    console.log('Aviso ao clicar em conversa:', e.message);
  }
  
  const print1Path = path.join(assetsDir, 'print_chat_multiatendente.jpg');
  await page.screenshot({ path: print1Path, type: 'jpeg', quality: 90 });
  console.log('Salvo:', print1Path);

  // 2. Print de Empresas & Clientes
  console.log('📸 2. Capturando Empresas & Clientes...');
  await page.click('#nav-btn-clientes');
  await new Promise(r => setTimeout(r, 2000));
  const print2Path = path.join(assetsDir, 'print_empresas_clientes.jpg');
  await page.screenshot({ path: print2Path, type: 'jpeg', quality: 90 });
  console.log('Salvo:', print2Path);

  // 3. Print do Kanban de Demandas
  console.log('📸 3. Capturando Demandas (Kanban)...');
  await page.click('#nav-btn-kanban');
  await new Promise(r => setTimeout(r, 2000));
  const print3Path = path.join(assetsDir, 'print_demandas_kanban.jpg');
  await page.screenshot({ path: print3Path, type: 'jpeg', quality: 90 });
  console.log('Salvo:', print3Path);

  // 4. Print do Modal WhatsApp (3 Filas)
  console.log('📸 4. Capturando WhatsApp (3 Filas)...');
  await page.click('#nav-btn-waha');
  await new Promise(r => setTimeout(r, 2000));
  const print4Path = path.join(assetsDir, 'print_waha_sessoes.jpg');
  await page.screenshot({ path: print4Path, type: 'jpeg', quality: 90 });
  console.log('Salvo:', print4Path);

  await browser.close();
  console.log('🎉 Todas as 4 capturas foram concluídas com sucesso autenticado!');
}

capturarPrints().catch(err => {
  console.error('❌ Erro na captura de prints:', err);
  process.exit(1);
});
