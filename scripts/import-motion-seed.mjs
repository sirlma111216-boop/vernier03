/** One-time import of the supplied five-class dataset. Never overwrites. */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const [seedPath, keyPath, command = 'dry-run'] = process.argv.slice(2);
if (!seedPath) throw new Error('Usage: node scripts/import-motion-seed.mjs <seed.json> <service-account.json> dry-run|import|verify');
const bytes = await readFile(seedPath);
const seed = JSON.parse(bytes.toString('utf8'));
const prefix = 'motion_';
const expected = ['dataset_meta', 'instruments', 'classes', 'students', 'test_sessions', 'responses', 'student_results', 'missingness'];
if (JSON.stringify(Object.keys(seed)) !== JSON.stringify(expected)) throw new Error('Unexpected collection list or order');
const meta = seed.dataset_meta['motion_2026-04'];
if (meta?.dataset_id !== 'motion_2026-04' || meta.instrument_id !== 'uniform-motion-v1') throw new Error('Dataset identity mismatch');
if (seed.instruments['uniform-motion-v1']?.items?.length !== 10) throw new Error('Instrument item count mismatch');
const counts = Object.fromEntries(expected.map(name => [name, Object.keys(seed[name]).length]));
if (counts.classes !== 5 || counts.students !== 118) throw new Error('Class/student count mismatch');
const ids = [];
for (const name of expected) for (const id of Object.keys(seed[name])) {
  if (!id || id.includes('/') || id === '.' || id === '..') throw new Error(`Invalid document ID: ${name}/${id}`);
  ids.push(`${prefix}${name}/${id}`);
}
console.log(JSON.stringify({ dataset: meta.dataset_id, prefix, counts, total: ids.length, sha256: createHash('sha256').update(bytes).digest('hex') }, null, 2));
if (command === 'dry-run') process.exit(0);
if (!keyPath || !['import', 'verify'].includes(command)) throw new Error('Key file and import|verify command required');
const { initializeApp, cert } = await import('firebase-admin/app');
const { getFirestore, Timestamp } = await import('firebase-admin/firestore');
const key = JSON.parse(await readFile(keyPath, 'utf8'));
if (key.project_id !== 'linear-77c79') throw new Error('Service account targets a different Firebase project');
initializeApp({ credential: cert(key), projectId: key.project_id });
const db = getFirestore();

const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
function convert(value, keyName = '') {
  if (Array.isArray(value)) return value.map(v => convert(v));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(v, k)]));
  if (typeof value === 'string' && keyName.endsWith('_at') && iso.test(value)) return Timestamp.fromDate(new Date(value));
  return value;
}
const entries = expected.flatMap(name => Object.entries(seed[name]).map(([id, doc]) => {
  const value = convert(doc);
  delete value.level;
  delete value.level_ko;
  return { ref: db.collection(prefix + name).doc(id), value };
}));
const missing = [];
for (let i = 0; i < entries.length; i += 500) {
  const slice = entries.slice(i, i + 500);
  const found = await db.getAll(...slice.map(e => e.ref));
  found.forEach((doc, offset) => {
    if (!doc.exists) missing.push(slice[offset]);
    else if (!isDeepStrictEqual(doc.data(), slice[offset].value)) throw new Error(`Existing document differs: ${slice[offset].ref.path}`);
  });
}
if (command === 'import') {
  let written = 0;
  for (let i = 0; i < missing.length; i += 400) {
    const batch = db.batch();
    const slice = missing.slice(i, i + 400);
    slice.forEach(e => batch.create(e.ref, e.value));
    await batch.commit();
    written += slice.length;
    console.log(`Written ${written}/${missing.length}`);
  }
}
let verified = 0;
for (let i = 0; i < ids.length; i += 500) {
  const docs = await db.getAll(...ids.slice(i, i + 500).map(id => db.doc(id)));
  verified += docs.filter(doc => doc.exists).length;
}
if (verified !== ids.length) throw new Error(`Verification failed: ${verified}/${ids.length} documents found`);
console.log(`Verified ${verified}/${ids.length}`);
