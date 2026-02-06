import { postTweet, hasTwitterCredentials, type PostTweetResult } from "./twitter-poster";
import { generateTweet, getNextTweetType, type TweetType, type GeneratedTweet } from "./tweet-generator";
import { getCachedAgents } from "./cron";

const AUTO_POST_INTERVAL_MS = 60 * 60 * 1000;
const MAX_HISTORY = 100;

export interface PostHistoryEntry {
  id: number;
  tweetType: TweetType;
  text: string;
  result: PostTweetResult;
  triggeredBy: "auto" | "manual";
  createdAt: string;
}

let autoPostEnabled = false;
let autoPostInterval: ReturnType<typeof setInterval> | null = null;
let postHistory: PostHistoryEntry[] = [];
let nextPostId = 1;
let lastAutoPost: Date | null = null;

export function isAutoPostEnabled(): boolean {
  return autoPostEnabled;
}

export function getPostHistory(): PostHistoryEntry[] {
  return [...postHistory].reverse();
}

export function getAutoPostStatus() {
  return {
    enabled: autoPostEnabled,
    hasCredentials: hasTwitterCredentials(),
    lastAutoPost: lastAutoPost?.toISOString() || null,
    nextAutoPost: autoPostEnabled && lastAutoPost
      ? new Date(lastAutoPost.getTime() + AUTO_POST_INTERVAL_MS).toISOString()
      : null,
    intervalMinutes: AUTO_POST_INTERVAL_MS / 60000,
    totalPosts: postHistory.length,
    successfulPosts: postHistory.filter((p) => p.result.success).length,
    failedPosts: postHistory.filter((p) => !p.result.success).length,
  };
}

function addToHistory(entry: Omit<PostHistoryEntry, "id">): PostHistoryEntry {
  const full: PostHistoryEntry = { ...entry, id: nextPostId++ };
  postHistory.push(full);
  if (postHistory.length > MAX_HISTORY) {
    postHistory = postHistory.slice(-MAX_HISTORY);
  }
  return full;
}

export async function executePost(
  triggeredBy: "auto" | "manual",
  tweetType?: TweetType
): Promise<PostHistoryEntry> {
  const agents = getCachedAgents();
  const type = tweetType || getNextTweetType();

  if (agents.length === 0) {
    const entry = addToHistory({
      tweetType: type,
      text: "",
      result: {
        success: false,
        error: "No agents data available yet",
        timestamp: new Date().toISOString(),
      },
      triggeredBy,
      createdAt: new Date().toISOString(),
    });
    return entry;
  }

  const tweet = generateTweet(type, agents);
  console.log(`[AutoPoster] Posting ${type} tweet (${triggeredBy}): ${tweet.text.slice(0, 60)}...`);

  const result = await postTweet(tweet.text);

  const entry = addToHistory({
    tweetType: type,
    text: tweet.text,
    result,
    triggeredBy,
    createdAt: new Date().toISOString(),
  });

  if (triggeredBy === "auto") {
    lastAutoPost = new Date();
  }

  if (result.success) {
    console.log(`[AutoPoster] Tweet posted successfully! ${result.tweetUrl}`);
  } else {
    console.error(`[AutoPoster] Tweet failed: ${result.error}`);
  }

  return entry;
}

export function previewTweet(tweetType?: TweetType): GeneratedTweet | null {
  const agents = getCachedAgents();
  if (agents.length === 0) return null;
  const type = tweetType || getNextTweetType();
  return generateTweet(type, agents);
}

export function startAutoPost(): { success: boolean; message: string } {
  if (!hasTwitterCredentials()) {
    return { success: false, message: "Missing X/Twitter API credentials" };
  }

  if (autoPostInterval) {
    return { success: false, message: "Auto-posting is already running" };
  }

  autoPostEnabled = true;

  autoPostInterval = setInterval(() => {
    executePost("auto").catch((err) => {
      console.error("[AutoPoster] Auto-post failed:", err);
    });
  }, AUTO_POST_INTERVAL_MS);

  console.log(`[AutoPoster] Started auto-posting every ${AUTO_POST_INTERVAL_MS / 60000} minutes`);
  return { success: true, message: `Auto-posting started (every ${AUTO_POST_INTERVAL_MS / 60000} min)` };
}

export function stopAutoPost(): { success: boolean; message: string } {
  if (autoPostInterval) {
    clearInterval(autoPostInterval);
    autoPostInterval = null;
  }
  autoPostEnabled = false;
  console.log("[AutoPoster] Auto-posting stopped");
  return { success: true, message: "Auto-posting stopped" };
}
