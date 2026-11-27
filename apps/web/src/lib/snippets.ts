import type { Check } from "@pigeon/contract";
import { makePigeonUrlBuilder } from "@pigeon/contract";

export interface PingUrls {
  readonly success: string;
  readonly start: string;
  readonly fail: string;
  readonly exitCodeTemplate: string;
}

export const buildPingUrls = (baseUrl: string, pingKey: string): PingUrls => {
  const urlBuilder = makePigeonUrlBuilder(baseUrl);
  const success = urlBuilder.ping.get({ params: { key: pingKey } });
  const start = urlBuilder.ping.startGet({ params: { key: pingKey } });
  const fail = urlBuilder.ping.failGet({ params: { key: pingKey } });
  const zeroExit = urlBuilder.ping.exitCodeGet({ params: { key: pingKey, exitCode: 0 } });
  const exitCodeTemplate = zeroExit.replace(/\/0$/, "/$?");

  return {
    success,
    start,
    fail,
    exitCodeTemplate,
  };
};

export type CurlVariant = "success" | "start" | "fail";

export const buildCurlCommand = (
  baseUrl: string,
  pingKey: string,
  variant: CurlVariant = "success",
): string => {
  const urls = buildPingUrls(baseUrl, pingKey);
  const target = variant === "start" ? urls.start : variant === "fail" ? urls.fail : urls.success;
  return `curl -fsS -m 10 --retry 5 ${target}`;
};

export const buildCurlWithLogsSnippet = (baseUrl: string, pingKey: string): string => {
  const urls = buildPingUrls(baseUrl, pingKey);
  return [
    `# Signal job start (optional, enables run duration tracking)`,
    `curl -fsS -m 10 --retry 5 ${urls.start}`,
    ``,
    `# Run your job and report its exit code + last 10 KB of output`,
    `OUTPUT=$(/usr/local/bin/my-backup.sh 2>&1)`,
    `EXIT_CODE=$?`,
    `printf '%s' "$OUTPUT" | tail -c 10240 | curl -fsS -m 10 --retry 5 --data-binary @- ${urls.success}/$EXIT_CODE`,
    ``,
    `# Or signal explicit failure`,
    `curl -fsS -m 10 --retry 5 ${urls.fail}`,
  ].join("\n");
};

const slugifyUnitName = (name: string): string => {
  const slug = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug.length > 0 ? slug : "pigeon-job";
};

export const buildCrontabSnippet = (baseUrl: string, check: Check): string => {
  const urls = buildPingUrls(baseUrl, check.pingKey);
  const lines: Array<string> = [];

  if (check.schedule.scheduleType === "cron") {
    if (check.schedule.timezone !== "UTC") {
      lines.push(`CRON_TZ=${check.schedule.timezone}`);
    }
    lines.push(
      `${check.schedule.cronExpr} curl -fsS -m 10 --retry 5 ${urls.start} >/dev/null 2>&1; /usr/local/bin/my-job.sh && curl -fsS -m 10 --retry 5 ${urls.success} >/dev/null 2>&1 || curl -fsS -m 10 --retry 5 ${urls.fail} >/dev/null 2>&1`,
    );
  } else {
    lines.push(
      `# Adjust the cron expression below to match your ${check.schedule.periodSeconds}s period`,
      `0 * * * * curl -fsS -m 10 --retry 5 ${urls.start} >/dev/null 2>&1; /usr/local/bin/my-job.sh && curl -fsS -m 10 --retry 5 ${urls.success} >/dev/null 2>&1 || curl -fsS -m 10 --retry 5 ${urls.fail} >/dev/null 2>&1`,
    );
  }

  return lines.join("\n");
};

export const buildSystemdSnippet = (baseUrl: string, check: Check): string => {
  const urls = buildPingUrls(baseUrl, check.pingKey);
  const unitName = slugifyUnitName(check.name);
  const onCalendar =
    check.schedule.scheduleType === "cron"
      ? `# Convert "${check.schedule.cronExpr}" (${check.schedule.timezone}) to systemd OnCalendar syntax\nOnCalendar=daily`
      : `OnUnitActiveSec=${check.schedule.periodSeconds}s`;

  return [
    `# /etc/systemd/system/${unitName}.service`,
    `[Unit]`,
    `Description=${check.name}`,
    `Wants=network-online.target`,
    `After=network-online.target`,
    ``,
    `[Service]`,
    `Type=oneshot`,
    `ExecStartPre=-/usr/bin/curl -fsS -m 10 --retry 5 ${urls.start}`,
    `ExecStart=/usr/local/bin/my-job.sh`,
    `ExecStartPost=/usr/bin/curl -fsS -m 10 --retry 5 ${urls.success}`,
    `ExecStopPost=/bin/sh -c 'if [ "$SERVICE_RESULT" != "success" ]; then /usr/bin/curl -fsS -m 10 --retry 5 ${urls.fail}; fi'`,
    ``,
    `# /etc/systemd/system/${unitName}.timer`,
    `[Unit]`,
    `Description=Run ${check.name}`,
    ``,
    `[Timer]`,
    onCalendar,
    `Persistent=true`,
    ``,
    `[Install]`,
    `WantedBy=timers.target`,
  ].join("\n");
};
