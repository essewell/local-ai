// Settings saved under the app's old name carry over to the new one, once.
export function migrateKeys(store) {
  for (const k of Object.keys(store)) {
    if (!k.startsWith('local-ai:')) continue;
    const next = `spuddeck:${k.slice('local-ai:'.length)}`;
    if (store.getItem(next) === null) store.setItem(next, store.getItem(k));
    store.removeItem(k);
  }
}

if (typeof localStorage !== 'undefined') migrateKeys(localStorage);
