import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../assets/service-order.js', import.meta.url));
const { inMenuOrder } = await import('data:text/javascript;base64,' + source.toString('base64'));
const services = ['retwist', 'all3', 'reattach', 'fullhead', 'treatment', 'mobile'].map(key => ({ key }));
const keys = items => items.map(item => item.key);
assert.deepEqual(inMenuOrder([...services], []), services);
assert.deepEqual(inMenuOrder([...services], [...services].reverse()), [...services].reverse());
const saved = [{ key: 'fullhead' }, { key: 'custom-abc', active: false }, { key: 'retwist' }];
const menu = inMenuOrder([...services, saved[1]], JSON.parse(JSON.stringify(saved)));
assert.deepEqual(keys(menu), ['fullhead', 'custom-abc', 'retwist', 'all3', 'reattach', 'treatment', 'mobile']);
assert.equal(menu[1].active, false);
console.log('PASS: saved order, missing defaults, interleaved custom and hidden services');
