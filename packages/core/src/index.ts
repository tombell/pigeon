export const SERVICE_NAME = "pigeon" as const;

export type CheckStatus = "new" | "up" | "grace" | "down" | "paused";

/**
 * Placeholder state helper until full check scheduling and state-machine logic
 * lands in follow-up issues.
 */
export const isAlertableStatus = (status: CheckStatus): boolean => status === "down";
