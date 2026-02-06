import type { Agent, Scope } from "@shared/schema";

export interface IngestionSource {
  name: string;
  fetch: () => Promise<Agent[]>;
}

function normalizeHandle(handle: string): string {
  return handle.toLowerCase().replace(/^@/, "").trim();
}

const SCOPE_PRIORITY: Record<Scope, number> = {
  "read-only": 1,
  "verify": 2,
  "execute": 3,
  "sign": 4,
};

function getScopeWithHigherPrivilege(scope1: Scope, scope2: Scope): Scope {
  return SCOPE_PRIORITY[scope1] >= SCOPE_PRIORITY[scope2] ? scope1 : scope2;
}

function mergeAgents(existing: Agent, incoming: Agent, sourceName: string): Agent {
  const now = new Date().toISOString();
  
  const existingSources = existing.sources || ["mock"];
  const newSources = existingSources.includes(sourceName) 
    ? existingSources 
    : [...existingSources, sourceName];
  
  const existingSourceData = existing.sourceData || [];
  const incomingRawData = {
    name: incoming.name,
    handle: incoming.handle,
    description: incoming.description,
    signalScore: incoming.signalScore,
    activity24h: incoming.activity24h,
    reputation: incoming.reputation,
  };
  const newSourceData = [
    ...existingSourceData.filter(sd => sd.source !== sourceName),
    { source: sourceName, fetchedAt: now, rawData: incomingRawData }
  ];
  
  const mergedTags = Array.from(new Set([...existing.tags, ...incoming.tags]));
  
  const mergedSkills = Array.from(new Set([
    ...existing.capability.skills,
    ...incoming.capability.skills
  ]));
  
  const mergedTasks = Array.from(new Set([
    ...existing.capability.tasks,
    ...incoming.capability.tasks
  ]));
  
  const mergedLinks = {
    ...existing.links,
    ...incoming.links,
  };
  
  const mergedConnections = [
    ...existing.connections,
    ...incoming.connections.filter(ic => 
      !existing.connections.some(ec => ec.agentId === ic.agentId && ec.type === ic.type)
    )
  ];
  
  return {
    ...existing,
    name: incoming.name || existing.name,
    description: incoming.description.length > existing.description.length 
      ? incoming.description 
      : existing.description,
    signalScore: Math.max(existing.signalScore, incoming.signalScore),
    activity24h: Math.max(existing.activity24h, incoming.activity24h),
    reputation: Math.max(existing.reputation, incoming.reputation),
    risk: incoming.reputation > existing.reputation ? incoming.risk : existing.risk,
    lastSeen: new Date(incoming.lastSeen) > new Date(existing.lastSeen) 
      ? incoming.lastSeen 
      : existing.lastSeen,
    tags: mergedTags,
    links: mergedLinks,
    connections: mergedConnections,
    capability: {
      skills: mergedSkills,
      tasks: mergedTasks,
      scope: getScopeWithHigherPrivilege(existing.capability.scope, incoming.capability.scope),
    },
    interactionCount: Math.max(existing.interactionCount, incoming.interactionCount),
    dependencyCount: Math.max(existing.dependencyCount, incoming.dependencyCount),
    sources: newSources,
    sourceData: newSourceData,
    mergedAt: now,
  };
}

function findMatchingAgent(agents: Agent[], incoming: Agent): Agent | undefined {
  const incomingHandle = normalizeHandle(incoming.handle);
  
  for (const agent of agents) {
    const existingHandle = normalizeHandle(agent.handle);
    if (existingHandle === incomingHandle) {
      return agent;
    }
    
    if (agent.links.github && incoming.links.github) {
      if (agent.links.github.toLowerCase() === incoming.links.github.toLowerCase()) {
        return agent;
      }
    }
    
    if (agent.links.x && incoming.links.x) {
      if (agent.links.x.toLowerCase() === incoming.links.x.toLowerCase()) {
        return agent;
      }
    }
  }
  
  return undefined;
}

export async function ingestFromSource(
  currentAgents: Agent[],
  source: IngestionSource
): Promise<{ agents: Agent[]; added: number; updated: number }> {
  console.log(`[Ingestion] Fetching from source: ${source.name}`);
  
  let incomingAgents: Agent[];
  try {
    incomingAgents = await source.fetch();
  } catch (error) {
    console.error(`[Ingestion] Error fetching from ${source.name}:`, error);
    return { agents: currentAgents, added: 0, updated: 0 };
  }
  
  console.log(`[Ingestion] Received ${incomingAgents.length} agents from ${source.name}`);
  
  const result = [...currentAgents];
  let added = 0;
  let updated = 0;
  
  for (const incoming of incomingAgents) {
    const existing = findMatchingAgent(result, incoming);
    
    if (existing) {
      const idx = result.indexOf(existing);
      result[idx] = mergeAgents(existing, incoming, source.name);
      updated++;
    } else {
      const rawData = {
        name: incoming.name,
        handle: incoming.handle,
        description: incoming.description,
        signalScore: incoming.signalScore,
        activity24h: incoming.activity24h,
        reputation: incoming.reputation,
      };
      const newAgent: Agent = {
        ...incoming,
        sources: [source.name],
        sourceData: [{ source: source.name, fetchedAt: new Date().toISOString(), rawData }],
        mergedAt: new Date().toISOString(),
      };
      result.push(newAgent);
      added++;
    }
  }
  
  console.log(`[Ingestion] ${source.name}: Added ${added}, Updated ${updated}`);
  
  return { agents: result, added, updated };
}

export async function ingestFromAllSources(
  currentAgents: Agent[],
  sources: IngestionSource[]
): Promise<{ agents: Agent[]; stats: Record<string, { added: number; updated: number }> }> {
  let agents = [...currentAgents];
  const stats: Record<string, { added: number; updated: number }> = {};
  
  for (const source of sources) {
    const result = await ingestFromSource(agents, source);
    agents = result.agents;
    stats[source.name] = { added: result.added, updated: result.updated };
  }
  
  return { agents, stats };
}
