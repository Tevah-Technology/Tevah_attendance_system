const {test}=require('node:test');const assert=require('node:assert/strict');const {photos}=require('../src/modules/assets/photos');
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYd4AAAAASUVORK5CYII=';
test('photos accept and deduplicate small supported image payloads',()=>assert.deepEqual(photos([png,png]),[png]));
test('photos can be removed with empty array',()=>assert.deepEqual(photos([]),[]));
test('photos reject unsupported types, arbitrary URLs and malformed base64',()=>{for(const value of [null,'https://example.com/x.jpg',[null],[''],['data:image/svg+xml;base64,PHN2Zz4='],['data:image/jpeg;base64,abcd']])assert.throws(()=>photos(value));});
test('photos enforce count and size limits',()=>{assert.doesNotThrow(()=>photos(Array(10).fill(png)));assert.throws(()=>photos(Array(11).fill(png)));assert.throws(()=>photos(['data:image/png;base64,'+'A'.repeat(180000)]));});
