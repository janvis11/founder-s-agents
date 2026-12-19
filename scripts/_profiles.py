"""Shared team -> Hermes profile mapping, used by sync_skills.py and
configure_instances.py. Profile homes are resolved by asking `hermes`
itself (`hermes profile show <team>`) rather than guessing a path, since the
install location differs by OS and install method.
"""

import re
import shutil
import subprocess
from pathlib import Path

# Every agent is a Hermes profile. `tools` is the gateway's whole toolset
# (platform_toolsets.api_server): the runner (harness/runner.py) gives each
# agent what it needs in the message and writes its answers to the database,
# so no agent gets a terminal, files, code execution, memory or the database.
# Teams may search the web for dated public signals; the Orchestrator and the
# Reviewer get nothing (D4: the Reviewer is a checklist with no tools).
TEAMS = {
    "orchestrator": {
        "skills": ["business_rules", "orchestrator/planning"],
        "port": 8642,
        "tools": [],
    },
    "growth": {
        "skills": ["business_rules", "growth/outreach_draft", "growth/positioning_check", "growth/investor_narrative",
                   "growth/company_intake"],
        "port": 8643,
        "tools": ["web"],
    },
    "technical": {
        "skills": ["business_rules", "technical/scope_mvp", "technical/diligence_brief", "technical/repo_intake"],
        "port": 8644,
        "tools": ["web"],
    },
    "finance": {
        "skills": ["business_rules", "finance/runway_tracker", "finance/fundraise_readiness"],
        "port": 8645,
        "tools": ["web"],
    },
    "design": {
        "skills": ["business_rules", "design/product_design_direction", "design/brand_identity", "design/pitch_deck"],
        "port": 8646,
        "tools": ["web"],
    },
    "reviewer": {
        "skills": ["business_rules", "review_rubric"],
        "port": 8647,
        "tools": [],
    },
}

# Provider -> the key(s) it needs and sensible default models. Model ids
# change; scripts/check_model.py lists what a key can actually reach.
PROVIDERS = {
    # Timed on the free tier (2026-10-08): kimi-k3 about 155s a call,
    # glm-5.3-flash about 77s, both reviewed correctly; glm-5.3 timed out.
    "nvidia": {"keys": ["NVIDIA_API_KEY"], "model": "moonshotai/kimi-k3", "fast": "z-ai/glm-5.3-flash"},
    "gemini": {"keys": ["GEMINI_API_KEY"], "model": "gemini-3-flash", "fast": None},
    "openrouter": {"keys": ["OPENROUTER_API_KEY"], "model": "anthropic/claude-sonnet-4.5",
                   "fast": "anthropic/claude-haiku-4.5"},
    "anthropic": {"keys": ["ANTHROPIC_API_KEY"], "model": "claude-sonnet-4-5", "fast": "claude-haiku-4-5"},
    # Bare Bedrock id, no "bedrock/" prefix: Hermes passes it straight to
    # boto3's Converse call, and a prefixed id is rejected.
    "bedrock": {"keys": ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_REGION"],
                "model": "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
                "fast": "us.anthropic.claude-haiku-4-5-20251001-v1:0"},
    "fake": {"keys": [], "model": "fake", "fast": None},
}


def choose_provider(env: dict) -> str:
    chosen = env.get("MODEL_PROVIDER", "").strip()
    if chosen:
        if chosen not in PROVIDERS:
            raise SystemExit(f"MODEL_PROVIDER={chosen!r} is not one of {list(PROVIDERS)}")
        return chosen
    for name in ("nvidia", "gemini", "openrouter", "anthropic", "bedrock"):
        if env.get(PROVIDERS[name]["keys"][0]):
            return name
    raise SystemExit(
        "No model key in .env. Add one of NVIDIA_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, "
        "ANTHROPIC_API_KEY or the AWS keys, or set MODEL_PROVIDER=fake to test without a model."
    )


# Web search for the teams with the "web" tool. With none of these keys in
# .env, Hermes uses DuckDuckGo (the free `ddgs` package in Hermes's own
# Python): no key, search only, and some queries come back empty. A key
# here wins and is passed to every team profile (Tavily has a free monthly
# plan and can also read whole pages).
SEARCH_KEYS = ["TAVILY_API_KEY", "EXA_API_KEY", "BRAVE_SEARCH_API_KEY", "FIRECRAWL_API_KEY"]


def hermes_python() -> Path | None:
    """The Python inside Hermes's own environment, next to the hermes command."""
    found = shutil.which("hermes")
    if not found:
        return None
    for name in ("python.exe", "python"):
        candidate = Path(found).resolve().parent / name
        if candidate.exists():
            return candidate
    return None


def search_backend(env: dict) -> str:
    """Which web search the teams get, in words, for setup messages."""
    for key in SEARCH_KEYS:
        if env.get(key):
            return f"{key.split('_')[0].title()} (key in .env)"
    python = hermes_python()
    if python and subprocess.run([str(python), "-c", "import ddgs"], capture_output=True).returncode == 0:
        return "DuckDuckGo (free, no key; some queries come back empty)"
    install = f'uv pip install --python "{python}" ddgs' if python else "install ddgs into Hermes's Python"
    return f"none: {install}, or add TAVILY_API_KEY to .env"


_PATH_RE = re.compile(r"^Path:\s*(.+)$", re.MULTILINE)


def profile_home(team: str) -> Path:
    result = subprocess.run(
        ["hermes", "profile", "show", team],
        capture_output=True, text=True, check=True,
    )
    match = _PATH_RE.search(result.stdout)
    if not match:
        raise RuntimeError(f"could not parse profile path for {team!r} from:\n{result.stdout}")
    return Path(match.group(1).strip())


def require_known_team(team: str) -> None:
    if team not in TEAMS:
        raise SystemExit(f"unknown team {team!r}, expected one of {list(TEAMS)}")


# OpenAI-compatible endpoints a script can call directly (check_model.py,
# the eval grader): provider -> (base url, key in .env).
ENDPOINTS = {
    "nvidia": ("https://integrate.api.nvidia.com/v1", "NVIDIA_API_KEY"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "GEMINI_API_KEY"),
    "openrouter": ("https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"),
    "fake": ("http://127.0.0.1:8699/v1", None),
}


def model_for(role: str, env: dict) -> str:
    """The model a profile runs, as configure_instances.py sets it."""
    provider = choose_provider(env)
    spec = PROVIDERS[provider]
    model = env.get("MODEL") or spec["model"]
    if role == "reviewer":
        model = env.get("MODEL_FAST") or spec["fast"] or model
    return model
