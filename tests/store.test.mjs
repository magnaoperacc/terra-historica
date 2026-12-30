import assert from 'node:assert/strict';
const legacy = JSON.stringify({autoRotate:true,rotateSpeed:'slow',timeline:{label:'GDP',years:['2020'],values:{USA:{2020:'1'}}}});
let writes = 0;
const storage = new Map([['terra-historica-project:one', legacy], ['terra-historica-active', 'one'], ['terra-historica-projects', JSON.stringify([{ id: 'one', name: 'One' }])]]);
globalThis.localStorage = {getItem:(key)=>storage.get(key) || null,setItem:(key,value)=>{ storage.set(key,value); if (key.startsWith('terra-historica-project:')) writes++; },removeItem:(key)=>storage.delete(key)};
const events = {};
globalThis.document = {addEventListener:(key,fn)=>events[key]=fn};
globalThis.window = {addEventListener:(key,fn)=>events[key]=fn};
const store = await import('../src/store.js');
assert.equal(store.getProjects().length,1);
writes=0;
assert.equal(store.getState().rotationsPerMinute, .25);
assert.deepEqual(store.getState().timeline.series.GDP.values, {USA:{2020:'1'}});
store.set({theme:'dark'});
for(let i=0;i<100;i++) store.set({frameIndex:i,playing:true,selection:'USA'});
assert.equal(writes,0);
await new Promise(resolve=>setTimeout(resolve,450));
assert.equal(writes,1);
store.set({frameIndex:0});events.pagehide();assert.equal(writes,1);
for(let i=1;i<=110;i++) store.commit({data:{USA:{fields:[{k:'n',v:String(i)}]}}});
for(let i=0;i<100;i++) store.undo();
assert.equal(store.canUndo(),false);
assert.equal(store.getState().data.USA.fields[0].v,'10');
for(let i=0;i<100;i++) store.redo();
assert.equal(store.getState().data.USA.fields[0].v,'110');
store.commit({sources:{data:{name:'test.csv'},series:{}},focus:{key:'USA'}});
store.commit({sources:{data:null,series:{}},focus:null});store.undo();
assert.equal(store.getState().sources.data.name,'test.csv');
assert.equal(store.getState().focus.key,'USA');
store.loadDocument({data:{}},{view:'map',detail:'provinces'});store.undo();
assert.equal(store.getState().view,'globe');store.redo();assert.equal(store.getState().view,'map');
events.visibilitychange();
const roundtrip = JSON.parse(storage.get('terra-historica-project:'+store.getProjectId()));
assert.equal(roundtrip.timeline.years,undefined);
assert.deepEqual(store.normalizeTimeline(roundtrip.timeline),store.getState().timeline);
assert.equal(roundtrip.playing,undefined);
assert.equal(roundtrip.view,'map');
console.log('PASS restoring a saved project, 100-step history, persistence, transient updates and load undo');

const originalId = store.getProjectId();
assert.equal(store.createProject('Copy',true),true);
const copiedId = store.getProjectId();
assert.notEqual(copiedId,originalId);
assert.equal(store.getProjects().length,2);
assert.equal(store.openProject(originalId),true);
store.saveProject('Renamed');
assert.equal(store.getProjects().find(row=>row.id===originalId).name,'Renamed');
store.deleteProject(copiedId);
assert.equal(store.getProjects().length,1);
console.log('PASS project migration, duplicate, open, rename and delete');

// Clearing the active project is one undo step; map source and other projects survive.
store.commit({ data: { USA: { color: '#ff0000', fields: [{ k: 'n', v: '4' }] } }, points: [{ id: 'p', lat: 0, lng: 0 }], derived: [{ id: 'calc' }], sources: { data: { name: 'sample' }, series: {} } });
const beforeClear = structuredClone(store.getState());
const projectsBeforeClear = store.getProjects().map(p => p.id);
store.clearCurrentData();
assert.deepEqual(store.getState().data, {});
assert.deepEqual(store.getState().timeline.series, {});
assert.equal(store.getState().points.length, 0);
assert.equal(store.getState().derived.length, 0);
assert.equal(store.getState().detail, beforeClear.detail);
assert.deepEqual(store.getProjects().map(p => p.id), projectsBeforeClear);
store.undo();
for (const key of ['data', 'timeline', 'choropleth', 'points', 'derived', 'sources']) assert.deepEqual(store.getState()[key], beforeClear[key]);
console.log('PASS clear current data and one-step undo');

// Looking at someone's view-only map must not touch the visitor's own project.
{
  const { viewDocument, leaveView, keepViewedCopy, commit, getState, getProjects, getProjectId, saveProject, createProject } = await import('../src/store.js');
  createProject('Mine');
  const mine = getProjectId(), stored = () => JSON.parse(localStorage.getItem(`terra-historica-project:${mine}`));
  commit({ data: { FRA: { fields: [{ k: 'v', v: '1' }] } } }); // still unsaved when the link opens
  const shared = (year) => [{ data: {}, points: [], derived: [], sources: { data: null, series: {} }, workspaceScenes: {}, destination: 'explore',
    timeline: { label: 'L', years: [year], values: {}, series: { L: { years: [year], values: {} } } } }, { viewOnly: true }];
  viewDocument(...shared('1960'));
  assert.deepEqual(getState().timeline.years, ['1960']);
  assert.equal(stored().data.FRA.fields[0].v, '1', 'the edit in progress is saved first');
  saveProject();
  viewDocument(...shared('2024'));
  assert.deepEqual(getState().timeline.years, ['2024'], 'a second link replaces the first');
  saveProject();
  assert.equal(stored().data.FRA.fields[0].v, '1', 'a viewed map is never saved');
  leaveView();
  assert.equal(getState().viewOnly, false); assert.equal(getState().data.FRA.fields[0].v, '1', 'the visitor\'s project comes back');
  viewDocument(...shared('1960'));
  const count = getProjects().length;
  assert(keepViewedCopy('Shared map'));
  assert.equal(getProjects().length, count + 1); assert.notEqual(getProjectId(), mine);
  assert.equal(getState().viewOnly, false); assert.deepEqual(getState().timeline.years, ['1960']);
  assert.equal(stored().data.FRA.fields[0].v, '1', 'an editable copy is a project of its own');
  createProject('Empty'); const empty = getProjectId();
  viewDocument(...shared('1970')); keepViewedCopy('Reused');
  assert.equal(getProjectId(), empty, 'an empty project is used rather than left behind');
  console.log('PASS view-only maps never replace the visitor\'s project');
}
{
  // Letting go of a drawn area used to count as a click on empty map, which closed the selection and the area with it.
  const { set, getState, clearSelection } = await import('../src/store.js');
  const region = { kind: 'region', key: 'FRA', detail: 'countries', name: 'France' }, box = { kind: 'box', west: -10, south: 35, east: 30, north: 60, name: 'Europe' };
  const after = (destination, focus) => { set({ destination, focus, selection: 'FRA' }); clearSelection(); assert.equal(getState().selection, null); return getState().focus; };
  assert.equal(after('explore', region), null, 'in Explore a region\'s focus leaves with its selection');
  assert.equal(after('explore', box), box, 'a drawn area stays');
  assert.equal(after('create', region), region, 'as does any focus in Create');
  console.log('PASS closing a selection keeps a drawn area of focus');
}
