import { decodeDataset } from '../src/geo.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildRegionIndex} from '../src/pick.js';
const features=decodeDataset(JSON.parse(readFileSync('public/data/ne_10m_admin_0_countries_dissolved.topo.json','utf8'))).features;
const lookup=buildRegionIndex(features.map(feature=>({feature})));
for(const [lng,lat,name] of [[-115.14,36.17,'United States of America'],[2.35,48.86,'France'],[28.23,-29.31,'Lesotho']]) {
 const index=lookup(lng,lat);assert.ok(index>=0);
 const props=features[index].properties;
 assert.ok(Object.values(props).includes(name),`${name}: ${JSON.stringify(props)}`);
}
const square=(a,b)=>({feature:{geometry:{type:'Polygon',coordinates:[[[a,a],[b,a],[b,b],[a,b],[a,a]]]}}});
assert.equal(buildRegionIndex([square(0,10),square(2,3)])(2.5,2.5),1);
assert.equal(lookup(-140,0),-1);
console.log('PASS geographic picking, enclaves and open ocean');
