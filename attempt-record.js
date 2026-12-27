export function splitAttempt(entry) {
  if (!entry.run) return { entry };
  const { position, marked, ...run } = entry.run;
  const compact = { ...entry, run: { id: run.id, position, ...(marked === undefined ? {} : { marked }) } };
  return { entry: compact, run };
}

export function restoreAttempt(entry, run) {
  return run ? { ...entry, run: { ...run, ...entry.run } } : entry;
}
