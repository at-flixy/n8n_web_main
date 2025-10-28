// Delegate to the maintained CommonJS implementation so both entry points share the same server logic.
// This avoids code drift between index.js (ESM main) and index.cjs (runtime used during development).
(async () => {
  try {
    await import(new URL('./index.cjs', import.meta.url));
  } catch (err) {
    console.error('[registry-tools] Failed to start server from index.cjs:', err);
    process.exit(1);
  }
})();
