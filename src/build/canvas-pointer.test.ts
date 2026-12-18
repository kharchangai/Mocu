import { expect, it } from 'vitest';
import { dragged, snapTarget } from './canvas-pointer';

it('tolerates click jitter but detects a drag in screen pixels', () => {
  expect(dragged({x:0,y:0},{x:2,y:2})).toBe(false);
  expect(dragged({x:0,y:0},{x:-4,y:0})).toBe(true);
});

it('snaps to the closest compatible port even at minimum zoom', () => {
  const targets = [{id:'a',x:-100,y:0},{id:'b',x:-60,y:0}];
  expect(snapTarget({x:-70,y:30},targets,.25)).toBe('b');
  expect(snapTarget({x:-70,y:30},targets,1)).toBeUndefined();
  expect(snapTarget({x:-91,y:0},targets,2.5)).toBe('a');
});
