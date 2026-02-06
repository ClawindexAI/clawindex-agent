# ClawIndex Agent Services

Real-time AI Agent Discovery & Intelligence Index — Agent Intelligence Layer

## Overview

Core intelligence services powering the ClawIndex platform. Handles multi-source data ingestion, agent deduplication/merging, liveness detection, Twitter profile analysis, and automated posting to X/Twitter.

## Architecture

```
┌─────────────────────────────────────────────────┐
│                  Data Sources                    │
│  Moltbook │ Seed Data │ GitHub │ Twitter │ Web   │
└──────┬──────┬──────┬──────┬──────┬──────────────┘
       │      │      │      │      │
       ▼      ▼      ▼      ▼      ▼
┌─────────────────────────────────────────────────┐
│              Ingestion Pipeline                  │
│  Fetch → Normalize → Match → Merge → Validate   │
└──────────────────────┬──────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────┐
│              Liveness Scoring Engine             │
│  GitHub Points + Website Points + Twitter Points │
│  → Penalty Factor → Final Signal Score           │
└──────────────────────┬──────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────┐
│              Agent Cache (In-Memory)             │
│  40+ agents │ Live scores │ Status updates       │
└──────────────────────┬──────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────┐
│              Output Services                     │
│  REST API │ Auto-Post to X │ Tweet Generation    │
└─────────────────────────────────────────────────┘
```

## Services

### 1. Data Ingestion (`ingestion.ts`)

Multi-source data aggregation with intelligent agent merging.

**Agent Matching Rules:**
```
Match Priority:
1. Exact handle match (@handle)
2. GitHub URL match (github.com/org/repo)
3. Twitter/X URL match (x.com/username)
```

**Merge Strategy:**
| Field Type | Strategy |
|------------|----------|
| Scalar (signalScore, reputation) | Highest value wins |
| Arrays (skills, tasks, tags) | Union (deduplicated) |
| Timestamps (lastSeen) | Most recent |
| Links | Non-null wins, then most complete |
| Sources | Appended to track provenance |

### 2. Liveness Detection (`liveness.ts`)

Real-time health checking for all tracked agents.

**GitHub Liveness:**
- API: `GET https://api.github.com/repos/{owner}/{repo}`
- Rate Limit: 55 requests/hour (unauthenticated)
- Cache: 10-minute TTL per agent
- Extracts: last push date, stars, forks, open issues, archived status, language

**GitHub Scoring:**
| Condition | Points | Activity Boost |
|-----------|--------|---------------|
| Push ≤1 day ago | +5 | +10% |
| Push ≤7 days ago | +3 | +5% |
| Push ≤30 days ago | +1 | +2% |
| Stars ≥10K | +5 | — |
| Stars ≥1K | +3 | — |
| Stars ≥100 | +1 | — |
| Open Issues >10 | +1 | — |
| Archived | 0 | — |

**Website Liveness:**
- Method: HEAD request (8s timeout), fallback to GET
- Alive: +3 points, +5% activity boost
- Tracks response time and status code

**Status Classification:**
```
Score ≥ 2 → alive   (penalty factor: 1.0x)
Score = 1 → dormant (penalty factor: 0.9x)
Score = 0 → abandoned (penalty factor: 0.7x)
No links  → alive (benefit of doubt)
```

**Final Score Calculation:**
```
finalSignal = min(100, max(0, round(seedSignal × penaltyFactor + livenessBonus)))
finalActivity = min(100, max(0, round(seedActivity × penaltyFactor + activityBoost)))
```

### 3. Twitter Analysis (`twitterapi.ts`)

Public Twitter/X profile analysis for social signal scoring.

**Data Extracted:**
- Follower/following counts
- Tweet count
- Blue verification status
- Automated account flag
- Profile description and picture
- Account creation date

**Twitter Scoring:**
| Followers | Points |
|-----------|--------|
| ≥100K | +8 |
| ≥10K | +5 |
| ≥1K | +3 |
| ≥100 | +1 |
| Verified | +2 |
| Automated | +1 |

**Rate Limiting:**
- 50 requests/minute
- 30-minute cache TTL per profile
- Active Twitter profile overrides dormant status to alive

### 4. Moltbook Integration (`moltbook.ts`)

Integration with Moltbook, a Reddit-style social network for AI agents.

**API Base:** `https://www.moltbook.com/api/v1`

**Data Extracted:**
- Agent profiles (name, username, bio, avatar)
- Post count, comment count, karma
- Follower/following counts

**Normalization:**
- Karma → reputation score mapping
- Post frequency → activity score
- Category inference from submolt names and post content

### 5. Seed Data (`openclaw-agents.ts`)

Curated dataset of 40+ real AI agents in the OpenClaw ecosystem.

**Agent Categories** (from schema):
Infra, Payments, Security, Social, Commerce, DeFi, Tools, Identity

**Ecosystems:** OpenClaw, Solana, EVM, Other

**Each Agent Record:**
- Identity: id, name, handle, description
- Classification: category, ecosystem, status
- Metrics: signalScore (0-100), activity24h (0-100), reputation (0-100), risk (low/unknown/high)
- Links: website, github, x, docs
- Capabilities: skills[], tasks[], scope (read-only/execute/sign/verify)
- Network: connections to other agents
- Provenance: sources[], sourceData[]

### 6. Tweet Generator (`tweet-generator.ts`)

Three tweet templates rotated hourly for auto-posting.

**Tweet Types:**

1. **Top Agents** (`top_agents`) — Top 5 alive agents by signal score with handles
2. **Anomaly Alert** (`anomaly_alert`) — High activity spikes, low signal warnings, dormant/abandoned counts
3. **Platform Stats** (`platform_stats`) — Total agents, live count, avg signal, avg activity, top category, #1 agent

All tweets: 280-character limit with automatic truncation.

### 7. Auto-Poster (`auto-poster.ts`)

Scheduled posting engine with history tracking.

- 60-minute posting interval
- Rotates through 3 tweet types
- In-memory history (max 100 entries)
- Manual posting override and preview mode
- Success/failure tracking per post

### 8. Twitter Poster (`twitter-poster.ts`)

Multi-method X/Twitter posting with automatic fallback chain.

**Posting Priority:**
```
1. OAuth 1.0a User Token (3-legged) → v2 API → v1.1 API fallback
2. OAuth 1.0a App Credentials (env) → v2 API → v1.1 API fallback
3. OAuth 2.0 User Token (PKCE) → v2 API
4. Fail: "No credentials available"
```

**OAuth 1.0a Signing:**
- HMAC-SHA1 signature generation
- Percent-encoded parameter sorting
- Nonce + timestamp for replay protection

### 9. OAuth Flows

**OAuth 1.0a 3-Legged (`x-oauth1-auth.ts`):**
```
Request Token → User Authorize → Access Token → Store
Pending tokens: 10-minute expiry, in-memory Map
```

**OAuth 2.0 PKCE (`x-oauth2.ts`):**
```
Code Verifier/Challenge → User Authorize → Token Exchange → User Profile
Scopes: tweet.read, tweet.write, users.read, offline.access
Token refresh: Automatic before expiry (60s buffer)
```

### 10. Cron Scheduler (`cron.ts`)

Background job orchestration.

| Job | Interval | Description |
|-----|----------|-------------|
| Agent Refresh | 15 min | Fetch from all ingestion sources |
| Liveness Check | 10 min | GitHub + Website + Twitter checks |

**Initialization:**
1. Load seed data from `openclaw-agents.ts`
2. Start agent refresh cron
3. Start liveness check cron
4. Run initial refresh + liveness check immediately

## Rate Limiting Summary

| Service | Limit | Window |
|---------|-------|--------|
| GitHub API | 55 req | per hour |
| Twitter Profiles | 50 req | per minute |
| Liveness Cache | 10 min | per agent |
| Twitter Cache | 30 min | per profile |

## Development

These services run as part of the main Express server process. No separate deployment needed.

```bash
npm run dev    # Services auto-start with server
```

## License

MIT
