import assert from 'node:assert/strict';
import { onWheelZoom, wheelFactor } from '../src/wheelZoom.js';

const wheel = (deltaY, more) => ({ deltaY, deltaMode: 0, ctrlKey: false, ...more });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is ${b}`);
// Many small trackpad steps come to what one large mouse step does.
near(wheelFactor(wheel(-4)) ** 30, wheelFactor(wheel(-120)));
near(wheelFactor(wheel(-3, { ctrlKey: true })), wheelFactor(wheel(-30)));
near(wheelFactor(wheel(-120, { ctrlKey: true })), 2);
near(wheelFactor(wheel(50)) * wheelFactor(wheel(-50)), 1);

const view = new EventTarget(), steps = [];
const stop = onWheelZoom(view, (...step) => steps.push(step));
const send = (type, props) => { const e = Object.assign(new Event(type, { cancelable: true }), props); view.dispatchEvent(e); return e.defaultPrevented; };
assert.ok(send('wheel', wheel(-120, { clientX: 5, clientY: 6 })), 'the page does not scroll');
assert.ok(send('wheel', wheel(0, { deltaX: 9 })) && steps.length === 1, 'a sideways slide is not a zoom');
steps.length = 0;
for (const [type, scale] of [['gesturestart', 1], ['gesturechange', 1.5], ['gesturechange', 3], ['gestureend', 3], ['gesturestart', 1], ['gesturechange', 0.5]]) assert.ok(send(type, { scale, clientX: 1, clientY: 2 }));
assert.deepEqual(steps, [[1.5, 1, 2], [2, 1, 2], [0.5, 1, 2]], 'a Safari pinch arrives as steps, and each pinch starts afresh');
stop();
send('wheel', wheel(-120));
assert.equal(steps.length, 3);
console.log('PASS wheel, trackpad and pinch zoom');
