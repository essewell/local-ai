// GPU actions shared by the top bar, error cards and alerts. Results surface as toasts.
import { api } from './api.js';
import { toast } from './store.js';
import { play } from './sound.js';
import { gb } from './ui/mana.js';

export async function freeGpu() {
  try {
    const r = await api.post('/api/gpu/free');
    play('free');
    const names = r.unloaded?.length ? `Unloaded ${r.unloaded.join(', ')}. ` : 'Nothing was loaded. ';
    toast({ tone: 'ok', title: r.freedMiB ? `Freed ${gb(r.freedMiB)} GB. Go play.` : 'The GPU is yours. Go play.', body: `${names}The queue waits until you resume it.` });
    return r;
  } catch (e) {
    toast({ tone: 'danger', title: "Couldn't free the GPU", body: e.message });
    return null;
  }
}

export async function resumeQueue() {
  try {
    await api.post('/api/gpu/resume');
    toast({ tone: 'ok', title: 'Queue resumed', body: 'Cards can be cast again.' });
    return true;
  } catch (e) {
    toast({ tone: 'danger', title: "Couldn't resume the queue", body: e.message });
    return false;
  }
}
