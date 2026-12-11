import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const code=await readFile(new URL('../cloudflare/worker.js',import.meta.url),'utf8');
const {mergeSourceBatch}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
// Ficha verificada del 11-dic (fuente propia) que reaparece en el feed de DealLedger con otra cifra.
const verified={id:'v',source:'rejigg.com',source_url:'https://rejigg.com/businesses/112631',mandates:['sherry_5_25m','sub_5m'],flow_type:'EBITDA',reported_ebitda:695000,tier:'C',verification:{status:'verified',verified_on:'2026-12-11'},pre_dd:{status:'public_pre_dd'}};
const data={deals:[structuredClone(verified)]};
const run={id:'r1',source:'dealledger',finished_at:'2026-12-12T05:00:00Z',status:'success'};
const res=mergeSourceBatch(data,{run,listings:[{external_id:'dl-1',source_url:'https://rejigg.com/businesses/112631',title:'X',reported_cash_flow:1}]});
assert.equal(res.added,0);assert.equal(data.deals.length,1);assert.deepEqual(data.deals[0],verified);
// Ficha DealLedger existente con campos nuevos: la actualización no borra mandato/flujo/tier/verificación.
const dl={id:'d',source:'dealledger',external_id:'dl-2',source_url:'https://b.com/listing/2',mandates:['sub_5m'],flow_type:'Cash Flow',tier:null,verification:{status:'verified'}};
data.deals.push(structuredClone(dl));
mergeSourceBatch(data,{run:{...run,id:'r2'},listings:[{external_id:'dl-2',source_url:'https://b.com/listing/2',title:'Y',asking_price:5,reported_cash_flow:2}]});
const after=data.deals[1];assert.deepEqual(after.mandates,['sub_5m']);assert.equal(after.flow_type,'Cash Flow');assert.deepEqual(after.verification,{status:'verified'});
console.log('PASS: el refresh conserva mandato, flujo, tier, verificación y pre-DD');
