// Isolated API contract tests: all requests and timers are mocked; no network or credentials.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '../src/userFacingError.js'), 'utf8').replace(/^export /gm, '') + '\n' + fs.readFileSync(path.join(__dirname, '../src/api.js'), 'utf8')
  .replace(/^import .*;\n/gm, '').replace(/^export /gm, '') + '\nglobalThis.testApi = api;';
const response = (status, data) => ({ok: status >= 200 && status < 300, status, json: async () => data});
const succeeded = response(200, {job:{status:'succeeded'},result:{body:{tryOn:{id:'new-result',imageUrl:'/safe-result.jpg'}}}});
function harness(steps, {requestTimeout=420000, abortAvailable=true, poll=true, queued={jobId:'test-job'},
  startTime=0, expectedPosts=1, body, accountResponse=response(200,{user:{tokens:100}}), savedTryOns=[],
  postResponse, method='POST', requestPath='/tryons/012345678901234567890123'}={}) {
  let now=startTime, timerId=0, gets=0, posts=0, accountReads=0, resultReads=0;
  const timers=new Map(), calls=[], durations=[], signals=[];
  const context=vm.createContext({
    AsyncStorage:{getItem:async()=>null}, Platform:{OS:'ios'}, NativeModules:{},
    process:{env:{EXPO_PUBLIC_API_FALLBACK_URLS:'https://fallback.example/api'}}, __DEV__:false,
    URL, FormData, AbortController:abortAvailable ? AbortController : undefined,
    Date:class extends Date {static now(){return now;}},
    setTimeout:(fn,ms)=>{const id=++timerId; timers.set(id,{fn,at:now+ms}); durations.push(ms);return id;},
    clearTimeout:id=>timers.delete(id),
    fetch:async(url,options)=>{
      calls.push({url,method:options.method||'GET',body:options.body,now});
      if((options.method||'GET')==='POST'){
        posts++;
        return typeof postResponse==='function' ? postResponse({now,posts,options}) : postResponse || response(202,queued);
      }
      if(new URL(url).pathname==='/api/auth/me'){
        accountReads++;
        return typeof accountResponse==='function' ? accountResponse({now,accountReads}) : accountResponse;
      }
      if(new URL(url).pathname==='/api/tryons'){
        resultReads++;
        return response(200,{tryOns:typeof savedTryOns==='function' ? savedTryOns({now,resultReads}) : savedTryOns});
      }
      signals.push(options.signal);
      const step=steps[Math.min(gets++,steps.length-1)];
      if(step==='network')throw new TypeError('Network request failed');
      if(step==='ios-network')throw new TypeError('fetch failed: UnexpectedException: The network connection was lost. (at ExpoModulesCore/Promise.swift:56)');
      if(step==='ios-body')return {ok:true,status:200,json:async()=>{throw new TypeError('fetch failed: UnexpectedException: The network connection was lost.');}};
      if(step==='unexpected')throw new Error('Unexpected transport state');
      if(step==='hang')return new Promise(()=>{});
      if(step==='hang-body')return {ok:true,status:200,json:()=>new Promise(()=>{})};
      return step;
    }
  });
  vm.runInContext(source,context);
  async function run(){
    let outcome;
    context.testApi(requestPath,{method,body,timeoutMs:requestTimeout,jobTimeoutMs:420000,pollJob:poll})
      .then(value=>outcome={value},error=>outcome={error});
    for(let turns=0;turns<1000&&!outcome;turns++){
      await new Promise(setImmediate);
      if(outcome)break;
      assert.ok(timers.size,'Pending request has no timeout or progress timer');
      const [id,timer]=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      timers.delete(id);now=timer.at;timer.fn();
    }
    assert.ok(outcome,'Request did not finish');
    assert.equal(timers.size,0,'Request leaked a timer');
    assert.equal(calls.filter(c=>c.method==='POST').length,expectedPosts,'Unexpected generation POST count');
    return {...outcome,calls,signals,durations,now};
  }
  return {run};
}
async function test(name,fn){await fn();console.log(`PASS ${name}`);}
(async()=>{
  await test('pending job resolves and unwraps server body',async()=>{
    const r=await harness([response(200,{job:{status:'running'}}),succeeded]).run();
    assert.equal(r.value.tryOn.id,'new-result');assert.equal(r.calls.length,3);
  });
  await test('network, 503 and 429 polls recover without repeating POST',async()=>{
    const r=await harness(['network',response(503,{error:'temporarily unavailable'}),response(429,{error:'retry later'}),succeeded]).run();
    assert.equal(r.value.tryOn.id,'new-result');assert.equal(r.calls.length,5);
  });
  await test('terminal failed job is not retried',async()=>{
    const r=await harness([response(200,{job:{status:'failed',error:'Provider failed'}}),succeeded]).run();
    assert.equal(r.error.name,'ApiError');assert.equal(r.error.code,'job_failed');assert.equal(r.calls.length,2);
  });
  await test('401 remains an immediate auth error',async()=>{
    const r=await harness([response(401,{error:'expired'}),succeeded]).run();
    assert.equal(r.error.name,'ApiError');assert.equal(r.error.status,401);assert.match(r.error.message,/session expired/);assert.equal(r.calls.length,2);
  });
  await test('404 remains terminal and is not retried',async()=>{
    const r=await harness([response(404,{error:'job not found'}),succeeded]).run();
    assert.equal(r.error.status,404);assert.equal(r.calls.length,2);
  });
  await test('hung fetch finishes exactly at overall deadline even if abort is ignored',async()=>{
    const r=await harness(['hang']).run();
    assert.equal(r.error.name,'ApiError');assert.equal(r.error.code,'job_timeout');assert.equal(r.now,420000);
    assert.ok(r.signals.every(signal=>signal&&signal.aborted));
    assert.ok(r.durations.includes(15000));assert.ok(r.durations.includes(8600),'Final poll must use remaining deadline');
  });
  await test('hung response body times out then recovers',async()=>{
    const r=await harness(['hang-body',succeeded]).run();
    assert.equal(r.value.tryOn.id,'new-result');assert.equal(r.calls.length,3);assert.ok(r.signals[0].aborted);assert.equal(r.now,17800);
  });
  await test('shorter configured request timeout bounds each poll',async()=>{
    const r=await harness(['hang',succeeded],{requestTimeout:2000}).run();
    assert.equal(r.value.tryOn.id,'new-result');assert.equal(r.now,4800);assert.ok(!r.durations.includes(15000));
  });
  await test('deadline works without AbortController support',async()=>{
    const r=await harness(['hang'],{abortAvailable:false}).run();
    assert.equal(r.error.code,'job_timeout');assert.equal(r.now,420000);
  });
  await test('unexpected poll errors become terminal ApiError',async()=>{
    const r=await harness(['unexpected',succeeded]).run();
    assert.equal(r.error.name,'ApiError');assert.equal(r.error.code,'job_poll_failed');assert.equal(r.calls.length,2);
  });
  await test('disabled polling returns queued response unchanged',async()=>{
    const r=await harness([succeeded],{poll:false}).run();
    assert.equal(r.value.jobId,'test-job');assert.equal(r.calls.length,1);
  });
  const bullJob='tryon-user-product-reuse';
  const bullQueued={queued:true,queue:'tryon',jobId:bullJob,statusUrl:`/api/jobs/tryon/${bullJob}`,statusPath:`/jobs/tryon/${bullJob}`};
  await test('production BullMQ namespace, state and nested worker result succeed',async()=>{
    const r=await harness([
      response(200,{job:{id:bullJob,queue:'tryon',state:'active',result:null}}),
      response(200,{job:{id:bullJob,queue:'tryon',state:'completed',result:{status:201,body:{tryOn:{id:'bull-result'},user:{tokens:99},reused:false}}}})
    ],{queued:bullQueued}).run();
    assert.equal(r.value.tryOn.id,'bull-result');assert.equal(r.value.user.tokens,99);
    assert.ok(r.calls.slice(1).every(c=>new URL(c.url).pathname===`/api/jobs/tryon/${bullJob}`));
  });
  await test('current Mongo job envelope returns direct result unchanged',async()=>{
    const r=await harness([response(200,{job:{status:'succeeded'},result:{tryOn:{id:'mongo-result'}}})]).run();
    assert.equal(r.value.tryOn.id,'mongo-result');assert.match(r.calls[1].url,/\/api\/jobs\/test-job$/);
  });
  await test('unified normalized result takes precedence over nested result',async()=>{
    const r=await harness([response(200,{job:{status:'succeeded',state:'completed',result:{status:201,body:{tryOn:{id:'nested'}}}},result:{status:201,body:{tryOn:{id:'top-level'}}}})],{queued:bullQueued}).run();
    assert.equal(r.value.tryOn.id,'top-level');
  });
  await test('completed worker HTTP402 remains a visible failure, not success or retry',async()=>{
    const r=await harness([response(200,{job:{state:'completed',result:{status:402,body:{message:'Not enough tokens for AI try-on'}}}})],{queued:bullQueued}).run();
    assert.equal(r.error.name,'ApiError');assert.equal(r.error.status,402);assert.equal(r.error.code,'job_failed');assert.match(r.error.message,/enough credits/);assert.equal(r.error.detail,'Not enough tokens for AI try-on');assert.equal(r.calls.length,2);
  });
  await test('completed worker HTTP401 preserves authentication handling',async()=>{
    const r=await harness([response(200,{job:{state:'completed',result:{status:401,body:{message:'User not found'}}}})],{queued:bullQueued}).run();
    assert.equal(r.error.status,401);assert.match(r.error.message,/session expired/);assert.equal(r.calls.length,2);
  });
  await test('BullMQ failedReason is preserved as terminal error detail',async()=>{
    const r=await harness([response(200,{job:{state:'failed',failedReason:'Pruna worker rejected input'}})],{queued:bullQueued}).run();
    assert.equal(r.error.code,'job_failed');assert.equal(r.error.detail,'Pruna worker rejected input');assert.equal(r.calls.length,2);
  });
  await test('cancelled and canceled jobs end immediately',async()=>{
    for(const state of ['cancelled','canceled']){
      const r=await harness([response(200,{job:{state}})],{queued:bullQueued}).run();
      assert.equal(r.error.code,'job_cancelled');assert.equal(r.calls.length,2);
    }
  });
  await test('same-origin status URL and relative API status URL normalize safely',async()=>{
    for(const statusUrl of [`https://api.lookmefy.in/api/jobs/tryon/${bullJob}`,`/api/jobs/tryon/${bullJob}`,`jobs/tryon/${bullJob}`]){
      const r=await harness([succeeded],{queued:{jobId:bullJob,statusUrl}}).run();
      assert.equal(r.value.tryOn.id,'new-result');assert.equal(new URL(r.calls[1].url).pathname,`/api/jobs/tryon/${bullJob}`);
    }
  });
  await test('invalid hints never send authorization outside matching job route',async()=>{
    for(const hint of [`https://evil.example/api/jobs/test-job`,`//evil.example/api/jobs/test-job`,`https://api.lookmefy.in.evil.example/api/jobs/test-job`,`https://other:pass@api.lookmefy.in/api/jobs/test-job`,`/api/jobs/test-job?redirect=evil`,`/api/jobs/wrong-job`,`/jobs/tryon/../test-job`,`/jobs/test-job#fragment`,`/api/jobs/unknown/test-job`,`/api/jobs/%2e%2e/test-job`]){
      const r=await harness([succeeded],{queued:{jobId:'test-job',statusPath:hint,statusUrl:hint}}).run();
      assert.equal(r.value.tryOn.id,'new-result');assert.equal(r.calls[1].url,'https://api.lookmefy.in/api/jobs/test-job');
    }
  });
  await test('missing status hints fall back to known queue or legacy route',async()=>{
    for(const queue of ['tryon','profile','unknown']){
      const r=await harness([succeeded],{queued:{jobId:'test-job',queue}}).run();
      assert.equal(new URL(r.calls[1].url).pathname,`/api/jobs/${queue==='unknown'?'':`${queue}/`}test-job`);
    }
  });
  await test('invalid job IDs are rejected before any status request',async()=>{
    for(const jobId of ['..','../auth/me','test/job','https://evil.example']){
      const r=await harness([succeeded],{queued:{jobId}}).run();
      assert.equal(r.error.code,'invalid_job_response');assert.equal(r.calls.length,1);
    }
  });
  const staleCreditFailure = response(200,{
    job:{state:'completed',finishedAt:new Date(1000).toISOString(),result:{
      status:402,body:{message:'Not enough tokens for AI try-on'}
    }}
  });
  await test('old unpaid credit rejection recovers once after checking current balance and saved result',async()=>{
    const r=await harness([staleCreditFailure,succeeded],{
      startTime:1_000_000,expectedPosts:2,body:JSON.stringify({tryOnModel:'p-image-try-on'})
    }).run();
    assert.equal(r.value.tryOn.id,'new-result');
    assert.deepEqual(r.calls.map(c=>new URL(c.url).pathname),[
      '/api/tryons/012345678901234567890123','/api/jobs/test-job','/api/auth/me',
      '/api/tryons','/api/tryons/012345678901234567890123','/api/jobs/test-job'
    ]);
    assert.deepEqual(JSON.parse(r.calls[4].body),{tryOnModel:'p-image-try-on',force:true});
  });
  await test('zero current credits preserves rejection without another generation',async()=>{
    const r=await harness([staleCreditFailure],{startTime:1_000_000,accountResponse:response(200,{user:{tokens:0}})}).run();
    assert.equal(r.error.status,402);assert.equal(r.calls.length,3);
  });
  await test('a saved image is reused without another generation charge',async()=>{
    const r=await harness([staleCreditFailure],{startTime:1_000_000,savedTryOns:[{
      id:'already-generated',productId:'012345678901234567890123',imageUrl:'/saved-image.jpg'
    }]}).run();
    assert.equal(r.value.tryOn.id,'already-generated');assert.equal(r.value.reused,true);assert.equal(r.calls.length,4);
  });
  await test('fresh rejection and missing or invalid completion time never repeat generation',async()=>{
    for(const finishedAt of [new Date(999_000).toISOString(),undefined,'invalid']){
      const r=await harness([response(200,{job:{status:'succeeded',finishedAt},result:{status:402,body:{message:'Not enough tokens for AI try-on'}}})],{startTime:1_000_000}).run();
      assert.equal(r.error.status,402);assert.equal(r.calls.length,2);
    }
  });
  await test('fresh recovery cannot loop if the backend rejects again',async()=>{
    const r=await harness([staleCreditFailure],{startTime:1_000_000,expectedPosts:2}).run();
    assert.equal(r.error.status,402);assert.equal(r.calls.length,6);
  });
  await test('explicit regeneration and malformed bodies are never retried',async()=>{
    for(const body of ['{"force":true}','{"refresh":true}','not-json','[]','null']){
      const r=await harness([staleCreditFailure],{startTime:1_000_000,body}).run();
      assert.equal(r.error.status,402);assert.equal(r.calls.length,2);
    }
  });
  await test('expired account session stops recovery before any generation',async()=>{
    const r=await harness([staleCreditFailure],{startTime:1_000_000,accountResponse:response(401,{message:'expired'})}).run();
    assert.equal(r.error.status,401);assert.equal(r.calls.length,3);
  });
  await test('old provider failure is never resubmitted',async()=>{
    const r=await harness([response(200,{job:{status:'succeeded',finishedAt:new Date(1000).toISOString()},result:{status:500,body:{message:'Provider failed'}}})],{startTime:1_000_000}).run();
    assert.equal(r.error.status,500);assert.equal(r.calls.length,2);
  });
  const iosDisconnect=()=>{throw new TypeError('fetch failed: UnexpectedException: The network connection was lost. (at ExpoModulesCore/Promise.swift:56)');};
  const recoveredImage={id:'saved-result',productId:'012345678901234567890123',imageUrl:'/saved.jpg',createdAt:new Date(1_000_500).toISOString(),updatedAt:new Date(1_000_500).toISOString()};
  await test('exact iPhone disconnect and response-body disconnect retry job status GET only',async()=>{
    const r=await harness(['ios-network','ios-body',succeeded]).run();
    assert.equal(r.value.tryOn.id,'new-result');assert.equal(r.calls.length,4);
  });
  await test('lost POST response recovers saved photo without another generation',async()=>{
    const r=await harness([],{startTime:1_000_000,postResponse:iosDisconnect,savedTryOns:[recoveredImage]}).run();
    assert.equal(r.value.tryOn.id,'saved-result');assert.equal(r.value.user.tokens,100);assert.equal(r.calls.length,3);
  });
  await test('lost POST response body also recovers the saved photo',async()=>{
    const r=await harness([],{startTime:1_000_000,postResponse:{ok:true,status:201,json:async()=>iosDisconnect()},savedTryOns:[recoveredImage]}).run();
    assert.equal(r.value.tryOn.id,'saved-result');assert.equal(r.calls.length,3);
  });
  await test('video recovery waits for the new video and never accepts the old one',async()=>{
    const r=await harness([],{startTime:1_000_000,requestPath:'/tryons/012345678901234567890123/video',postResponse:iosDisconnect,
      savedTryOns:({resultReads})=>[{...recoveredImage,videoUrl:'/video.mp4',videoGeneratedAt:new Date(resultReads===1?999_000:1_001_000).toISOString()}]}).run();
    assert.equal(r.value.tryOn.videoUrl,'/video.mp4');assert.equal(r.now,1_002_000);assert.equal(r.calls.length,4);
  });
  await test('recovery tolerates a temporary disconnect while fetching saved results',async()=>{
    const r=await harness([],{startTime:1_000_000,postResponse:iosDisconnect,
      savedTryOns:({resultReads})=>resultReads===1?iosDisconnect():[recoveredImage]}).run();
    assert.equal(r.value.tryOn.id,'saved-result');assert.equal(r.now,1_000_500);
  });
  await test('old or wrong-product images are never presented as a completed generation',async()=>{
    const r=await harness([],{startTime:1_000_000,postResponse:iosDisconnect,savedTryOns:[
      {...recoveredImage,productId:'aaaaaaaaaaaaaaaaaaaaaaaa'},
      {...recoveredImage,createdAt:new Date(500).toISOString(),updatedAt:new Date(500).toISOString()}
    ]}).run();
    assert.equal(r.error.code,'generation_unconfirmed');assert.equal(r.now,1_420_000);
  });
  await test('a video-only update cannot falsely confirm a new image',async()=>{
    const r=await harness([],{startTime:1_000_000,postResponse:iosDisconnect,savedTryOns:[
      {...recoveredImage,createdAt:new Date(500).toISOString(),videoGeneratedAt:new Date(1_000_500).toISOString()}
    ]}).run();
    assert.equal(r.error.code,'generation_unconfirmed');
  });
  await test('hung initial POST is bounded and checks its saved result afterward',async()=>{
    const r=await harness([],{startTime:1_000_000,postResponse:()=>new Promise(()=>{}),savedTryOns:[recoveredImage]}).run();
    assert.equal(r.value.tryOn.id,'saved-result');assert.equal(r.now,1_420_000);
  });
  await test('read-only requests recover on the same host after an iPhone disconnect',async()=>{
    const r=await harness([],{method:'GET',requestPath:'/auth/me',expectedPosts:0,
      accountResponse:({accountReads})=>accountReads===1?iosDisconnect():response(200,{user:{tokens:92}})}).run();
    assert.equal(r.value.user.tokens,92);assert.equal(r.calls.length,2);assert.equal(r.now,500);
  });
  await test('non-generation POST network errors are readable and never automatically repeated',async()=>{
    const r=await harness([],{requestPath:'/auth/login',postResponse:iosDisconnect}).run();
    assert.equal(r.error.code,'network_unreachable');assert.doesNotMatch(r.error.message,/Promise.swift|UnexpectedException/);assert.equal(r.calls.length,1);
  });
  await test('a failed credit refresh does not hide a recovered result',async()=>{
    const r=await harness([],{startTime:1_000_000,postResponse:iosDisconnect,savedTryOns:[recoveredImage],accountResponse:iosDisconnect}).run();
    assert.equal(r.value.tryOn.id,'saved-result');assert.equal(r.value.user,undefined);
  });
})();
