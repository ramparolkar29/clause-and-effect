import test from 'node:test';
import assert from 'node:assert/strict';

import { slugFor, uniqueId } from '../src/server/intake';

test('contract ids come from the dropped file name', () => {
  assert.equal(slugFor('Nimbus Data Services v2.PDF'), 'nimbus-data-services-v2');
  assert.equal(slugFor(' lease —  Acme (2026).pdf'), 'lease-acme-2026');
});

test('odd file names still yield a usable id', () => {
  assert.equal(slugFor('...pdf'), 'contract');
  assert.equal(slugFor('☁.pdf'), 'contract');
});

test('ids stay clear of the contracts already loaded', () => {
  assert.equal(uniqueId('nimbus', new Set()), 'nimbus');
  assert.equal(uniqueId('nimbus', new Set(['acme-cloud'])), 'nimbus');
  assert.equal(uniqueId('nimbus', new Set(['nimbus'])), 'nimbus-2');
  assert.equal(uniqueId('nimbus', new Set(['nimbus', 'nimbus-2', 'nimbus-3'])), 'nimbus-4');
});
