export const publicDemo = __KORE_PUBLIC_DEMO__;

export async function apiFetch(path, options) {
  if (__KORE_PUBLIC_DEMO__) {
    const { demoFetch } = await import('./demo-api.mjs');
    return demoFetch(path, options);
  }
  return fetch(path, options);
}
