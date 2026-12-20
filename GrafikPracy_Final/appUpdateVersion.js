// Pure version comparison used by the in-app Android update flow.
export function isNewerVersion(remote, current) {
  const parse = value => String(value || '').replace(/^v/i, '').split('.').map(part => Number.parseInt(part, 10) || 0);
  const next = parse(remote);
  const installed = parse(current);
  for (let index = 0; index < Math.max(next.length, installed.length); index += 1) {
    const candidate = next[index] || 0;
    const baseline = installed[index] || 0;
    if (candidate > baseline) return true;
    if (candidate < baseline) return false;
  }
  return false;
}
