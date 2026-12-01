const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const parser = require('../node_modules/@babel/parser');
const traverse = require('../node_modules/@babel/traverse').default;

const source = fs.readFileSync(path.join(__dirname, '../src/userFacingError.js'), 'utf8').replace(/^export /gm, '');
const context = vm.createContext({});
vm.runInContext(source + '\nglobalThis.formatError = userFacingError;', context);
const format = context.formatError;
const canary = 'DO_NOT_SHOW_CANARY';
const rawMessages = [
  `fetch failed: UnexpectedException: The network connection was lost. (at ExpoModulesCore/Promise.swift:56) ${canary}`,
  `TypeError: Cannot read properties of undefined\n at generate (App.js:5328:7) ${canary}`,
  `HTTP 500 ERR_INTERNAL ${canary}`,
  `FAL_KEY=secret_${canary} PRUNA_API_KEY missing in server .env`,
  `MongoServerError E11000 duplicate key fitlook.users ${canary}`,
  `Redis ECONNREFUSED 127.0.0.1:6379 ${canary}`,
  `https://private.example/result?token=${canary}`,
  `{"error":"provider_exception","requestId":"${canary}"}`,
  `<html><body>502 Bad Gateway ${canary}</body></html>`,
  `SKErrorDomain Code=2 failed purchase transaction ${canary}`,
  `Not enough tokens for AI try-on; requestId=${canary}`,
  `Unsupported file image/jpeg; /private/uploads/${canary}.jpg`,
  `Could not load profile photo: ${canary}`,
  `Some completely unknown failure ${canary}`
];
let checks = 0;
for (const status of [0, 400, 401, 402, 403, 404, 408, 409, 413, 415, 422, 429, 500, 503]) {
  for (const message of rawMessages) {
    const output = format({ message, detail: message, status, code: `E_${canary}` });
    assert.equal(typeof output, 'string');
    assert.ok(output.length > 0 && output.length < 180);
    assert.doesNotMatch(output, /DO_NOT_SHOW_CANARY|\.swift|\.js:\d|https?:|<html|HTTP \d|E11000|ECONNREFUSED|\.env|API_KEY|SKErrorDomain|requestId/);
    checks++;
  }
}
assert.match(format({ status: 401 }), /log in again/);
assert.match(format({ status: 401, path: '/auth/login' }), /mobile number and password/);
assert.match(format({ status: 402 }), /credits/);
assert.match(format({ code: 'generation_unconfirmed' }), /Generation History/);
assert.match(format({ code: 'network_unreachable' }), /internet connection/);
assert.match(format({ status: 429 }), /wait a moment/);
assert.match(format('Photo sharing was cancelled. No AI request was sent.'), /No AI request was sent/);
assert.match(format('Order confirmation is pending. Check My Orders before trying again.'), /My Orders/);
assert.match(format({ status: 400, detail: 'Verify your phone number first.' }), /Verify your phone number first/);
for (const value of [undefined, null, {}, { message: { stack: canary } }, new Error(canary)]) {
  assert.equal(format(value), 'Something went wrong. Please try again.');
}
for (const message of rawMessages) {
  assert.equal(format(format(message)), format(message), 'A second UI boundary changed approved copy');
}

// Guard the actual UI entry points, including cached errors and crash fallback.
const mobile = fs.readFileSync(path.join(__dirname, '../App.js'), 'utf8');
const web = fs.readFileSync(path.join(__dirname, '../../src/App.jsx'), 'utf8');
for (const text of [mobile, web]) {
  assert.ok(!/(?:set\w+\(\s*|(?:error|searchError|text):\s*)(?:error|err|requestError)\??\.message/.test(text), 'Raw exception reaches UI state');
  traverse(parser.parse(text, { sourceType: 'module', plugins: ['jsx'] }), {
    StringLiteral(p) {
      assert.ok(!/running backend|Restart the backend|Check the server \.env|Create a development or App Store build/.test(p.node.value), `Technical UI copy at line ${p.node.loc.start.line}`);
    }
  });
}
assert.ok(!/\{this\.state\.error\?\.message/.test(mobile), 'Crash fallback displays raw exception');
assert.ok(/message\.error \? userFacingError\(message\.text\)/.test(mobile), 'Cached chat failures are not sanitized');
assert.ok(/userFacingError\(\{ status: res\.status, path, detail:/.test(web), 'Web API errors are not sanitized');
console.log(`PASS ${checks} raw error/status combinations contain only approved user copy`);
console.log('PASS actionable messages, missing data, and repeated sanitization');
console.log('PASS mobile/web display boundaries and crash fallback');
