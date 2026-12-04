// The JSON savvy-progress 1.6.0 wrote, verbatim (savvy-contract.test.ts says how it was taken). A .ts file: the test runner loads code only.
export const CAPTURED = {
  "contract": 1,
  "stages": [
    "implement=delegate",
    "review=review",
    "fix=review",
    "validate=review",
    "recheck=review",
    "merge=close+done",
    "docs=close+finish"
  ],
  "agents": [
    {
      "id": "w1",
      "agentId": "w1",
      "type": "Explore",
      "description": "Read the cache code merge",
      "model": "claude-opus-5-5",
      "status": "done",
      "startedAt": 1791547320000,
      "contextTokens": 0,
      "contextMax": 1000000,
      "tokens": 0,
      "costUsd": 0,
      "steps": 0,
      "round": 1,
      "modelFamily": "opus",
      "modelVersion": "5.5",
      "endedAt": 1791547440000,
      "heldDone": true
    },
    {
      "id": "w2",
      "agentId": "w2",
      "type": "savvy-flow:savvy-careful",
      "description": "fix the eviction bug",
      "model": "claude-opus-5-5",
      "status": "running",
      "startedAt": 1791547380000,
      "contextTokens": 4300,
      "contextMax": 1000000,
      "tokens": 4300,
      "costUsd": 0.022,
      "steps": 1,
      "round": 1,
      "modelFamily": "opus",
      "modelVersion": "5.5",
      "stepTotal": 4,
      "stepDone": 2,
      "stepNote": "writing the test",
      "effort": "high"
    },
    {
      "id": "w3",
      "agentId": "w3",
      "type": "general-purpose",
      "description": "run the tests",
      "model": "claude-opus-5-5",
      "status": "running",
      "startedAt": 1791547380000,
      "contextTokens": 0,
      "contextMax": 1000000,
      "tokens": 0,
      "costUsd": 0,
      "steps": 0,
      "round": 1,
      "modelFamily": "opus",
      "modelVersion": "5.5",
      "stepTotal": 3,
      "stepDone": 1,
      "failedAttempts": 1,
      "failNote": "Postgres is down",
      "failLine": "connect ECONNREFUSED 127.0.0.1:5432",
      "blocked": "Which database should the tests use?"
    }
  ],
  "flow": {
    "title": "Ship the cache fix",
    "total": 3,
    "done": 1,
    "running": 1,
    "phase": "close",
    "isFinished": false,
    "tasks": [
      {
        "title": "Read the cache code",
        "tier": "",
        "after": []
      },
      {
        "title": "Fix the eviction bug",
        "tier": "",
        "after": []
      },
      {
        "title": "Run the tests",
        "tier": "",
        "after": []
      }
    ],
    "doneTitles": [
      "read the cache code"
    ]
  },
  "panel": {
    "isCompact": false,
    "isDoneCollapsed": false,
    "autoOpenedFor": "Ship the cache fix"
  },
  "now": 1791547440000,
  "background": [
    {
      "id": "b1",
      "kind": "shell",
      "text": "npm run dev -- --port 5173",
      "status": "running",
      "startedAt": 1791547440000
    },
    {
      "id": "b2",
      "kind": "shell",
      "text": "npm test -- --watch",
      "status": "failed",
      "startedAt": 1791547440000,
      "endedAt": 1791547440000
    },
    {
      "id": "wake:check CI",
      "kind": "wakeup",
      "text": "check CI again",
      "status": "scheduled",
      "nextAt": 1791548040000,
      "startedAt": 1791547440000
    },
    {
      "id": "c1",
      "kind": "cron",
      "text": "check the deploy",
      "status": "scheduled",
      "schedule": "every 5 minutes",
      "startedAt": 1791547440000
    }
  ],
  "need": {
    "text": "Which database?",
    "since": 1791547440000,
    "source": "ask"
  }
}
