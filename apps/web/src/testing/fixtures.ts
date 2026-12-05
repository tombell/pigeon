import type { DashboardSummary } from "@pigeon/contract";
import { Channel, Check, Ping } from "@pigeon/contract";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Locator } from "effect/ui/testing";

// Test data for Scene tests, decoded through the contract Schemas so it matches what the API
// returns.

export const makeCheck = (overrides: Partial<typeof Check.Encoded> = {}): Check =>
  Schema.decodeUnknownSync(Check)({
    id: "chk_1",
    pingKey: "pingkey123",
    name: "Backup",
    description: null,
    tags: [],
    schedule: { scheduleType: "period", periodSeconds: 3600, graceSeconds: 600 },
    status: "up",
    lastPingAt: null,
    lastStartAt: null,
    nextDeadlineAt: null,
    channelIds: [],
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  });

export const makeChannel = (overrides: Partial<typeof Channel.Encoded> = {}): Channel =>
  Schema.decodeUnknownSync(Channel)({
    id: "chn_1",
    name: "Ops webhook",
    config: { type: "webhook", url: "https://hooks.example.com/pigeon", preset: "generic" },
    enabled: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  });

export const makePing = (overrides: Partial<typeof Ping.Encoded> = {}): Ping =>
  Schema.decodeUnknownSync(Ping)({
    id: "png_1",
    checkId: "chk_1",
    kind: "success",
    receivedAt: "2026-11-27T11:00:00.000Z",
    body: null,
    remoteIp: null,
    userAgent: null,
    exitCode: null,
    durationMs: null,
    priorStatus: null,
    ...overrides,
  });

export const makeSummary = (checks: ReadonlyArray<Check>): DashboardSummary => {
  const count = (status: Check["status"]) => checks.filter((c) => c.status === status).length;
  return {
    counts: {
      total: checks.length,
      new: count("new"),
      up: count("up"),
      grace: count("grace"),
      down: count("down"),
      paused: count("paused"),
    },
    recentlyDown: [],
    upcomingDeadlines: [],
    recentNotifications: [],
    generatedAt: "2026-11-27T12:00:00.000Z",
  };
};

interface ChildNode {
  readonly _tag: "Child";
  readonly component: unknown;
  readonly key: string;
  readonly props: unknown;
}

const isChild = (node: unknown): node is ChildNode =>
  Predicate.isObject(node) && "_tag" in node && node._tag === "Child";

/**
 * The children of `component` a Scene's view places. A Scene renders a child as a leaf, so
 * this is how a test sees which page or child a parent chose, and with what props.
 */
export const childrenOf = (
  root: Locator.Node,
  component: unknown,
): ReadonlyArray<{ readonly key: string; readonly props: unknown }> => {
  const found: Array<ChildNode> = [];
  const visit = (node: unknown) => {
    if (isChild(node)) {
      if (node.component === component) {
        found.push(node);
      }
      return;
    }
    if (Predicate.isObject(node) && "children" in node && Array.isArray(node.children)) {
      node.children.forEach(visit);
    }
  };
  visit(root);
  return found.map(({ key, props }) => ({ key, props }));
};
