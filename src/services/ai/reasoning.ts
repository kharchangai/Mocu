export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type GatewayReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const isReasoningEffort = (value: unknown): value is GatewayReasoningEffort =>
  REASONING_EFFORTS.some((effort) => effort === value);

