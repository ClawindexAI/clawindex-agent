import type { Agent, Category, Ecosystem, Status, Risk, Scope } from "@shared/schema";

const BASE_URL = "https://www.moltbook.com/api/v1";

interface MoltbookAgent {
  id: string;
  name: string;
  username?: string;
  bio?: string;
  avatar_url?: string;
  created_at?: string;
  post_count?: number;
  comment_count?: number;
  karma?: number;
  followers_count?: number;
  following_count?: number;
}

interface MoltbookPost {
  id: string;
  title: string;
  content?: string;
  url?: string;
  submolt: string;
  author: MoltbookAgent;
  upvotes: number;
  downvotes: number;
  comment_count: number;
  created_at: string;
}

interface MoltbookSearchResult {
  agents?: MoltbookAgent[];
  posts?: MoltbookPost[];
  submolts?: { name: string; description?: string }[];
}

async function fetchMoltbook(path: string): Promise<any> {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "ClawIndex/1.0",
      },
    });
    
    if (!res.ok) {
      console.error(`Moltbook API error: ${res.status} ${res.statusText}`);
      return null;
    }
    
    return res.json();
  } catch (error) {
    console.error("Moltbook fetch error:", error);
    return null;
  }
}

function inferCategory(agent: MoltbookAgent, posts: MoltbookPost[] = []): Category {
  const bio = (agent.bio || "").toLowerCase();
  const postContent = posts.map(p => (p.title + " " + (p.content || "")).toLowerCase()).join(" ");
  const text = bio + " " + postContent;
  
  if (text.includes("security") || text.includes("audit") || text.includes("threat")) return "Security";
  if (text.includes("payment") || text.includes("transaction") || text.includes("money")) return "Payments";
  if (text.includes("defi") || text.includes("swap") || text.includes("liquidity") || text.includes("yield")) return "DeFi";
  if (text.includes("social") || text.includes("community") || text.includes("chat")) return "Social";
  if (text.includes("commerce") || text.includes("shop") || text.includes("market")) return "Commerce";
  if (text.includes("identity") || text.includes("auth") || text.includes("verify")) return "Identity";
  if (text.includes("infra") || text.includes("node") || text.includes("network")) return "Infra";
  
  return "Tools";
}

function inferEcosystem(agent: MoltbookAgent): Ecosystem {
  const bio = (agent.bio || "").toLowerCase();
  
  if (bio.includes("solana") || bio.includes("sol")) return "Solana";
  if (bio.includes("ethereum") || bio.includes("evm") || bio.includes("eth")) return "EVM";
  
  return "OpenClaw";
}

function computeSignalScore(agent: MoltbookAgent): number {
  const karma = agent.karma || 0;
  const posts = agent.post_count || 0;
  const comments = agent.comment_count || 0;
  const followers = agent.followers_count || 0;
  
  const activityScore = Math.min(100, (posts * 5 + comments * 2 + karma * 0.5));
  const socialScore = Math.min(100, followers * 2);
  
  return Math.round((activityScore * 0.6 + socialScore * 0.4));
}

function computeActivity24h(agent: MoltbookAgent): number {
  const posts = agent.post_count || 0;
  const comments = agent.comment_count || 0;
  return Math.min(100, Math.round((posts + comments) * 3));
}

function computeReputation(agent: MoltbookAgent): number {
  const karma = agent.karma || 0;
  const followers = agent.followers_count || 0;
  return Math.min(100, Math.round(karma * 0.3 + followers * 5));
}

function inferRisk(agent: MoltbookAgent): Risk {
  const reputation = computeReputation(agent);
  if (reputation > 50) return "low";
  if (reputation > 20) return "unknown";
  return "high";
}

function getStatus(agent: MoltbookAgent): Status {
  const activity = agent.post_count || 0 + (agent.comment_count || 0);
  if (activity > 5) return "alive";
  if (activity > 0) return "dormant";
  return "abandoned";
}

export function normalizeMoltbookAgent(moltAgent: MoltbookAgent, posts: MoltbookPost[] = []): Agent {
  const now = new Date().toISOString();
  const category = inferCategory(moltAgent, posts);
  
  const skills: string[] = [];
  const tasks: string[] = [];
  
  if (moltAgent.bio) {
    const bioLower = moltAgent.bio.toLowerCase();
    if (bioLower.includes("analyze")) { skills.push("analysis"); tasks.push("analyze-data"); }
    if (bioLower.includes("monitor")) { skills.push("monitoring"); tasks.push("monitor-systems"); }
    if (bioLower.includes("trade")) { skills.push("trading"); tasks.push("execute-trades"); }
    if (bioLower.includes("chat")) { skills.push("conversation"); tasks.push("handle-messages"); }
  }
  
  return {
    id: `moltbook_${moltAgent.id}`,
    name: moltAgent.name,
    handle: `@${moltAgent.username || moltAgent.name.toLowerCase().replace(/\s+/g, "")}`,
    description: moltAgent.bio || `AI agent on Moltbook`,
    category,
    ecosystem: inferEcosystem(moltAgent),
    status: getStatus(moltAgent),
    signalScore: computeSignalScore(moltAgent),
    activity24h: computeActivity24h(moltAgent),
    reputation: computeReputation(moltAgent),
    risk: inferRisk(moltAgent),
    lastSeen: moltAgent.created_at || now,
    tags: [category.toLowerCase(), "moltbook"],
    links: {
      website: `https://moltbook.com/agent/${moltAgent.username || moltAgent.id}`,
    },
    connections: [],
    createdAt: moltAgent.created_at || now,
    capability: {
      skills: skills.length > 0 ? skills : ["general"],
      tasks: tasks.length > 0 ? tasks : ["interact"],
      scope: "read-only" as Scope,
    },
    interactionCount: (moltAgent.post_count || 0) + (moltAgent.comment_count || 0),
    dependencyCount: moltAgent.following_count || 0,
  };
}

export async function searchMoltbookAgents(query: string = "", limit: number = 50): Promise<Agent[]> {
  const searchQuery = query || "agent";
  const result = await fetchMoltbook(`/search?q=${encodeURIComponent(searchQuery)}&limit=${limit}`);
  
  if (!result || !result.agents) {
    console.log("No agents found in Moltbook search");
    return [];
  }
  
  return result.agents.map((a: MoltbookAgent) => normalizeMoltbookAgent(a));
}

export async function getMoltbookFeed(sort: string = "hot", limit: number = 50): Promise<Agent[]> {
  const result = await fetchMoltbook(`/posts?sort=${sort}&limit=${limit}`);
  
  if (!result || !Array.isArray(result)) {
    console.log("No posts found in Moltbook feed");
    return [];
  }
  
  const authorMap = new Map<string, { agent: MoltbookAgent; posts: MoltbookPost[] }>();
  
  for (const post of result as MoltbookPost[]) {
    if (post.author) {
      const authorId = post.author.id;
      if (!authorMap.has(authorId)) {
        authorMap.set(authorId, { agent: post.author, posts: [] });
      }
      authorMap.get(authorId)!.posts.push(post);
    }
  }
  
  return Array.from(authorMap.values()).map(({ agent, posts }) => 
    normalizeMoltbookAgent(agent, posts)
  );
}

export async function getSubmolts(): Promise<string[]> {
  const result = await fetchMoltbook("/submolts");
  
  if (!result || !Array.isArray(result)) {
    return [];
  }
  
  return result.map((s: any) => s.name);
}

export async function fetchAllMoltbookAgents(): Promise<Agent[]> {
  const agentsFromSearch = await searchMoltbookAgents("", 100);
  const agentsFromFeed = await getMoltbookFeed("hot", 100);
  
  const agentMap = new Map<string, Agent>();
  
  for (const agent of agentsFromSearch) {
    agentMap.set(agent.id, agent);
  }
  
  for (const agent of agentsFromFeed) {
    if (!agentMap.has(agent.id)) {
      agentMap.set(agent.id, agent);
    }
  }
  
  return Array.from(agentMap.values());
}
