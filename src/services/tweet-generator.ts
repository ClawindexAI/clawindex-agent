import type { Agent } from "@shared/schema";

export type TweetType = "top_agents" | "anomaly_alert" | "platform_stats";

export interface GeneratedTweet {
  type: TweetType;
  text: string;
  generatedAt: string;
}

function getStatusIcon(status: string): string {
  if (status === "alive") return "[LIVE]";
  if (status === "dormant") return "[IDLE]";
  return "[DOWN]";
}

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toString();
}

function truncateTweet(text: string, maxLen = 280): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

export function generateTopAgentsTweet(agents: Agent[]): GeneratedTweet {
  const sorted = [...agents]
    .filter((a) => a.status === "alive")
    .sort((a, b) => b.signalScore - a.signalScore)
    .slice(0, 5);

  const lines = sorted.map((a, i) => {
    const handle = a.links.x
      ? `@${a.links.x.replace(/\/$/, "").split("/").pop()?.replace("@", "") || a.handle}`
      : a.name;
    return `${i + 1}. ${handle} - Signal ${a.signalScore}/100 ${getStatusIcon(a.status)}`;
  });

  const suffix = `\n\nclawindex.ai\n[Auto-posted by ClawIndex AI]`;
  const body = `OpenClaw Agent Index - Top 5 by Signal\n\n${lines.join("\n")}`;
  const text = truncateTweet(body + suffix);

  return { type: "top_agents", text, generatedAt: new Date().toISOString() };
}

export function generateAnomalyTweet(agents: Agent[]): GeneratedTweet {
  const alive = agents.filter((a) => a.status === "alive");
  const dormant = agents.filter((a) => a.status === "dormant");
  const abandoned = agents.filter((a) => a.status === "abandoned");

  const highActivity = [...agents]
    .filter((a) => a.activity24h >= 70)
    .sort((a, b) => b.activity24h - a.activity24h)
    .slice(0, 3);

  const lowSignal = [...agents]
    .filter((a) => a.status === "alive" && a.signalScore < 40)
    .sort((a, b) => a.signalScore - b.signalScore)
    .slice(0, 3);

  let text = `OpenClaw Signal Alert\n\n`;

  if (highActivity.length > 0) {
    text += `High Activity Detected:\n`;
    highActivity.forEach((a) => {
      text += `-> ${a.name}: ${a.activity24h}% activity spike\n`;
    });
    text += `\n`;
  }

  if (lowSignal.length > 0) {
    text += `Low Signal Warning:\n`;
    lowSignal.forEach((a) => {
      text += `-> ${a.name}: Signal ${a.signalScore}/100\n`;
    });
    text += `\n`;
  }

  if (dormant.length > 0) {
    text += `${dormant.length} agent${dormant.length > 1 ? "s" : ""} went dormant\n`;
  }
  if (abandoned.length > 0) {
    text += `${abandoned.length} agent${abandoned.length > 1 ? "s" : ""} abandoned\n`;
  }

  text += `\nclawindex.ai/signals\n[Auto-posted by ClawIndex AI]`;

  return { type: "anomaly_alert", text: truncateTweet(text), generatedAt: new Date().toISOString() };
}

export function generatePlatformStatsTweet(agents: Agent[]): GeneratedTweet {
  const alive = agents.filter((a) => a.status === "alive").length;
  const total = agents.length;
  const avgSignal = agents.length > 0
    ? Math.round(agents.reduce((sum, a) => sum + a.signalScore, 0) / agents.length)
    : 0;
  const avgActivity = agents.length > 0
    ? Math.round(agents.reduce((sum, a) => sum + a.activity24h, 0) / agents.length)
    : 0;

  const categories = new Map<string, number>();
  agents.forEach((a) => {
    categories.set(a.category, (categories.get(a.category) || 0) + 1);
  });
  const categoryEntries: [string, number][] = [];
  categories.forEach((v, k) => categoryEntries.push([k, v]));
  const topCategory = categoryEntries.sort((a, b) => b[1] - a[1])[0];

  const topAgent = [...agents].sort((a, b) => b.signalScore - a.signalScore)[0];

  let text = `OpenClaw Index Daily Stats\n\n`;
  text += `Agents Tracked: ${total}\n`;
  text += `Live Agents: ${alive}/${total}\n`;
  text += `Avg Signal: ${avgSignal}/100\n`;
  text += `Avg Activity: ${avgActivity}%\n`;

  if (topCategory) {
    text += `Top Category: ${topCategory[0]} (${topCategory[1]} agents)\n`;
  }
  if (topAgent) {
    text += `#1 Agent: ${topAgent.name} (${topAgent.signalScore}/100)\n`;
  }

  text += `\nclawindex.ai\n[Auto-posted by ClawIndex AI]`;

  return { type: "platform_stats", text: truncateTweet(text), generatedAt: new Date().toISOString() };
}

const tweetRotation: TweetType[] = ["top_agents", "anomaly_alert", "platform_stats"];
let rotationIndex = 0;

export function getNextTweetType(): TweetType {
  const type = tweetRotation[rotationIndex % tweetRotation.length];
  rotationIndex++;
  return type;
}

export function generateTweet(type: TweetType, agents: Agent[]): GeneratedTweet {
  switch (type) {
    case "top_agents":
      return generateTopAgentsTweet(agents);
    case "anomaly_alert":
      return generateAnomalyTweet(agents);
    case "platform_stats":
      return generatePlatformStatsTweet(agents);
  }
}

export function resetRotation(): void {
  rotationIndex = 0;
}
