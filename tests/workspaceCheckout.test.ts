import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteAdditionalWorkspace, type WorkspacePricingConfig } from '../server/workspaceCheckout.ts';
const config: WorkspacePricingConfig = { enabled:true, currency:'NGN', unitPriceMinor:100000, minimumNetUnitPriceMinor:80000,
  tiers:[{minQuantity:5,maxQuantity:9,discountPercent:10},{minQuantity:10,maxQuantity:null,discountPercent:20}] };
test('prices the next additional workspace and applies threshold discount',()=>{
  assert.equal(quoteAdditionalWorkspace(config,3).netUnitPriceMinor,100000);
  assert.equal(quoteAdditionalWorkspace(config,4).netUnitPriceMinor,90000);
  assert.equal(quoteAdditionalWorkspace(config,9).discountPercent,20);
});
test('never discounts below configured minimum net price',()=>{
  assert.equal(quoteAdditionalWorkspace({...config,tiers:[{minQuantity:1,maxQuantity:null,discountPercent:100}]},0).netUnitPriceMinor,80000);
});
test('rejects disabled pricing and overlapping tiers',()=>{
  assert.throws(()=>quoteAdditionalWorkspace({...config,enabled:false},0),/unavailable/);
  assert.throws(()=>quoteAdditionalWorkspace({...config,tiers:[{minQuantity:2,maxQuantity:5,discountPercent:5},{minQuantity:5,maxQuantity:null,discountPercent:10}]},4),/overlapping/);
});
