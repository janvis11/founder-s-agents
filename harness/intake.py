"""Onboarding sources, turned into plain text a team can read (ROADMAP
phase 3). The runner calls source_text() for each waiting `intake` row,
sends the text to the team that reads it, and keeps only proposals whose
quote is really in the text (quoted()).

  website  the page at the URL, plus its about and pricing pages if linked
  repo     a public GitHub repository: metadata, languages and README
           (GITHUB_TOKEN in .env raises GitHub's rate limit; not required)
  deck     an uploaded pitch deck: PDF (pypdf), or plain text / markdown
"""

import io
import ipaddress
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

MAX_CHARS = 40_000
TIMEOUT = 20
USER_AGENT = "Aloft onboarding (reads one company's own pages once)"

# section -> field -> "text" or "number" or a list of allowed values
FIELDS = {
    "company": {"name": "text", "one_liner": "text", "stage": ["idea", "building", "launched", "revenue"]},
    "product": {"what_it_does": "text", "current_state": "text", "live_url": "text"},
    "icp": {"who": "text", "evidence": "text"},
    "positioning": {"differentiation": "text", "messaging": "text"},
    "constraints": {"runway_months": "number", "monthly_burn": "number", "founder_hours_per_week": "number"},
}

READER = {"website": ("growth", "growth/company_intake"), "deck": ("growth", "growth/company_intake"),
          "repo": ("technical", "technical/repo_intake")}


class SourceError(Exception):
    """The source could not be read; the message is shown to the founder."""


class _Text(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "template"}
    BLOCK = {"p", "div", "section", "article", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "header",
             "footer", "main", "nav", "title"}

    def __init__(self):
        super().__init__()
        self.parts, self.links, self.skipping = [], [], 0
        self.meta = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in self.SKIP:
            self.skipping += 1
        elif tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])
        elif tag == "meta" and attrs.get("content"):
            key = attrs.get("name") or attrs.get("property")
            if key in ("description", "og:description", "og:title"):
                self.meta[key] = attrs["content"]
        if tag in self.BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skipping:
            self.skipping -= 1
        elif tag in self.BLOCK:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.skipping:
            self.parts.append(data)

    def text(self) -> str:
        lines = (re.sub(r"[ \t\r\f\v]+", " ", line).strip() for line in "".join(self.parts).split("\n"))
        return "\n".join(line for line in lines if line)


def _public(url: str) -> str:
    """The URL, if it is http(s) on a public address. Onboarding never reads
    this machine or a private network, so a hosted install cannot be used to
    reach its own internals."""
    parsed = urllib.parse.urlparse(url if "://" in url else f"https://{url}")
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise SourceError("Give a web address starting with https://")
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(parsed.hostname, None)}
    except socket.gaierror as error:
        raise SourceError(f"{parsed.hostname} does not resolve") from error
    for address in addresses:
        ip = ipaddress.ip_address(address.split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise SourceError(f"{parsed.hostname} is not a public address")
    return parsed.geturl()


def _get(url: str, accept: str = "text/html", headers: dict | None = None) -> tuple[bytes, str]:
    request = urllib.request.Request(_public(url), headers={"User-Agent": USER_AGENT, "Accept": accept,
                                                            **(headers or {})})
    for attempt in range(2):  # one more try: connections from here drop now and then
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                return response.read(3_000_000), response.geturl()
        except urllib.error.HTTPError as error:
            raise SourceError(f"{url} answered {error.code}") from error
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if attempt:
                raise SourceError(f"{url} could not be reached") from error


def _page(url: str) -> tuple[str, list[str], str]:
    raw, final = _get(url)
    parser = _Text()
    parser.feed(raw.decode("utf-8", errors="replace"))
    meta = "\n".join(f"{k}: {v}" for k, v in parser.meta.items())
    return (meta + "\n" + parser.text()).strip(), parser.links, final


def website(url: str) -> str:
    text, links, final = _page(url)
    parts = [f"--- PAGE {final} ---\n{text}"]
    host = urllib.parse.urlparse(final).hostname
    wanted = re.compile(r"/(about|pricing|product|company|customers)(/|$|\?|#)", re.I)
    seen = {final.rstrip("/")}
    for href in links:
        link = urllib.parse.urljoin(final, href).split("#")[0]
        if urllib.parse.urlparse(link).hostname != host or not wanted.search(link) or link.rstrip("/") in seen:
            continue
        seen.add(link.rstrip("/"))
        try:
            more, _, _ = _page(link)
        except SourceError:
            continue
        parts.append(f"--- PAGE {link} ---\n{more}")
        if len(seen) >= 4:
            break
    return "\n\n".join(parts)[:MAX_CHARS]


def repo(url: str, token: str | None = None) -> str:
    match = re.search(r"github\.com[/:]([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", url.strip())
    if not match:
        raise SourceError("Give a GitHub repository address, like https://github.com/owner/name")
    owner, name = match.groups()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    api = f"https://api.github.com/repos/{owner}/{name}"
    try:
        meta = json.loads(_get(api, "application/vnd.github+json", headers)[0])
    except SourceError as error:
        raise SourceError(f"GitHub has no public repository {owner}/{name} ({error})") from error
    languages = json.loads(_get(f"{api}/languages", "application/vnd.github+json", headers)[0])
    try:
        readme = _get(f"{api}/readme", "application/vnd.github.raw", headers)[0].decode("utf-8", errors="replace")
    except SourceError:
        readme = "(no README)"
    facts = {k: meta.get(k) for k in ("full_name", "description", "homepage", "topics", "stargazers_count",
                                      "open_issues_count", "created_at", "pushed_at", "archived", "license")}
    if isinstance(facts.get("license"), dict):
        facts["license"] = facts["license"].get("spdx_id")
    facts["languages"] = list(languages)[:8]
    lines = "\n".join(f"{k}: {v}" for k, v in facts.items() if v not in (None, "", []))
    return f"--- REPOSITORY {owner}/{name} ---\n{lines}\n\n--- README ---\n{readme}"[:MAX_CHARS]


def deck(filename: str, data: bytes) -> str:
    if filename.lower().endswith(".pdf") or data[:5] == b"%PDF-":
        try:
            from pypdf import PdfReader
        except ImportError as error:
            raise SourceError("Reading PDFs needs pypdf: harness/.venv/Scripts/pip install pypdf") from error
        try:
            reader = PdfReader(io.BytesIO(data))
            pages = [f"--- SLIDE {n} ---\n{(page.extract_text() or '').strip()}"
                     for n, page in enumerate(reader.pages, start=1)]
        except Exception as error:  # pypdf raises many kinds on a broken file
            raise SourceError(f"The PDF could not be read ({type(error).__name__})") from error
        text = "\n\n".join(pages)
        if len(re.sub(r"--- SLIDE \d+ ---|\s", "", text)) < 40:
            raise SourceError("The PDF has no text to read (slides saved as images). Export it with text, or as .txt")
        return text[:MAX_CHARS]
    return data.decode("utf-8", errors="replace")[:MAX_CHARS]


def source_text(kind: str, source: str, data: bytes | None, env: dict) -> str:
    if kind == "website":
        return website(source)
    if kind == "repo":
        return repo(source, env.get("GITHUB_TOKEN"))
    if kind == "deck":
        return deck(source, data or b"")
    raise SourceError(f"unknown source kind {kind!r}")


def _squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def quoted(quote: str, text: str) -> bool:
    """True when the quote is really in the source, ignoring spacing and case."""
    q = _squash(quote or "")
    return len(q) >= 3 and q in _squash(text)


def clean_proposals(answer: dict, text: str) -> tuple[list[dict], list[str]]:
    """Proposals that name a known field, carry a valid value and a real
    quote; plus a plain reason for each one dropped."""
    kept, dropped = [], []
    for p in answer.get("proposals") or []:
        if not isinstance(p, dict):
            continue
        section, field = str(p.get("section") or ""), str(p.get("field") or "")
        kind = FIELDS.get(section, {}).get(field)
        value = p.get("value")
        label = f"{section}.{field}"
        if kind is None:
            dropped.append(f"{label}: not a company brain field")
            continue
        if value in (None, ""):
            continue
        if kind == "number":
            try:
                value = float(str(value).replace(",", "").replace("$", ""))
            except ValueError:
                dropped.append(f"{label}: {value!r} is not a number")
                continue
            value = int(value) if value == int(value) else value
        elif isinstance(kind, list):
            value = str(value).strip().lower()
            if value not in kind:
                dropped.append(f"{label}: {value!r} is not one of {', '.join(kind)}")
                continue
        else:
            value = str(value).strip()[:600]
        if not quoted(str(p.get("quote") or ""), text):
            dropped.append(f"{label}: its quote is not in the source")
            continue
        kept.append({"section": section, "field": field, "value": value, "quote": str(p["quote"]).strip()[:600]})
    return kept, dropped
