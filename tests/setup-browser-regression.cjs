const assert = require('node:assert/strict');
const path = require('node:path');
const {readFile} = require('node:fs/promises');
const {chromium} = require('playwright');

async function main(){
  const root = path.resolve(__dirname,'..');
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    const unexpected=[];
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.hostname==='cdn.jsdelivr.net') return route.fulfill({contentType:'application/javascript',body:''});
      if(u.origin!=='https://study.example'){unexpected.push(u.hostname);return route.abort()}
      const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
      if(name.includes('/') || name.includes('..')) return route.fulfill({status:404,body:''});
      const type={'.html':'text/html','.css':'text/css','.js':'application/javascript'}[path.extname(name)];
      if(!type) return route.fulfill({status:404,body:''});
      return route.fulfill({contentType:type,body:await readFile(path.join(root,name))});
    });
    await page.addInitScript(()=>{
      window.authCalls=[];
      window.supabase={createClient(){return {auth:{
        getSession:async()=>({data:{session:null}}),onAuthStateChange(){},
        signUp:async()=>{window.authCalls.push('signup');return {error:null}},
        signInWithPassword:async()=>{window.authCalls.push('login');throw Error('offline')}
      }}}};
    });
    await page.goto('https://study.example/');
    assert.equal(await page.locator('#authBox').isVisible(),false);
    await page.locator('#setupUrl').fill('https://fixture.supabase.co');
    await page.locator('#setupKey').fill('sb_secret_example');
    await page.locator('#cloudSave').click();
    assert.match(await page.locator('#setupMessage').textContent(),/公开密钥/);
    await page.locator('#setupKey').fill('sb_publishable_mockclientonly');
    await page.locator('#cloudSave').click();
    await page.locator('#authBox').waitFor();
    await page.locator('[data-auth="signup"]').click();
    await page.locator('#email').fill('learner@example.test');
    await page.locator('#password').fill('dummy-fixture');
    await page.locator('#authSubmit').click();
    assert.match(await page.locator('#authMsg').textContent(),/注册成功/);
    await page.locator('[data-auth="login"]').click();
    await page.locator('#authSubmit').click();
    assert.match(await page.locator('#authMsg').textContent(),/连接失败/);
    assert.deepEqual(await page.evaluate(()=>window.authCalls),['signup','login']);
    await page.locator('#changeCloud').click();
    await page.locator('#cloudSetup').waitFor();
    assert.deepEqual(unexpected,[]);
    console.log('PASS first-run setup, rejected secret, persistence, registration, failed login and project change');
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
