import { expect, it } from 'vitest';
import { workshopFileParts } from './workshop-files';

it('accepts nested relative paths and rejects paths outside the extension or special filenames', () => {
  expect(workshopFileParts('lib\\core.js')).toEqual(['lib','core.js']);
  for (const path of ['../outside', 'lib/../outside', 'C:\\outside', '\\\\server\\share', '/etc/passwd', 'file:stream', 'NUL.txt', 'name.']) {
    expect(() => workshopFileParts(path)).toThrow();
  }
});
