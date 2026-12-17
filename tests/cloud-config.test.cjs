const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const configSource = source.slice(source.indexOf('function cloudConfig('), source.indexOf('function connect('));
const startupSource = source.slice(source.indexOf('function startCloud('), source.indexOf('\nstartCloud();'));
function harness(deployed, stored, sdk = true) {
  const nodes = {}, connections = [];
  const storage = new Map([['study-os-cloud', stored]]);
  const context = {
    window: {STUDY_OS_CONFIG:deployed, supabase:sdk},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    location:{reload(){}}, $:id=>nodes[id] ??= {},
    setHidden(id,hidden){ (nodes[id] ??= {}).hidden=hidden},
    connect(...args){connections.push(args)}
  };
  vm.runInNewContext(configSource + startupSource + 'startCloud()',context);
  return {nodes,connections,storage,context};
}
const valid = {url:'https://fixture.supabase.co',key:'sb_publishable_mockclientonly'};
test('unconfigured installation waits for a public client configuration',()=>{
  const {nodes,connections,storage,context}=harness({},'broken');
  assert.equal(nodes.cloudSetup.hidden,false);
  for(const key of ['sb_secret_dummy','service_role','eyJ.fake.jwt','']){
    context.$('setupUrl').value=valid.url;
    context.$('setupKey').value=key;
    nodes.cloudSave.onclick();
    assert.match(nodes.setupMessage.textContent,/公开密钥/);
    assert.equal(storage.get('study-os-cloud'),'broken');
  }
  context.$('setupKey').value=valid.key;
  nodes.cloudSave.onclick();
  assert.deepEqual(JSON.parse(storage.get('study-os-cloud')),valid);
  assert.deepEqual(connections,[]);
});
test('startup selects the deployment or the saved project, and handles offline SDK',()=>{
  assert.deepEqual(harness(valid).connections,[[valid.url,valid.key]]);
  assert.deepEqual(harness({},JSON.stringify(valid)).connections,[[valid.url,valid.key]]);
  assert.match(harness(valid,null,false).nodes.setupMessage.textContent,/网络/);
  for(const url of ['http://fixture.supabase.co','https://fixture.supabase.co.example.org','https://a@fixture.supabase.co']){
    assert.deepEqual(harness({...valid,url}).connections,[]);
  }
});
