const GEEKNEWS_REPO = "KimSeoYeon23/geeknews-digest";
const LOTTO_REPO = "KimSeoYeon23/lottery-generator";
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

const toKstParts = (date) => {
  const kst = new Date(date.getTime() + KST_OFFSET_MS);
  const year = kst.getUTCFullYear();
  const month = kst.getUTCMonth();
  const day = kst.getUTCDate();
  const hour = kst.getUTCHours();
  const minute = kst.getUTCMinutes();
  const weekday = kst.getUTCDay(); // 0=Sun .. 6=Sat
  const pad = (n) => String(n).padStart(2, "0");
  const dateStr = `${year}-${pad(month + 1)}-${pad(day)}`;
  const kstMsAt = (h, m) => Date.UTC(year, month, day, h, m, 0) - KST_OFFSET_MS;
  return { year, month, day, hour, minute, weekday, dateStr, kstMsAt };
};

const sendDiscord = async (env, content) => {
  const url = (env.DISCORD_ERROR_WEBHOOK_URL || "").trim();
  if (!url) return;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": "DiscordBot (cf-schedule-worker, 1.0)",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      content: content.slice(0, 1950),
      flags: 4,
      allowed_mentions: { parse: [] },
    }),
  });
  if (!res.ok) {
    console.error(`Discord webhook failed: HTTP ${res.status}`);
  }
};

const githubFetch = async (env, path, init = {}) => {
  if (!env.GITHUB_TOKEN) {
    throw new Error("GITHUB_TOKEN secret is not configured");
  }
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "User-Agent": "cf-schedule-worker/1.0",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.headers || {}),
    },
  });
};

const dispatchWorkflow = async (env, repo, workflow, inputs = {}) => {
  const category = repo === GEEKNEWS_REPO ? "geeknews" : "lotto";
  const body = Object.keys(inputs).length > 0 ? { ref: "main", inputs } : { ref: "main" };
  const res = await githubFetch(
    env,
    `/repos/${repo}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (res.status !== 204) {
    const detail = (await res.text()).slice(0, 800);
    await sendDiscord(
      env,
      `🚨 **[${category}] GitHub 워크플로우 트리거 실패**\n대상: \`${repo}\` / \`${workflow}\` (HTTP ${res.status})\n\`\`\`\n${detail}\n\`\`\``,
    );
  }
};

const getWorkflowRuns = async (env, repo, workflow) => {
  const res = await githubFetch(
    env,
    `/repos/${repo}/actions/workflows/${workflow}/runs?per_page=20`,
  );
  if (!res.ok) {
    throw new Error(`GitHub runs API failed (${repo}/${workflow}): HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.workflow_runs || [];
};

const hasSuccessSince = (runs, sinceMs) =>
  runs.some((run) => {
    if (run.conclusion !== "success") return false;
    const ts = run.updated_at || run.created_at;
    return ts ? Date.parse(ts) >= sinceMs : false;
  });

const runWatchdog = async (env, now) => {
  const kst = toKstParts(now);
  const alerts = [];
  const after = (h, m) => kst.hour > h || (kst.hour === h && kst.minute >= m);

  if (after(9, 30)) {
    const runs = await getWorkflowRuns(env, GEEKNEWS_REPO, "digest.yml");
    if (!hasSuccessSince(runs, kst.kstMsAt(0, 0))) {
      alerts.push(
        `⏰ **[geeknews] 오늘 뉴스 미전송 감지 (Cloud)**\n기준 시각(09:30 KST)이 지났으나 오늘(${kst.dateStr}) 성공한 실행이 없습니다.\n확인: https://github.com/${GEEKNEWS_REPO}/actions/workflows/digest.yml`,
      );
    }
  }

  if (kst.weekday === 4 && after(9, 30)) {
    const runs = await getWorkflowRuns(env, LOTTO_REPO, "buy-lotto.yml");
    if (!hasSuccessSince(runs, kst.kstMsAt(0, 0))) {
      alerts.push(
        `⏰ **[lotto] 목요일 자동구매 미실행 감지 (Cloud)**\n목요일 09:30 KST 이후에도 \`buy-lotto.yml\` 성공 기록이 없습니다.\n확인: https://github.com/${LOTTO_REPO}/actions/workflows/buy-lotto.yml`,
      );
    }
  }

  if (kst.weekday === 4 && after(23, 0)) {
    const runs = await getWorkflowRuns(env, LOTTO_REPO, "fetch-stats.yml");
    if (!hasSuccessSince(runs, kst.kstMsAt(21, 30))) {
      alerts.push(
        `⏰ **[lotto] 목요일 연금복권 통계 갱신 미실행 감지 (Cloud)**\n목요일 23:00 KST 이후에도 \`fetch-stats.yml\` 성공 기록이 없습니다.\n확인: https://github.com/${LOTTO_REPO}/actions/workflows/fetch-stats.yml`,
      );
    }
  }

  if (kst.weekday === 6 && after(22, 30)) {
    const runs = await getWorkflowRuns(env, LOTTO_REPO, "fetch-stats.yml");
    if (!hasSuccessSince(runs, kst.kstMsAt(21, 0))) {
      alerts.push(
        `⏰ **[lotto] 토요일 로또 통계 갱신 미실행 감지 (Cloud)**\n토요일 22:30 KST 이후에도 \`fetch-stats.yml\` 성공 기록이 없습니다.\n확인: https://github.com/${LOTTO_REPO}/actions/workflows/fetch-stats.yml`,
      );
    }
  }

  for (const msg of alerts) {
    await sendDiscord(env, msg);
  }
};

const handleScheduled = async (event, env) => {
  const cron = event.cron;
  if (cron === "0 */2 * * *") {
    await dispatchWorkflow(env, GEEKNEWS_REPO, "digest.yml");
  } else if (cron === "37 22 * * 3") {
    await dispatchWorkflow(env, LOTTO_REPO, "buy-lotto.yml");
  } else if (cron === "0 13 * * 4") {
    await dispatchWorkflow(env, LOTTO_REPO, "fetch-stats.yml", { target: "pension" });
  } else if (cron === "30 12 * * 6") {
    await dispatchWorkflow(env, LOTTO_REPO, "fetch-stats.yml", { target: "all" });
  } else if (cron === "35 * * * *") {
    await runWatchdog(env, new Date(event.scheduledTime || Date.now()));
  }
};

export default {
  scheduled: async (event, env, ctx) => {
    try {
      await handleScheduled(event, env);
    } catch (err) {
      const detail = err instanceof Error ? err.stack || err.message : String(err);
      await sendDiscord(
        env,
        `🚨 **[watchdog] Cloudflare Worker 실행 오류** (\`${event.cron}\`)\n\`\`\`\n${detail.slice(0, 1400)}\n\`\`\``,
      );
      throw err;
    }
  },
};
