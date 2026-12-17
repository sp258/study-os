const assert=require('node:assert/strict');
const test=require('node:test');
const assessment=require('../word-assessment.js');
const {POLICY,classifyWord,diagnoseWord,localDate,metricsForDate}=assessment;

const word=(overrides={})=>({id:'word-1',word:'apple',meaning:'苹果',created_at:'2026-10-01T12:00:00Z',stage:0,reviews:0,last_grade:null,...overrides});
const manual=state=>({word_id:'word-1',manual_state:state,updated_at:'2026-10-10T00:00:00Z'});
const attempt=(index,overrides={})=>({id:`attempt-${index}`,word_id:'word-1',type:index%2?'en_to_zh':'zh_to_en',correct:true,used_hint:false,response_ms:1000,hesitated:false,confused_word_id:null,created_at:`2026-10-12T12:${String(index).padStart(2,'0')}:00Z`,...overrides});
const attempts=(count,overrides={})=>Array.from({length:count},(_,index)=>attempt(index,overrides));
const state=(rows,seed)=>classifyWord(word(),rows,seed?manual(seed):null);

test('the policy module exposes its pure policy functions',()=>{
  assert.equal(typeof POLICY,'object');
  for(const name of ['classifyWord','diagnoseWord','localDate','metricsForDate'])assert.equal(typeof assessment[name],'function',name);
});

test('unknown words need two clean passes to become fuzzy',()=>{
  assert.equal(state([]),'unknown');
  assert.equal(state(attempts(1)),'unknown');
  assert.equal(state(attempts(2)),'fuzzy');
});

test('fuzzy words need four clean passes including both free-answer directions',()=>{
  assert.equal(state(attempts(3),'fuzzy'),'fuzzy');
  assert.equal(state(attempts(4),'fuzzy'),'known');
  assert.equal(state(attempts(8,{type:'en_to_zh'}),'fuzzy'),'fuzzy');
  assert.equal(state(attempts(8,{type:'zh_to_en'}),'fuzzy'),'fuzzy');
  assert.equal(state(attempts(8,{type:'choice'}),'fuzzy'),'fuzzy');
});

test('mastery requires eight clean passes, three in each direction and two local dates',()=>{
  const twoDates=attempts(8).map((row,index)=>({...row,created_at:`2026-10-${index<4?'11':'12'}T12:${String(index).padStart(2,'0')}:00Z`}));
  assert.equal(state(twoDates.slice(0,7),'known'),'known');
  assert.equal(state(twoDates,'known'),'mastered');
  assert.equal(state(attempts(12),'known'),'known','one local day cannot establish mastery');
  const insufficientDirection=twoDates.map((row,index)=>({...row,type:index<2?'zh_to_en':'en_to_zh'}));
  assert.equal(state(insufficientDirection,'known'),'known','two recall successes do not meet the three-pass gate');
});

test('each promotion starts a new clean counter',()=>{
  assert.equal(state(attempts(5)),'fuzzy','the two passes used for fuzzy cannot also count toward known');
  assert.equal(state(attempts(6)),'known');
  const twoDates=attempts(13).map((row,index)=>({...row,created_at:`2026-10-${index<7?'11':'12'}T12:${String(index).padStart(2,'0')}:00Z`}));
  assert.equal(state(twoDates),'known','two and four earlier passes cannot also establish mastery');
  assert.equal(state([...twoDates,attempt(13,{created_at:'2026-10-12T12:13:00Z'})]),'mastered');
});

test('two consecutive errors downgrade exactly one level and reset the failure counter',()=>{
  const wrong=attempts(2,{correct:false});
  for(const [before,after] of [['mastered','known'],['known','fuzzy'],['fuzzy','unknown'],['unknown','unknown']]){
    assert.equal(state(wrong.slice(0,1),before),before);
    assert.equal(state(wrong,before),after);
  }
  assert.equal(state(attempts(3,{correct:false}),'mastered'),'known','the third error starts a new pair');
  assert.equal(state(attempts(4,{correct:false}),'mastered'),'fuzzy');
});

test('an intervening clean answer interrupts consecutive errors',()=>{
  const rows=[attempt(0,{correct:false}),attempt(1),attempt(2,{correct:false})];
  assert.equal(state(rows,'known'),'known');
});

test('a downgrade clears clean evidence collected at the former level',()=>{
  const rows=[...attempts(3),attempt(3,{correct:false}),attempt(4,{correct:false}),attempt(5),attempt(6),attempt(7)];
  assert.equal(state(rows,'known'),'fuzzy');
  assert.equal(state([...rows,attempt(8)],'known'),'known');
});

test('hints, hesitation and responses of at least 8000ms are not clean successes',()=>{
  for(const condition of [{used_hint:true},{hesitated:true},{response_ms:8000},{response_ms:12000}]){
    assert.equal(state(attempts(8,condition)),'unknown',JSON.stringify(condition));
    assert.equal(state([attempt(0),attempt(1,condition)]),'unknown',JSON.stringify(condition));
  }
  assert.equal(state(attempts(2,{response_ms:7999})),'fuzzy');
});

test('two soft failures downgrade known or mastered words by one level',()=>{
  for(const condition of [{used_hint:true},{hesitated:true},{response_ms:8000}]){
    assert.equal(state(attempts(1,condition),'known'),'known');
    assert.equal(state(attempts(2,condition),'known'),'fuzzy');
    assert.equal(state(attempts(2,condition),'mastered'),'known');
    assert.equal(state(attempts(2,condition),'fuzzy'),'fuzzy');
  }
});

test('manual state seeds take effect at their cutoff and ignore earlier evidence',()=>{
  const seed=manual('fuzzy');
  const old=attempts(8).map((row,index)=>({...row,created_at:`2026-10-09T12:${String(index).padStart(2,'0')}:00Z`}));
  assert.equal(classifyWord(word(),old,seed),'fuzzy');
  assert.equal(classifyWord(word(),[...old,...attempts(3)],seed),'fuzzy');
  assert.equal(classifyWord(word(),[...old,...attempts(4)],seed),'known');
  assert.equal(classifyWord(word({last_grade:'know',reviews:12,stage:99}),[],manual('unknown')),'unknown');
});

test('legacy grades seed conservative states and stage never manufactures mastery',()=>{
  for(const reviews of [3,4,99])assert.equal(classifyWord(word({last_grade:'know',reviews,stage:99}),[]),'known');
  for(const reviews of [0,1,2])assert.equal(classifyWord(word({last_grade:'know',reviews,stage:99}),[]),'fuzzy');
  assert.equal(classifyWord(word({last_grade:'fuzzy',reviews:99,stage:99}),[]),'fuzzy');
  for(const last_grade of ['no',null,undefined,'unexpected'])assert.equal(classifyWord(word({last_grade,reviews:99,stage:99}),[]),'unknown');
  assert.equal(classifyWord(word({stage:99,reviews:99}),[]),'unknown');
});

test('classification is chronological and leaves source attempts unchanged',()=>{
  const rows=[attempt(0),attempt(1),attempt(2,{correct:false}),attempt(3,{correct:false})];
  const reversed=rows.slice().reverse(),snapshot=JSON.stringify(reversed);
  assert.equal(state(rows),'unknown');
  assert.equal(state(reversed),'unknown');
  assert.equal(JSON.stringify(reversed),snapshot);
});

test('diagnosis distinguishes stable mastery, recognition and weak active recall',()=>{
  const stable=diagnoseWord(word(),attempts(6),manual('mastered'));
  assert.equal(stable.code,'stable_mastery');
  assert.equal(stable.state,'mastered');
  assert.equal(diagnoseWord(word(),attempts(4,{type:'choice'})).code,'recognition_only');
  const recall=[attempt(0,{type:'en_to_zh'}),attempt(1,{type:'en_to_zh'}),attempt(2,{type:'zh_to_en',correct:false}),attempt(3,{type:'zh_to_en',correct:false})];
  assert.equal(diagnoseWord(word(),recall).code,'active_recall_weak');
});

test('diagnosis thresholds require enough recent clean or recognition evidence',()=>{
  const threeClean=attempts(6).map((row,index)=>({...row,type:['en_to_zh','en_to_zh','zh_to_en','zh_to_en','en_to_zh','zh_to_en'][index],correct:index%2===1}));
  const insufficientStable=diagnoseWord(word(),threeClean,manual('mastered'));
  assert.equal(insufficientStable.state,'mastered');
  assert.equal(insufficientStable.code,'fuzzy');
  const fourClean=attempts(6).map((row,index)=>({...row,correct:index!==0&&index!==3}));
  assert.equal(diagnoseWord(word(),fourClean,manual('mastered')).code,'stable_mastery');
  const choice=attempts(4,{type:'choice'}).map((row,index)=>({...row,correct:index!==0}));
  assert.equal(diagnoseWord(word(),choice).code,'recognition_only','75% recognition is sufficient');
  assert.equal(diagnoseWord(word(),[attempt(0,{type:'choice'})]).code,'fuzzy','one choice answer cannot establish recognition-only confidence');
});

test('repeated confusion has priority and older confusion outside the latest six does not',()=>{
  const confused=[attempt(0,{type:'choice',correct:false,confused_word_id:'pear'}),attempt(1,{type:'choice',correct:false,confused_word_id:'pear'})];
  assert.equal(diagnoseWord(word(),confused,manual('mastered')).code,'confusion');
  const wrongChoices=[attempt(0,{type:'choice',correct:false,confused_word_id:'pear'}),attempt(1,{type:'choice',correct:false,confused_word_id:'orange'})];
  assert.equal(diagnoseWord(word(),wrongChoices).code,'confusion');
  const recentClean=Array.from({length:6},(_,index)=>attempt(index+2));
  const laterSeed={...manual('mastered'),updated_at:'2026-10-12T12:01:30Z'};
  assert.equal(diagnoseWord(word(),[...confused,...recentClean],laterSeed).code,'stable_mastery');
});

test('fuzzy and unknown diagnoses reflect free recall and soft failures',()=>{
  assert.equal(diagnoseWord(word(),[]).code,'unknown');
  assert.equal(diagnoseWord(word(),[],manual('fuzzy')).code,'fuzzy');
  assert.equal(diagnoseWord(word(),[attempt(0)]).code,'fuzzy');
  for(const condition of [{used_hint:true},{hesitated:true},{response_ms:8000}])assert.equal(diagnoseWord(word(),[attempt(0,condition)]).code,'fuzzy');
});

test('diagnostic statistics include exact type totals and readable recommendations',()=>{
  const rows=[attempt(0,{type:'en_to_zh',response_ms:2000}),attempt(1,{type:'en_to_zh',correct:false,response_ms:4000}),attempt(2,{type:'zh_to_en',response_ms:6000}),attempt(3,{type:'choice',correct:false,response_ms:8000})];
  const result=diagnoseWord(word(),rows);
  assert.deepEqual(result.enToZh,{correct:1,total:2,ratio:.5});
  assert.deepEqual(result.zhToEn,{correct:1,total:1,ratio:1});
  assert.deepEqual(result.choice,{correct:0,total:1,ratio:0});
  assert.equal(result.averageSeconds,5);
  assert.equal(result.attempts,4);
  assert.equal(typeof result.label,'string');
  assert.ok(result.label.length);
  assert.equal(typeof result.recommendation,'string');
  assert.ok(result.recommendation.length);
});

test('local dates follow the local calendar across a UTC midnight',()=>{
  assert.equal(localDate(new Date(2026,9,12,23,30)),'2026-10-12');
  const previous=process.env.TZ;
  try{process.env.TZ='America/Los_Angeles';assert.equal(localDate('2026-10-12T00:30:00Z'),'2026-10-11')}
  finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous}
});

test('daily completion counts unique persisted words from any assessment type and result',()=>{
  const words=[word({id:'new-1',created_at:'2026-10-12T08:00:00Z'}),word({id:'new-2',created_at:'2026-10-12T09:00:00Z'}),word({id:'old-1'}),word({id:'old-2'}),word({id:'future',created_at:'2026-10-13T09:00:00Z'})];
  const rows=[attempt(0,{word_id:'new-1',correct:false,type:'choice'}),attempt(1,{word_id:'new-1'}),attempt(2,{word_id:'old-1',correct:false}),attempt(3,{word_id:'old-1'}),attempt(4,{word_id:'future'}),attempt(5,{word_id:'old-2',created_at:'2026-10-11T12:05:00Z'})];
  const result=metricsForDate(words,rows,'2026-10-12');
  assert.equal(result.ready,true);
  assert.equal(result.totalNew,2);
  assert.equal(result.completedNew,1);
  assert.equal(result.remainingNew,1);
  assert.equal(result.completedOld,1);
  assert.equal(result.uniqueTested,3);
  assert.equal(Object.values(result.buckets).reduce((sum,count)=>sum+count,0),words.length);
  assert.equal(metricsForDate(words,rows,'2026-10-12',[],false).ready,false);
});

test('historical completion buckets use current classification from later evidence',()=>{
  const rows=attempts(4).map((row,index)=>({...row,created_at:index===0?'2026-10-11T12:00:00Z':row.created_at}));
  const result=metricsForDate([word()],rows,'2026-10-11',[manual('fuzzy')]);
  assert.equal(result.completedOld,1);
  assert.equal(result.uniqueTested,1);
  assert.equal(result.buckets.known,1);
  assert.equal(result.examinedBuckets.known,1);
  assert.equal(result.examinedBuckets.fuzzy,0);
});
