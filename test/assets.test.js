import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { versionOf, withVersion } from '../src/assets.js';

test('la huella cambia al cambiar un archivo y es estable si no', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nicole-'));
  fs.mkdirSync(path.join(dir, 'js'));
  fs.writeFileSync(path.join(dir, 'js', 'a.js'), '1');
  const before = versionOf(dir);
  assert.equal(versionOf(dir), before);
  fs.writeFileSync(path.join(dir, 'js', 'a.js'), '2');
  assert.notEqual(versionOf(dir), before);
  fs.rmSync(dir, { recursive: true });
});

test('las páginas no piden ningún archivo propio sin huella', () => {
  for (const page of ['index.html', 'login.html']) {
    const html = withVersion(fs.readFileSync(new URL(`../public/${page}`, import.meta.url), 'utf8'), 'abc123');
    assert.match(html, /src="\/v\/abc123\/js\/theme\.js"/);
    assert.doesNotMatch(html, /<script[^>]+src="\/(?!v\/|vendor\/)/);
    assert.doesNotMatch(html, /href="\/(styles\.css|icons\.svg)/);
  }
});
