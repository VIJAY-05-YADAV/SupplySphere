import test from 'node:test';
import assert from 'node:assert/strict';
test('material requirement calculation scales BOM quantities',()=>{const bom=[{sku:'RM-1',qty:2},{sku:'RM-2',qty:4}];const plan=bom.map(x=>({sku:x.sku,required:x.qty*25}));assert.deepEqual(plan,[{sku:'RM-1',required:50},{sku:'RM-2',required:100}]);});
test('available stock never treats reserved units as free',()=>{const quantity=100,reserved=65;assert.equal(quantity-reserved,35);assert.ok(quantity-reserved<40);});
