#!/usr/bin/env python3
"""Aloft, self-hosted, in one command: set up what is missing, then run the
dashboard, the six agents and the runner together. Ctrl+C stops everything.

  python aloft.py           the model key in .env
  python aloft.py --fake    no key: the scripted fake model, to try the office
  python aloft.py --setup   only set up (dependencies, agent profiles), then exit

First run: it copies .env.example to .env and asks for one model key (the
NVIDIA free tier works). Needs Python 3.11+, Node 20+ and Hermes Agent
(github.com/NousResearch/hermes-agent) on this machine. Then open
http://127.0.0.1:3000 and sign up.
"""

import argparse
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
VENV = ROOT / "harness" / ".venv"
VENV_PY = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
LOGS = ROOT / "harness" / "logs"
DASHBOARD = "http://127.0.0.1:3000"
MODEL_KEYS = ("NVIDIA_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "AWS_ACCESS_KEY_ID")


def step(message: str) -> None:
    print(f"\n[aloft] {message}", flush=True)


def run(command: list[str], cwd: Path = ROOT, env: dict | None = None) -> None:
    exe = shutil.which(command[0]) or command[0]
    result = subprocess.run([exe, *command[1:]], cwd=cwd, env={**os.environ, **(env or {})})
    if result.returncode:
        raise SystemExit(f"[aloft] failed: {' '.join(command)} (exit {result.returncode})")


def env_values() -> dict:
    sys.path.insert(0, str(ROOT / "scripts"))
    from _env import read_env

    return read_env(ROOT / ".env")


def check_tools() -> None:
    missing = []
    if sys.version_info < (3, 11):
        missing.append("Python 3.11 or newer (this is " + sys.version.split()[0] + ")")
    if not shutil.which("node") or not shutil.which("npm"):
        missing.append("Node.js 20 or newer (nodejs.org)")
    if not shutil.which("hermes"):
        missing.append("Hermes Agent (github.com/NousResearch/hermes-agent), so the `hermes` command works")
    if missing:
        raise SystemExit("[aloft] install first:\n  - " + "\n  - ".join(missing))


def check_env(fake: bool) -> None:
    env_file = ROOT / ".env"
    if not env_file.exists():
        shutil.copy(ROOT / ".env.example", env_file)
        step("created .env from .env.example")
    if fake:
        return
    if not any(env_values().get(k) for k in MODEL_KEYS):
        raise SystemExit(
            "[aloft] add one model key to .env, then run this again. Free, no card: build.nvidia.com\n"
            "        (open a model, Get API Key) and set NVIDIA_API_KEY=. Or try it now without a key:\n"
            "        python aloft.py --fake"
        )


def setup(fake: bool) -> None:
    if not VENV_PY.exists():
        step("creating the Python environment for the runner (harness/.venv)")
        if shutil.which("uv"):
            run(["uv", "venv", str(VENV)])
        else:
            run([sys.executable, "-m", "venv", str(VENV)])
    step("installing the runner's packages")
    if shutil.which("uv"):
        run(["uv", "pip", "install", "--python", str(VENV_PY), "-r", "harness/requirements.txt"])
    else:
        run([str(VENV_PY), "-m", "pip", "install", "-q", "-r", "harness/requirements.txt"])
    if not (WEB / "node_modules").exists():
        step("installing the dashboard's packages (first run takes a few minutes)")
        run(["npm", "install"], cwd=WEB)
    try:
        import yaml  # noqa: F401  configure_instances.py writes the Hermes configs with it
    except ImportError:
        step("installing PyYAML for the agent setup")
        run([sys.executable, "-m", "pip", "install", "-q", "pyyaml"])
    step("configuring the six agents" + (" for the fake model" if fake else ""))
    model_env = {"MODEL_PROVIDER": "fake"} if fake else {}
    run([sys.executable, "scripts/configure_instances.py"], env=model_env)
    run([sys.executable, "scripts/sync_skills.py"])


def up(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=5):
            return True
    except Exception:
        return False


def start(name: str, command: list[str], cwd: Path = ROOT) -> subprocess.Popen:
    LOGS.mkdir(parents=True, exist_ok=True)
    log = open(LOGS / f"{name}.log", "a", encoding="utf-8")
    log.write(f"\n--- started by aloft.py {time.strftime('%Y-%m-%d %H:%M:%S')} ---\n")
    log.flush()
    exe = shutil.which(command[0]) or command[0]
    return subprocess.Popen([exe, *command[1:]], cwd=cwd, stdout=log, stderr=subprocess.STDOUT,
                            env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--fake", action="store_true", help="Use the scripted fake model; no key needed.")
    parser.add_argument("--setup", action="store_true", help="Only set up, then exit.")
    parser.add_argument("--skip-setup", action="store_true", help="Start straight away (already set up).")
    args = parser.parse_args()

    check_tools()
    check_env(args.fake)
    if not args.skip_setup:
        setup(args.fake)
    if args.setup:
        step("set up. Start with: python aloft.py" + (" --fake" if args.fake else ""))
        return
    if up(DASHBOARD):
        raise SystemExit(f"[aloft] something already runs on {DASHBOARD}. Stop it first (two dashboards must "
                         "never open the same company data).")

    processes: dict[str, subprocess.Popen] = {}
    try:
        step("starting the dashboard (logs: harness/logs/dashboard.log)")
        processes["dashboard"] = start("dashboard", ["npm", "run", "dev"], cwd=WEB)
        deadline = time.time() + 300
        while not up(DASHBOARD):
            if processes["dashboard"].poll() is not None or time.time() > deadline:
                raise SystemExit("[aloft] the dashboard did not start; see harness/logs/dashboard.log")
            time.sleep(2)
        step("starting the agents and the runner (logs: harness/logs/)")
        agents = [sys.executable, "scripts/start_agents.py"] + (["--fake"] if args.fake else [])
        processes["agents"] = subprocess.Popen(agents, cwd=ROOT)
        step(f"open {DASHBOARD} and sign up. Ctrl+C here stops everything.")
        while True:
            time.sleep(2)
            for name, process in processes.items():
                if process.poll() is not None:
                    raise SystemExit(f"[aloft] {name} stopped (exit {process.returncode}); see harness/logs/")
    except KeyboardInterrupt:
        pass
    finally:
        for name in ("agents", "dashboard"):
            process = processes.get(name)
            if process and process.poll() is None:
                if os.name == "nt":  # npm and its children: end the whole tree
                    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True)
                else:
                    process.terminate()
        for process in processes.values():
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                process.kill()
        step("stopped.")


if __name__ == "__main__":
    main()
