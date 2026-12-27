export function executionLimits() {
  const seconds = (key: string, fallback: number) => {
    const value = Number(globalThis.localStorage?.getItem('mocu.timeout.' + key));
    return Number.isInteger(value) && value > 0 && value <= 2147483 ? value : fallback;
  };
  return { agentSeconds: seconds('agentSeconds', 0), toolSeconds: seconds('toolSeconds', 600) };
}
