'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { commands } = require('../src/deploy-commands');

const interactionSource=fs.readFileSync(path.join(process.cwd(),'src','events','interactionCreate.js'),'utf8');

test('كل أوامر Slash المنشورة لها معالج فعلي',()=>{
  const handled=new Set([...interactionSource.matchAll(/case\s+'([^']+)'/g)].map(match=>match[1]));
  for(const command of commands) assert.ok(handled.has(command.name),`لا يوجد معالج للأمر /${command.name}`);
});

test('يعمل وضع TEST_MODE محليًا بعد تثبيت الاعتماديات دون بيانات Discord',()=>{
  const result=spawnSync(process.execPath,['src/index.js'],{
    cwd:process.cwd(),
    encoding:'utf8',
    env:{...process.env,DISCORD_TOKEN:'',TEST_MODE:'1'}
  });
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/وضع الاختبار/);
});
