// Synthetic loopback fixture only. Keep this scoped to the child CLI process.
AbortSignal.timeout = () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50);
  timer.unref();
  return controller.signal;
};
