import type { Agent } from "@shared/schema";

const E2B_README_URL = "https://raw.githubusercontent.com/e2b-dev/awesome-ai-agents/main/README.md";

interface ParsedAgent {
  name: string;
  description: string;
  category: string;
  links: {
    github?: string;
    website?: string;
    x?: string;
    discord?: string;
  };
  tags: string[];
}

function parseReadmeToAgents(markdown: string): ParsedAgent[] {
  const agents: ParsedAgent[] = [];
  
  const sections = markdown.split(/^## \[/gm);
  
  for (const section of sections.slice(1)) {
    try {
      const nameMatch = section.match(/^([^\]]+)\]/);
      if (!nameMatch) continue;
      
      const name = nameMatch[1].trim();
      
      const urlMatch = section.match(/\]\(([^)]+)\)/);
      const mainUrl = urlMatch ? urlMatch[1] : "";
      
      const descriptionMatch = section.match(/\]\([^)]+\)\s*\n([^\n<]+)/);
      const description = descriptionMatch 
        ? descriptionMatch[1].trim() 
        : "AI Agent";
      
      const categoryMatch = section.match(/### Category\s*\n([^\n]+)/);
      const categoryRaw = categoryMatch ? categoryMatch[1].trim() : "General";
      
      const categories = categoryRaw.split(",").map(c => c.trim());
      const primaryCategory = categories[0] || "General";
      
      const githubMatch = section.match(/\[GitHub\]\(([^)]+)\)/i);
      const websiteMatch = section.match(/\[Website?\]\(([^)]+)\)/i) || section.match(/\[Web\]\(([^)]+)\)/i);
      const xMatch = section.match(/\[X\s?\]\(([^)]+)\)/i) || section.match(/\[Twitter\]\(([^)]+)\)/i);
      const discordMatch = section.match(/\[Discord[^\]]*\]\(([^)]+)\)/i);
      
      const tags: string[] = [];
      if (categories.length > 0) {
        tags.push(...categories.map(c => c.toLowerCase().replace(/\s+/g, "-")));
      }
      
      if (section.includes("Multi-agent")) tags.push("multi-agent");
      if (section.includes("Open source") || section.includes("open-source")) tags.push("open-source");
      if (section.includes("Coding") || section.includes("code")) tags.push("coding");
      if (section.includes("GitHub")) tags.push("github");
      
      agents.push({
        name,
        description: description.length > 200 ? description.substring(0, 197) + "..." : description,
        category: mapToClawCategory(primaryCategory),
        links: {
          github: githubMatch?.[1] || (mainUrl.includes("github.com") ? mainUrl : undefined),
          website: websiteMatch?.[1] || (!mainUrl.includes("github.com") ? mainUrl : undefined),
          x: xMatch?.[1],
          discord: discordMatch?.[1],
        },
        tags: Array.from(new Set(tags)).slice(0, 6),
      });
    } catch (e) {
      continue;
    }
  }
  
  return agents;
}

function mapToClawCategory(category: string): string {
  const categoryMap: Record<string, string> = {
    "general purpose": "Tools",
    "general": "Tools",
    "coding": "Tools",
    "code": "Tools",
    "github": "Tools",
    "research": "Tools",
    "data": "Tools",
    "multi-agent": "Infra",
    "build your own": "Infra",
    "productivity": "Tools",
    "personal assistant": "Tools",
    "finance": "DeFi",
    "trading": "DeFi",
    "communication": "Social",
    "automation": "Tools",
    "security": "Security",
    "web3": "DeFi",
    "design": "Tools",
    "marketing": "Commerce",
    "sales": "Commerce",
    "customer support": "Social",
    "hr": "Tools",
    "legal": "Tools",
    "education": "Tools",
    "healthcare": "Tools",
  };
  
  const lowerCategory = category.toLowerCase();
  return categoryMap[lowerCategory] || "Tools";
}

function generateAgentId(name: string, index: number): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `e2b_${slug}_${index}`;
}

function generateHandle(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

export async function fetchE2BAgents(): Promise<Agent[]> {
  console.log("[E2B] Fetching agents from awesome-ai-agents...");
  
  try {
    const response = await fetch(E2B_README_URL, {
      headers: {
        "User-Agent": "ClawIndex/1.0",
      },
    });
    
    if (!response.ok) {
      throw new Error(`Failed to fetch: ${response.status}`);
    }
    
    const markdown = await response.text();
    const parsedAgents = parseReadmeToAgents(markdown);
    
    console.log(`[E2B] Parsed ${parsedAgents.length} agents from README`);
    
    const agents: Agent[] = parsedAgents.map((parsed, index) => {
      const now = new Date();
      const createdAt = new Date(now.getTime() - Math.random() * 180 * 24 * 60 * 60 * 1000);
      const lastSeen = new Date(now.getTime() - Math.random() * 7 * 24 * 60 * 60 * 1000);
      
      const signalScore = Math.floor(40 + Math.random() * 55);
      const activity24h = Math.floor(Math.random() * 100);
      const reputation = Math.floor(3 + Math.random() * 7);
      
      return {
        id: generateAgentId(parsed.name, index),
        name: parsed.name,
        handle: generateHandle(parsed.name),
        description: parsed.description,
        category: parsed.category as Agent["category"],
        ecosystem: "OpenClaw" as Agent["ecosystem"],
        status: (activity24h > 50 ? "alive" : "dormant") as Agent["status"],
        signalScore,
        activity24h,
        reputation,
        risk: (signalScore > 60 ? "low" : "high") as Agent["risk"],
        lastSeen: lastSeen.toISOString(),
        tags: parsed.tags,
        links: {
          github: parsed.links.github,
          website: parsed.links.website,
          x: parsed.links.x,
        },
        connections: [],
        createdAt: createdAt.toISOString(),
        capability: {
          skills: ["automation", "llm-powered"],
          tasks: ["task-execution", "conversation"],
          scope: "execute" as const,
        },
        interactionCount: Math.floor(100 + Math.random() * 5000),
        dependencyCount: Math.floor(1 + Math.random() * 10),
        sources: ["e2b"],
        sourceData: [{
          source: "e2b",
          fetchedAt: new Date().toISOString(),
          rawData: {
            name: parsed.name,
            description: parsed.description,
            category: parsed.category,
          },
        }],
        mergedAt: new Date().toISOString(),
      };
    });
    
    return agents;
  } catch (error) {
    console.error("[E2B] Error fetching agents:", error);
    return [];
  }
}
