// In-process event bus. onAny feeds every SSE connection.
export function createBus() {
  const listeners = new Set();
  return {
    emit(type, data) { for (const fn of listeners) { try { fn(type, data); } catch { /* a dead SSE socket must not break emitters */ } } },
    onAny(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
