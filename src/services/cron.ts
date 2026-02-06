import { ingestFromAllSources, type IngestionSource } from "./ingestion";
import { checkAllAgentsLiveness, applyLivenessToAgents, getLivenessStats } from "./liveness";
import { checkAllAgentsTwitter, getTwitterStats, type TwitterProfileResult } from "./twitterapi";
import { getOpenClawAgents } from "./openclaw-agents";
import type { Agent } from "@shared/schema";

const REFRESH_INTERVAL_MS = 15 * 60 * 1000;
const LIVENESS_CHECK_INTERVAL_MS = 10 * 60 * 1000;

let cachedAgents: Agent[] = [];
let lastRefresh: Date | null = null;
let lastLivenessCheck: Date | null = null;
let lastTwitterCheck: Date | null = null;
let lastTwitterResults: Map<string, TwitterProfileResult> = new Map();
let isRefreshing = false;
let initialized = false;

const sources: IngestionSource[] = [];

export function getCachedAgents(): Agent[] {
  return cachedAgents;
}

export function setCachedAgents(agents: Agent[]): void {
  cachedAgents = agents;
  initialized = true;
}

export function initializeWithRealData(): void {
  if (!initialized) {
    cachedAgents = getOpenClawAgents();
    initialized = true;
    console.log(`[Cron] Initialized with ${cachedAgents.length} real OpenClaw ecosystem agents`);
  }
}

export function getLastRefresh(): Date | null {
  return lastRefresh;
}

export function isCurrentlyRefreshing(): boolean {
  return isRefreshing;
}

export async function refreshAgents(): Promise<{ added: number; updated: number; total: number }> {
  if (isRefreshing) {
    console.log("[Cron] Refresh already in progress, skipping...");
    return { added: 0, updated: 0, total: cachedAgents.length };
  }
  
  isRefreshing = true;
  console.log("[Cron] Starting agent refresh...");
  
  try {
    if (sources.length > 0) {
      const result = await ingestFromAllSources(cachedAgents, sources);
      cachedAgents = result.agents;
      
      let totalAdded = 0;
      let totalUpdated = 0;
      
      for (const [source, stats] of Object.entries(result.stats)) {
        console.log(`[Cron] ${source}: +${stats.added} added, ~${stats.updated} updated`);
        totalAdded += stats.added;
        totalUpdated += stats.updated;
      }
      
      console.log(`[Cron] Refresh complete. Total agents: ${cachedAgents.length}`);
      
      if (cachedAgents.length > 0) {
        await runLivenessCheck();
      }
      
      return { added: totalAdded, updated: totalUpdated, total: cachedAgents.length };
    } else {
      lastRefresh = new Date();
      
      if (cachedAgents.length > 0) {
        await runLivenessCheck();
      }
      
      return { added: 0, updated: 0, total: cachedAgents.length };
    }
  } catch (error) {
    console.error("[Cron] Refresh failed:", error);
    throw error;
  } finally {
    isRefreshing = false;
  }
}

export async function runLivenessCheck(): Promise<void> {
  if (cachedAgents.length === 0) {
    console.log("[Cron] No agents to check liveness for");
    return;
  }

  console.log("[Cron] Starting liveness check...");
  try {
    const livenessResults = await checkAllAgentsLiveness(cachedAgents);

    try {
      lastTwitterResults = await checkAllAgentsTwitter(cachedAgents);
      lastTwitterCheck = new Date();
      const tStats = getTwitterStats();
      console.log(`[Cron] Twitter check: ${tStats.found} profiles found, ${tStats.totalFollowers.toLocaleString()} total followers`);
    } catch (twitterError) {
      console.error("[Cron] Twitter check failed (continuing without):", twitterError);
    }

    cachedAgents = applyLivenessToAgents(cachedAgents, livenessResults, lastTwitterResults);
    lastLivenessCheck = new Date();
    
    const stats = getLivenessStats();
    console.log(`[Cron] Liveness check complete: ${stats.alive} alive, ${stats.dormant} dormant, ${stats.abandoned} abandoned`);
    console.log(`[Cron] GitHub API usage: ${stats.githubRequestsThisHour}/${stats.githubRateLimit} this hour`);
  } catch (error) {
    console.error("[Cron] Liveness check failed:", error);
  }
}

export function getLastLivenessCheck(): Date | null {
  return lastLivenessCheck;
}

let cronInterval: ReturnType<typeof setInterval> | null = null;
let livenessInterval: ReturnType<typeof setInterval> | null = null;

export function startCronJob(): void {
  if (cronInterval) {
    console.log("[Cron] Cron job already running");
    return;
  }
  
  console.log(`[Cron] Starting cron job (refresh: ${REFRESH_INTERVAL_MS / 1000}s, liveness: ${LIVENESS_CHECK_INTERVAL_MS / 1000}s)`);
  
  refreshAgents().catch(console.error);
  
  cronInterval = setInterval(() => {
    refreshAgents().catch(console.error);
  }, REFRESH_INTERVAL_MS);

  livenessInterval = setInterval(() => {
    if (!isRefreshing && cachedAgents.length > 0) {
      runLivenessCheck().catch(console.error);
    }
  }, LIVENESS_CHECK_INTERVAL_MS);
}

export function stopCronJob(): void {
  if (cronInterval) {
    clearInterval(cronInterval);
    cronInterval = null;
  }
  if (livenessInterval) {
    clearInterval(livenessInterval);
    livenessInterval = null;
  }
  console.log("[Cron] Cron jobs stopped");
}
