import type { Agent } from "@shared/schema";
import type { TwitterProfileResult } from "./twitterapi";

interface GitHubRepoData {
  full_name: string;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  pushed_at: string;
  archived: boolean;
  description: string | null;
  homepage: string | null;
  language: string | null;
}

interface LivenessResult {
  githubAlive: boolean | null;
  githubData: {
    lastPush: string | null;
    daysSinceLastPush: number | null;
    stars: number | null;
    forks: number | null;
    openIssues: number | null;
    archived: boolean | null;
    language: string | null;
  } | null;
  websiteAlive: boolean | null;
  websiteData: {
    statusCode: number | null;
    responseTimeMs: number | null;
  } | null;
  score: number;
  status: "alive" | "dormant" | "abandoned";
  checkedAt: string;
}

const livenessCache = new Map<string, LivenessResult>();
const githubUrlToAgentId = new Map<string, string>();

let githubRequestsThisHour = 0;
let githubHourStart = Date.now();
const GITHUB_RATE_LIMIT = 55;

function resetGitHubRateLimitIfNeeded() {
  const now = Date.now();
  if (now - githubHourStart > 60 * 60 * 1000) {
    githubRequestsThisHour = 0;
    githubHourStart = now;
  }
}

function canMakeGitHubRequest(): boolean {
  resetGitHubRateLimitIfNeeded();
  return githubRequestsThisHour < GITHUB_RATE_LIMIT;
}

function extractGitHubRepo(url: string): { owner: string; repo: string } | null {
  try {
    const cleaned = url.replace(/\/$/, "").replace(/\.git$/, "");
    const match = cleaned.match(/github\.com\/([^\/]+)\/([^\/\?#]+)/);
    if (match) {
      return { owner: match[1], repo: match[2] };
    }
  } catch {}
  return null;
}

async function checkGitHubLiveness(githubUrl: string): Promise<LivenessResult["githubData"] & { alive: boolean }> {
  const repo = extractGitHubRepo(githubUrl);
  if (!repo) {
    return { alive: false, lastPush: null, daysSinceLastPush: null, stars: null, forks: null, openIssues: null, archived: null, language: null };
  }

  if (!canMakeGitHubRequest()) {
    console.log(`[Liveness] GitHub rate limit reached, skipping ${repo.owner}/${repo.repo}`);
    const agentId = githubUrlToAgentId.get(githubUrl);
    const cached = agentId ? livenessCache.get(agentId) : undefined;
    if (cached?.githubData) {
      return { alive: cached.githubAlive || false, ...cached.githubData };
    }
    return { alive: false, lastPush: null, daysSinceLastPush: null, stars: null, forks: null, openIssues: null, archived: null, language: null };
  }

  try {
    githubRequestsThisHour++;
    const response = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.repo}`, {
      headers: {
        "User-Agent": "ClawIndex/1.0",
        "Accept": "application/vnd.github.v3+json",
      },
    });

    if (!response.ok) {
      if (response.status === 404) {
        return { alive: false, lastPush: null, daysSinceLastPush: null, stars: null, forks: null, openIssues: null, archived: null, language: null };
      }
      if (response.status === 403) {
        console.log("[Liveness] GitHub API rate limited (403)");
        githubRequestsThisHour = GITHUB_RATE_LIMIT;
      }
      return { alive: false, lastPush: null, daysSinceLastPush: null, stars: null, forks: null, openIssues: null, archived: null, language: null };
    }

    const data: GitHubRepoData = await response.json();
    const lastPush = data.pushed_at;
    const daysSinceLastPush = Math.floor((Date.now() - new Date(lastPush).getTime()) / (1000 * 60 * 60 * 24));

    const alive = !data.archived && daysSinceLastPush <= 90;

    return {
      alive,
      lastPush,
      daysSinceLastPush,
      stars: data.stargazers_count,
      forks: data.forks_count,
      openIssues: data.open_issues_count,
      archived: data.archived,
      language: data.language,
    };
  } catch (error) {
    console.error(`[Liveness] GitHub check failed for ${githubUrl}:`, error);
    return { alive: false, lastPush: null, daysSinceLastPush: null, stars: null, forks: null, openIssues: null, archived: null, language: null };
  }
}

async function checkWebsiteLiveness(websiteUrl: string): Promise<LivenessResult["websiteData"] & { alive: boolean }> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    const start = Date.now();
    const response = await fetch(websiteUrl, {
      method: "HEAD",
      signal: controller.signal,
      headers: {
        "User-Agent": "ClawIndex/1.0 (liveness-check)",
      },
      redirect: "follow",
    });
    clearTimeout(timeout);

    const responseTimeMs = Date.now() - start;
    const alive = response.status >= 200 && response.status < 400;

    return {
      alive,
      statusCode: response.status,
      responseTimeMs,
    };
  } catch (error: any) {
    if (error.name === "AbortError") {
      return { alive: false, statusCode: null, responseTimeMs: 8000 };
    }

    try {
      const controller2 = new AbortController();
      const timeout2 = setTimeout(() => controller2.abort(), 8000);
      const start2 = Date.now();
      const response2 = await fetch(websiteUrl, {
        method: "GET",
        signal: controller2.signal,
        headers: {
          "User-Agent": "ClawIndex/1.0 (liveness-check)",
        },
        redirect: "follow",
      });
      clearTimeout(timeout2);
      const responseTimeMs2 = Date.now() - start2;
      return {
        alive: response2.status >= 200 && response2.status < 400,
        statusCode: response2.status,
        responseTimeMs: responseTimeMs2,
      };
    } catch {
      return { alive: false, statusCode: null, responseTimeMs: null };
    }
  }
}

function calculateLivenessScore(
  githubResult: { alive: boolean; daysSinceLastPush: number | null; archived: boolean | null } | null,
  websiteResult: { alive: boolean } | null,
  hasGithub: boolean,
  hasWebsite: boolean
): { score: number; status: "alive" | "dormant" | "abandoned" } {
  let score = 0;

  if (githubResult) {
    if (githubResult.archived) {
      score += 0;
    } else if (githubResult.alive && githubResult.daysSinceLastPush !== null) {
      if (githubResult.daysSinceLastPush <= 30) {
        score += 3;
      } else if (githubResult.daysSinceLastPush <= 90) {
        score += 2;
      }
    } else if (githubResult.daysSinceLastPush !== null && githubResult.daysSinceLastPush <= 180) {
      score += 1;
    }
  }

  if (websiteResult?.alive) {
    score += 2;
  }

  let status: "alive" | "dormant" | "abandoned";
  if (score >= 2) {
    status = "alive";
  } else if (score >= 1) {
    status = "dormant";
  } else {
    if (!hasGithub && !hasWebsite) {
      status = "alive";
    } else {
      status = "abandoned";
    }
  }

  return { score, status };
}

export async function checkAgentLiveness(agent: Agent): Promise<LivenessResult> {
  const cacheKey = agent.id;
  const cached = livenessCache.get(cacheKey);
  if (cached) {
    const cacheAge = Date.now() - new Date(cached.checkedAt).getTime();
    if (cacheAge < 10 * 60 * 1000) {
      return cached;
    }
  }

  let githubResult: Awaited<ReturnType<typeof checkGitHubLiveness>> | null = null;
  let websiteResult: Awaited<ReturnType<typeof checkWebsiteLiveness>> | null = null;

  if (agent.links.github) {
    githubUrlToAgentId.set(agent.links.github, agent.id);
    githubResult = await checkGitHubLiveness(agent.links.github);
  }

  if (agent.links.website) {
    websiteResult = await checkWebsiteLiveness(agent.links.website);
  }

  const { score, status } = calculateLivenessScore(
    githubResult ? { alive: githubResult.alive, daysSinceLastPush: githubResult.daysSinceLastPush, archived: githubResult.archived } : null,
    websiteResult ? { alive: websiteResult.alive } : null,
    !!agent.links.github,
    !!agent.links.website
  );

  const result: LivenessResult = {
    githubAlive: githubResult?.alive ?? null,
    githubData: githubResult ? {
      lastPush: githubResult.lastPush,
      daysSinceLastPush: githubResult.daysSinceLastPush,
      stars: githubResult.stars,
      forks: githubResult.forks,
      openIssues: githubResult.openIssues,
      archived: githubResult.archived,
      language: githubResult.language,
    } : null,
    websiteAlive: websiteResult?.alive ?? null,
    websiteData: websiteResult ? {
      statusCode: websiteResult.statusCode,
      responseTimeMs: websiteResult.responseTimeMs,
    } : null,
    score,
    status,
    checkedAt: new Date().toISOString(),
  };

  livenessCache.set(cacheKey, result);
  return result;
}

export async function checkAllAgentsLiveness(agents: Agent[]): Promise<Map<string, LivenessResult>> {
  console.log(`[Liveness] Starting liveness check for ${agents.length} agents...`);
  const results = new Map<string, LivenessResult>();

  const agentsWithLinks = agents.filter(a => a.links.github || a.links.website);
  console.log(`[Liveness] ${agentsWithLinks.length} agents have checkable links`);

  const batchSize = 5;
  let checked = 0;
  let alive = 0;
  let dormant = 0;
  let abandoned = 0;

  for (let i = 0; i < agentsWithLinks.length; i += batchSize) {
    const batch = agentsWithLinks.slice(i, i + batchSize);

    const batchResults = await Promise.allSettled(
      batch.map(agent => checkAgentLiveness(agent))
    );

    for (let j = 0; j < batch.length; j++) {
      const result = batchResults[j];
      if (result.status === "fulfilled") {
        results.set(batch[j].id, result.value);
        checked++;
        if (result.value.status === "alive") alive++;
        else if (result.value.status === "dormant") dormant++;
        else abandoned++;
      }
    }

    if (i + batchSize < agentsWithLinks.length) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }

  console.log(`[Liveness] Check complete: ${checked} checked - ${alive} alive, ${dormant} dormant, ${abandoned} abandoned`);
  return results;
}

export function applyLivenessToAgents(
  agents: Agent[],
  livenessResults: Map<string, LivenessResult>,
  twitterResults?: Map<string, TwitterProfileResult>
): Agent[] {
  return agents.map(agent => {
    const liveness = livenessResults.get(agent.id);
    const twitter = twitterResults?.get(agent.id);
    if (!liveness && !twitter) return agent;

    const seedSignal = agent.signalScore;
    const seedActivity = agent.activity24h;
    const seedReputation = agent.reputation;

    let livenessBonus = 0;
    let activityBoost = 0;
    let twitterAlive = false;

    if (liveness?.githubData) {
      const { stars, daysSinceLastPush, openIssues } = liveness.githubData;
      if (stars !== null) {
        if (stars >= 10000) livenessBonus += 5;
        else if (stars >= 1000) livenessBonus += 3;
        else if (stars >= 100) livenessBonus += 1;
      }
      if (daysSinceLastPush !== null) {
        if (daysSinceLastPush <= 1) { livenessBonus += 5; activityBoost = 10; }
        else if (daysSinceLastPush <= 7) { livenessBonus += 3; activityBoost = 5; }
        else if (daysSinceLastPush <= 30) { livenessBonus += 1; activityBoost = 2; }
      }
      if (openIssues !== null && openIssues > 10) {
        livenessBonus += 1;
      }
    }

    if (liveness?.websiteAlive) {
      livenessBonus += 3;
      activityBoost = Math.max(activityBoost, 5);
    }

    if (twitter?.found) {
      twitterAlive = true;
      const followers = twitter.followers || 0;
      if (followers >= 100000) livenessBonus += 8;
      else if (followers >= 10000) livenessBonus += 5;
      else if (followers >= 1000) livenessBonus += 3;
      else if (followers >= 100) livenessBonus += 1;

      if (twitter.isVerified) livenessBonus += 2;
      if (twitter.isAutomated) livenessBonus += 1;

      activityBoost = Math.max(activityBoost, 5);
    }

    let status: Agent["status"] = liveness?.status || agent.status;
    if (twitterAlive && status !== "alive") {
      status = "alive";
    }

    let penaltyFactor = 1.0;
    if (status === "dormant") {
      penaltyFactor = 0.9;
    } else if (status === "abandoned") {
      penaltyFactor = 0.7;
    }

    const signalScore = Math.min(100, Math.max(0,
      Math.round(seedSignal * penaltyFactor + livenessBonus)
    ));

    const activity24h = Math.min(100, Math.max(0,
      Math.round(seedActivity * penaltyFactor + activityBoost)
    ));

    const lastSeen = liveness?.githubData?.lastPush
      ? new Date(liveness.githubData.lastPush).toISOString()
      : agent.lastSeen;

    let risk: Agent["risk"] = agent.risk;
    if (status === "alive") risk = "low";
    else if (status === "abandoned") risk = "high";

    const updatedAgent: Agent = {
      ...agent,
      status,
      signalScore,
      activity24h,
      reputation: seedReputation,
      risk,
      lastSeen,
    };

    if (twitter?.found) {
      updatedAgent.interactionCount = twitter.followers || agent.interactionCount;
    }

    return updatedAgent;
  });
}

export function getLivenessCache(): Map<string, LivenessResult> {
  return livenessCache;
}

export function getLivenessStats(): {
  totalCached: number;
  alive: number;
  dormant: number;
  abandoned: number;
  githubChecked: number;
  websiteChecked: number;
  githubRequestsThisHour: number;
  githubRateLimit: number;
} {
  let alive = 0, dormant = 0, abandoned = 0;
  let githubChecked = 0, websiteChecked = 0;

  for (const result of Array.from(livenessCache.values())) {
    if (result.status === "alive") alive++;
    else if (result.status === "dormant") dormant++;
    else abandoned++;
    if (result.githubData) githubChecked++;
    if (result.websiteData) websiteChecked++;
  }

  return {
    totalCached: livenessCache.size,
    alive,
    dormant,
    abandoned,
    githubChecked,
    websiteChecked,
    githubRequestsThisHour,
    githubRateLimit: GITHUB_RATE_LIMIT,
  };
}
