import {afterEach, expect, it, vi} from 'vitest';
import {memoryBudget,optionalContext} from './turn-context';

afterEach(()=>vi.useRealTimers());

it('bounds independent slow lookups by the longest deadline, not their sum',async()=>{
  vi.useFakeTimers();
  const stopped=vi.fn();
  const slow=(signal:AbortSignal)=>new Promise<string>(()=>signal.addEventListener('abort',stopped));
  const result=Promise.all([
    optionalContext(slow,'no history','history',undefined,1600),
    optionalContext(slow,'no notes','notes',undefined,1200),
    optionalContext(async()=> 'kept','lost','ready'),
  ]);
  await vi.advanceTimersByTimeAsync(1600);
  expect(await result).toEqual(['no history','no notes','kept']);
  expect(stopped).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('does not turn a user cancellation into a fallback answer',async()=>{
  const controller=new AbortController();
  const result=optionalContext(()=>new Promise<string>(()=>{}),'fallback','context',controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({name:'AbortError'});
});

it('allows extra time for explicit recall in Persian and English',()=>{
  expect(memoryBudget('یادته دیروز چی گفتم؟')).toBeGreaterThan(memoryBudget('سلام'));
  expect(memoryBudget('What did we decide last time?')).toBeGreaterThan(memoryBudget('Explain this'));
});
