import type { Agent } from "@shared/schema";

interface TwitterUserData {
  type: string;
  userName: string;
  url: string;
  id: string;
  name: string;
  isBlueVerified: boolean;
  verifiedType: string;
  profilePicture: string;
  coverPicture: string;
  description: string;
  location: string;
  followers: number;
  following: number;
  createdAt: string;
  favouritesCount: number;
  mediaCount: number;
  statusesCount: number;
  isAutomated: boolean;
  automatedBy: string;
  unavailable: boolean;
  message: string;
  unavailableReason: string;
}

export interface TwitterProfileResult {
  found: boolean;
  username: string;
  name: string | null;
  followers: number | null;
  following: number | null;
  tweetCount: number | null;
  isVerified: boolean;
  isAutomated: boolean;
  description: string | null;
  profilePicture: string | null;
  createdAt: string | null;
  checkedAt: string;
}

const twitterCache = new Map<string, TwitterProfileResult>();
const CACHE_TTL = 30 * 60 * 1000;

let requestsThisMinute = 0;
let minuteStart = Date.now();
const RATE_LIMIT_PER_MINUTE = 50;

function resetRateLimitIfNeeded() {
  if (Date.now() - minuteStart > 60 * 1000) {
    requestsThisMinute = 0;
    minuteStart = Date.now();
  }
}

function canMakeRequest(): boolean {
  resetRateLimitIfNeeded();
  return requestsThisMinute < RATE_LIMIT_PER_MINUTE;
}

function extractUsername(xUrl: string): string | null {
  try {
    const cleaned = xUrl.replace(/\/$/, "");
    const match = cleaned.match(/(?:x\.com|twitter\.com)\/([^\/\?#]+)/);
    if (match && match[1] !== "intent" && match[1] !== "share") {
      return match[1].replace(/^@/, "");
    }
  } catch {}
  return null;
}

async function fetchTwitterProfile(username: string): Promise<TwitterProfileResult> {
  const apiKey = process.env.TWITTER_API_KEY;
  if (!apiKey) {
    return {
      found: false, username, name: null, followers: null, following: null,
      tweetCount: null, isVerified: false, isAutomated: false,
      description: null, profilePicture: null, createdAt: null,
      checkedAt: new Date().toISOString(),
    };
  }

  if (!canMakeRequest()) {
    console.log(`[Twitter] Rate limit reached, skipping @${username}`);
    const cached = twitterCache.get(username);
    if (cached) return cached;
    return {
      found: false, username, name: null, followers: null, following: null,
      tweetCount: null, isVerified: false, isAutomated: false,
      description: null, profilePicture: null, createdAt: null,
      checkedAt: new Date().toISOString(),
    };
  }

  try {
    requestsThisMinute++;
    const response = await fetch(
      `https://api.twitterapi.io/twitter/user/info?userName=${encodeURIComponent(username)}`,
      {
        headers: {
          "X-API-Key": apiKey,
        },
      }
    );

    if (!response.ok) {
      console.log(`[Twitter] API error for @${username}: ${response.status}`);
      return {
        found: false, username, name: null, followers: null, following: null,
        tweetCount: null, isVerified: false, isAutomated: false,
        description: null, profilePicture: null, createdAt: null,
        checkedAt: new Date().toISOString(),
      };
    }

    const json = await response.json();
    if (json.status !== "success" || !json.data) {
      return {
        found: false, username, name: null, followers: null, following: null,
        tweetCount: null, isVerified: false, isAutomated: false,
        description: null, profilePicture: null, createdAt: null,
        checkedAt: new Date().toISOString(),
      };
    }

    const user: TwitterUserData = json.data;

    if (user.unavailable) {
      return {
        found: false, username, name: user.name || null, followers: null,
        following: null, tweetCount: null, isVerified: false, isAutomated: false,
        description: null, profilePicture: null, createdAt: null,
        checkedAt: new Date().toISOString(),
      };
    }

    return {
      found: true,
      username: user.userName || username,
      name: user.name || null,
      followers: user.followers ?? null,
      following: user.following ?? null,
      tweetCount: user.statusesCount ?? null,
      isVerified: user.isBlueVerified || false,
      isAutomated: user.isAutomated || false,
      description: user.description || null,
      profilePicture: user.profilePicture || null,
      createdAt: user.createdAt || null,
      checkedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error(`[Twitter] Fetch failed for @${username}:`, error);
    return {
      found: false, username, name: null, followers: null, following: null,
      tweetCount: null, isVerified: false, isAutomated: false,
      description: null, profilePicture: null, createdAt: null,
      checkedAt: new Date().toISOString(),
    };
  }
}

export async function checkTwitterProfile(xUrl: string): Promise<TwitterProfileResult | null> {
  const username = extractUsername(xUrl);
  if (!username) return null;

  const cached = twitterCache.get(username);
  if (cached) {
    const cacheAge = Date.now() - new Date(cached.checkedAt).getTime();
    if (cacheAge < CACHE_TTL) {
      return cached;
    }
  }

  const result = await fetchTwitterProfile(username);
  twitterCache.set(username, result);
  return result;
}

export async function checkAllAgentsTwitter(agents: Agent[]): Promise<Map<string, TwitterProfileResult>> {
  const results = new Map<string, TwitterProfileResult>();
  const agentsWithX = agents.filter(a => a.links.x);

  if (agentsWithX.length === 0) return results;

  console.log(`[Twitter] Checking ${agentsWithX.length} agents with X/Twitter profiles...`);

  let found = 0;
  let notFound = 0;

  for (const agent of agentsWithX) {
    const result = await checkTwitterProfile(agent.links.x!);
    if (result) {
      results.set(agent.id, result);
      if (result.found) {
        found++;
        console.log(`[Twitter] @${result.username}: ${result.followers?.toLocaleString()} followers, ${result.tweetCount?.toLocaleString()} tweets${result.isVerified ? " [verified]" : ""}${result.isAutomated ? " [automated]" : ""}`);
      } else {
        notFound++;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  console.log(`[Twitter] Check complete: ${found} found, ${notFound} not found`);
  return results;
}

export function getTwitterCache(): Map<string, TwitterProfileResult> {
  return twitterCache;
}

export function getTwitterStats(): {
  totalCached: number;
  found: number;
  notFound: number;
  totalFollowers: number;
  requestsThisMinute: number;
} {
  let found = 0, notFound = 0, totalFollowers = 0;
  for (const result of Array.from(twitterCache.values())) {
    if (result.found) {
      found++;
      totalFollowers += result.followers || 0;
    } else {
      notFound++;
    }
  }
  return { totalCached: twitterCache.size, found, notFound, totalFollowers, requestsThisMinute };
}
