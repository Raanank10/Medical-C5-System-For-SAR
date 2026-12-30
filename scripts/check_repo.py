"""Repository health checks for C5 Sentinel-SAR.

The checks intentionally use only the Python standard library so they can run
before any project-specific environment exists.
"""

from __future__ import annotations

import ast
import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[1]

REQUIRED_PATHS = [
    "docs/LIVE_SCHEMA_STATUS.md",
    "README.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "index.html",
    "sw.js",
    "handover.html",
    "manifest.webmanifest",
    "icon.svg",
    "docs/DEVELOPMENT.md",
    "docs/ARCHITECTURE.md",
    "docs/TACTICAL_UI_GUIDELINES.md",
    "docs/PRODUCTION_READINESS.md",
    "docs/OPERATIONS_SAFETY.md",
    "docs/C5_SENTINEL_SAR_MVP_SPEC_v1.2.md",
    "docs/API_SURFACE_v1.2.md",
    "docs/CHANGELOG_v1.2.md",
    "docs/METRICS_DICTIONARY.md",
    "docs/ROADMAP.md",
    "database/001_postgresql_schema_v1.2.sql",
    "database/002_seed_demo_data_v1.2.sql",
    "database/003_mci_ui_alignment.sql",
    "src/domain/rules.js",
    "src/domain/event-contract.json",
    "tests/domain-rules.test.js",
    "analytics/c5_sentinel_sar_analytics_v1_1/README.md",
    "analytics/c5_sentinel_sar_analytics_v1_1/requirements.txt",
    "archive/v0.6",
    "archive/v0.7",
    "docs/MULTI_AGENT_DEV_PLAN.md",
    ".claude/agents/clinical-rules-reviewer.md",
    ".claude/agents/rls-sync-reviewer.md",
    ".claude/agents/docs-drift-checker.md",
]

MARKDOWN_LINK_RE = re.compile(r"(?<!!)\[[^\]]+\]\(([^)]+)\)")


def fail(message: str, errors: list[str]) -> None:
    errors.append(message)


def check_required_paths(errors: list[str]) -> None:
    for rel in REQUIRED_PATHS:
        if not (ROOT / rel).exists():
            fail(f"Missing required path: {rel}", errors)


def check_html_files(errors: list[str]) -> None:
    for rel in ["index.html"]:
        path = ROOT / rel
        if not path.exists():
            continue
        text = path.read_text(encoding="utf-8", errors="ignore").lower()
        if "<!doctype html" not in text:
            fail(f"{rel} is missing a doctype", errors)
        if "</html>" not in text:
            fail(f"{rel} is missing a closing html tag", errors)


def check_version_labels(errors: list[str]) -> None:
    """The three visible version labels must match APP_VERSION.

    CLAUDE.md asks for them to be bumped together, but nothing checked it, and
    the labels stayed at V2.9934 for seven releases while APP_VERSION moved on.
    Label style: APP_VERSION '2.99.41' -> 'V2.9941'. scripts/lib/smoke_version.js
    runs the same check for the smoke scripts.
    """
    path = ROOT / "index.html"
    if not path.exists():
        return
    text = path.read_text(encoding="utf-8", errors="ignore")
    match = re.search(r"const APP_VERSION = '(\d+)\.(\d+)\.(\d+)';", text)
    if not match:
        fail("index.html: APP_VERSION declaration not found", errors)
        return
    label = f"V{match.group(1)}.{match.group(2)}{match.group(3)}"
    for expected in (f"Demo {label}", f"ROLE // {label}", f"Role-Based Medical Command System {label}"):
        if expected not in text:
            fail(
                f"index.html: visible label '{expected}' missing - bump it with APP_VERSION "
                f"'{match.group(1)}.{match.group(2)}.{match.group(3)}'",
                errors,
            )


def is_external_link(target: str) -> bool:
    lowered = target.lower()
    return (
        lowered.startswith("http://")
        or lowered.startswith("https://")
        or lowered.startswith("mailto:")
        or lowered.startswith("#")
        or lowered.startswith("data:")
    )


def clean_link_target(target: str) -> str:
    target = target.strip()
    target = target.split("#", 1)[0]
    if target.startswith("<") and target.endswith(">"):
        target = target[1:-1]
    return unquote(target)


def check_markdown_links(errors: list[str]) -> None:
    for path in ROOT.rglob("*.md"):
        if ".git" in path.parts or "node_modules" in path.parts:
            continue
        rel_parent = path.parent
        text = path.read_text(encoding="utf-8", errors="ignore")
        for match in MARKDOWN_LINK_RE.finditer(text):
            raw_target = match.group(1)
            if is_external_link(raw_target):
                continue
            target = clean_link_target(raw_target)
            if not target:
                continue
            resolved = (rel_parent / target).resolve()
            try:
                resolved.relative_to(ROOT)
            except ValueError:
                fail(f"{path.relative_to(ROOT)} links outside repo: {raw_target}", errors)
                continue
            if not resolved.exists():
                fail(f"{path.relative_to(ROOT)} has a broken link: {raw_target}", errors)


DOMAIN_RULES_FACTORY_MARKER = "function buildDomainRules() {"


def extract_domain_rules_factory_body(text: str, rel: str, errors: list[str]) -> str | None:
    """Pull the body of buildDomainRules() out of a file's text.

    Both src/domain/rules.js and the copy inlined into index.html define the
    exact same factory function; this is how
    the app avoids a build step while still having one tested module. If the
    inlined copy and the standalone file ever diverge (as happened once
    already, silently, with the SABCDE airway branch) the app's real
    behavior stops matching what the tests verify.
    """
    marker_count = text.count(DOMAIN_RULES_FACTORY_MARKER)
    if marker_count != 1:
        fail(
            f"{rel}: expected exactly one '{DOMAIN_RULES_FACTORY_MARKER}', found {marker_count} "
            "(domain-rules sync check assumptions no longer hold, update check_repo.py)",
            errors,
        )
        return None
    body_start = text.find(DOMAIN_RULES_FACTORY_MARKER) + len(DOMAIN_RULES_FACTORY_MARKER)
    body_end = text.find("\n});", body_start)
    if body_end == -1 or body_end - body_start < 1000:
        fail(f"{rel}: could not locate a plausible buildDomainRules() body for the sync check", errors)
        return None
    return text[body_start:body_end]


def normalize_js_body(snippet: str) -> str:
    # Whitespace and trailing commas (e.g. `{a, b,}` vs `{a, b}`) are harmless
    # JS formatting choices with no behavioral effect - normalize both away so
    # this check only fires on actual logic drift, not reformatting.
    text = re.sub(r"\s+", "", snippet)
    text = re.sub(r",(?=[}\]])", "", text)
    return text


def check_domain_rules_sync(errors: list[str]) -> None:
    rules_path = ROOT / "src/domain/rules.js"
    if not rules_path.exists():
        return
    canonical_body = extract_domain_rules_factory_body(
        rules_path.read_text(encoding="utf-8", errors="ignore"), "src/domain/rules.js", errors
    )
    if canonical_body is None:
        return
    canonical_norm = normalize_js_body(canonical_body)

    for rel in ["index.html"]:
        path = ROOT / rel
        if not path.exists():
            continue
        inlined_body = extract_domain_rules_factory_body(
            path.read_text(encoding="utf-8", errors="ignore"), rel, errors
        )
        if inlined_body is None:
            continue
        if normalize_js_body(inlined_body) != canonical_norm:
            fail(
                f"{rel}: the domain-rules module inlined in this file has drifted from "
                "src/domain/rules.js (the buildDomainRules() body differs). The inlined copy is "
                "what actually runs in the app; src/domain/rules.js is what the tests cover. Keep "
                "them identical (aside from the browser/CommonJS export wrapper) or the two will "
                "silently disagree about triage/vitals/dosing behavior.",
                errors,
            )


SQL_TOKEN_RE = re.compile(
    r"--[^\n]*"          # line comment
    r"|/\*.*?\*/"        # block comment
    r"|\$\$"             # dollar-quote delimiter (this repo only uses untagged $$)
    r"|'(?:[^']|'')*'"   # single-quoted string, '' is an escaped quote
    r"|[()]",            # a paren
    re.DOTALL,
)


def check_sql_structure(errors: list[str]) -> None:
    """Lightweight structural sanity checks for the SQL drafts under database/.

    This is not a real SQL parser - it can't be, with stdlib only - so it only
    checks two cheap, high-value invariants that are easy to get wrong when
    hand-editing a 2,500-line file: parens balance, and every quoted string /
    dollar-quoted block is actually closed by EOF. It skips comments and
    string contents so a stray '(' inside a comment or literal doesn't trip
    it. Full syntax/semantic validation still requires a real Postgres
    instance - see docs/DEVELOPMENT.md's "Validating SQL Drafts" section.
    """
    sql_dir = ROOT / "database"
    if not sql_dir.exists():
        return

    known_tables: set[str] = set()
    file_texts: dict[Path, str] = {}
    for path in sorted(sql_dir.glob("*.sql")):
        text = path.read_text(encoding="utf-8", errors="ignore")
        file_texts[path] = text
        known_tables.update(m.lower() for m in re.findall(
            r"create\s+table\s+(?:if\s+not\s+exists\s+)?\"?([a-zA-Z_][a-zA-Z0-9_]*)\"?", text, re.IGNORECASE
        ))

    for path, text in file_texts.items():
        rel = path.relative_to(ROOT)
        depth = 0
        in_dollar_quote = False
        for match in SQL_TOKEN_RE.finditer(text):
            tok = match.group(0)
            if tok == "$$":
                in_dollar_quote = not in_dollar_quote
            elif in_dollar_quote:
                continue
            elif tok == "(":
                depth += 1
            elif tok == ")":
                depth -= 1
                if depth < 0:
                    fail(f"{rel}: unbalanced ')' at offset {match.start()} (no matching '(')", errors)
                    depth = 0
        if depth != 0:
            fail(f"{rel}: {depth} unclosed '(' by end of file", errors)
        if in_dollar_quote:
            fail(f"{rel}: unterminated $$ dollar-quoted block by end of file", errors)

        for m in re.finditer(r"\breferences\s+\"?([a-zA-Z_][a-zA-Z0-9_]*)\"?\s*\(", text, re.IGNORECASE):
            target = m.group(1).lower()
            if target not in known_tables:
                fail(
                    f"{rel}: 'references {m.group(1)}(...)' targets a table not defined by any "
                    "'create table' in database/*.sql (typo, or the table was renamed/dropped "
                    "without updating this reference)",
                    errors,
                )


# Numbers shared before this check existed: the superseded v1.1 drafts kept beside the deployed
# v1.2 files. Kept for history (CLAUDE.md: never edit them), so they are the only exception.
LEGACY_SHARED_MIGRATION_NUMBERS = {
    "001": {"001_postgresql_schema_v1.1.sql", "001_postgresql_schema_v1.2.sql"},
    "002": {"002_seed_demo_data_v1.1.sql", "002_seed_demo_data_v1.2.sql"},
}


def check_migration_numbers(errors: list[str]) -> None:
    """Every database/*.sql file starts with a three-digit number that no other file uses.

    Two branches written in parallel kept picking the same next number (085, 093, 042-046 ...),
    and each one passed CI alone. GitHub runs pull_request CI on the merge with main, so a
    branch whose number main already took now fails here instead of after it merges.
    """
    sql_dir = ROOT / "database"
    if not sql_dir.exists():
        return
    by_number: dict[str, list[str]] = {}
    for path in sorted(sql_dir.glob("*.sql")):
        m = re.match(r"(\d{3})_[a-z0-9_.]+\.sql$", path.name)
        if not m:
            fail(
                f"database/{path.name}: name must be a three-digit number, '_', then lowercase "
                "words (for example 095_short_description.sql)",
                errors,
            )
            continue
        by_number.setdefault(m.group(1), []).append(path.name)
    for number, names in sorted(by_number.items()):
        if len(names) < 2 or set(names) == LEGACY_SHARED_MIGRATION_NUMBERS.get(number):
            continue
        fail(
            f"database/: number {number} is used by {', '.join(names)}. Renumber the newer file to "
            f"the next free number ({int(max(by_number)) + 1:03d}) and update the docs that name it.",
            errors,
        )


def check_python_syntax(errors: list[str]) -> None:
    for path in ROOT.rglob("*.py"):
        if any(part in {".git", ".venv", "venv", "__pycache__", "node_modules"} for part in path.parts):
            continue
        try:
            ast.parse(path.read_text(encoding="utf-8"))
        except SyntaxError as exc:
            rel = path.relative_to(ROOT)
            fail(f"Python syntax error in {rel}:{exc.lineno}: {exc.msg}", errors)


EVENT_TYPE_LITERAL_RE = re.compile(r"'([A-Z][A-Z0-9_]{3,})'")
EVENT_TYPE_SOURCES = [
    # type:'X', eventType:'X', const type=cond?'X':'Y', addedType=... (events, timeline entries, alerts)
    re.compile(r"\b\w*[Tt]ype\s*[:=]\s*([^,;}\n)]{1,200})"),
    # queueEventOnce('X', ...)
    re.compile(r"queueEventOnce\(\s*([^,]{1,120}),"),
    # projectPatientStatus(status, 'X', ...)
    re.compile(r"projectPatientStatus\([^,]*,\s*([^,)]{1,160})"),
]


def check_offline_shell(errors: list[str]) -> None:
    """sw.js caches the exact supabase-js build index.html loads (WP-10, offline cold start).

    If the pinned version is bumped in index.html only, the cached library would be the old one and
    an offline reload would load a different supabase-js than the online page.
    """
    html_path = ROOT / "index.html"
    sw_path = ROOT / "sw.js"
    if not (html_path.exists() and sw_path.exists()):
        return
    pattern = re.compile(r"https://cdn\.jsdelivr\.net/npm/@supabase/supabase-js@[0-9.]+/dist/umd/supabase\.min\.js")
    html_urls = set(pattern.findall(html_path.read_text(encoding="utf-8", errors="ignore")))
    sw_urls = set(pattern.findall(sw_path.read_text(encoding="utf-8", errors="ignore")))
    if len(html_urls) != 1:
        fail(f"index.html: expected exactly one pinned supabase-js URL, found {sorted(html_urls)}", errors)
    elif html_urls != sw_urls:
        fail(f"sw.js: caches {sorted(sw_urls)} but index.html loads {sorted(html_urls)}; keep the pinned supabase-js URL identical in both.", errors)


def check_event_contract(errors: list[str]) -> None:
    """Every event type index.html writes is classified in src/domain/event-contract.json.

    Catches the class of gap where an event is written on the phone but never synced (or synced
    under a name the server does not know) and nobody notices. See docs/GAP_CLOSURE_PLAN.md WP-1.
    """
    contract_path = ROOT / "src/domain/event-contract.json"
    html_path = ROOT / "index.html"
    sync_log_path = ROOT / "supabase/functions/sync-log/index.ts"
    if not (contract_path.exists() and html_path.exists() and sync_log_path.exists()):
        return
    try:
        contract = json.loads(contract_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        fail(f"src/domain/event-contract.json: invalid JSON ({exc})", errors)
        return

    groups: dict[str, list[str]] = {"synced": list(contract.get("synced", []))}
    for section in ("local_only", "not_events", "known_gaps"):
        for key, types in contract.get(section, {}).items():
            groups[f"{section} [{key}]"] = list(types)

    seen: dict[str, str] = {}
    for group, types in groups.items():
        for event_type in types:
            if event_type in seen:
                fail(
                    f"src/domain/event-contract.json: {event_type} is listed twice "
                    f"({seen[event_type]} and {group}); each type belongs to exactly one list.",
                    errors,
                )
            seen[event_type] = group

    html = html_path.read_text(encoding="utf-8", errors="ignore")
    match = re.search(r"const SYNC_ELIGIBLE_EVENT_TYPES = new Set\(\[(.*?)\]\);", html, re.DOTALL)
    if not match:
        fail("index.html: SYNC_ELIGIBLE_EVENT_TYPES not found; the event contract check cannot run.", errors)
        return
    sync_eligible = set(EVENT_TYPE_LITERAL_RE.findall(match.group(1)))
    synced = set(contract.get("synced", []))
    for event_type in sorted(sync_eligible - synced):
        fail(f"index.html: {event_type} is in SYNC_ELIGIBLE_EVENT_TYPES but not in the contract's 'synced' list.", errors)
    for event_type in sorted(synced - sync_eligible):
        fail(f"src/domain/event-contract.json: {event_type} is listed as 'synced' but is not in SYNC_ELIGIBLE_EVENT_TYPES, so it never leaves the phone.", errors)

    sync_log = sync_log_path.read_text(encoding="utf-8", errors="ignore")
    server_types = set(re.findall(r'"([A-Z][A-Z0-9_]{3,})"', sync_log))
    for event_type in sorted(synced - server_types):
        fail(
            f"supabase/functions/sync-log/index.ts: synced event type {event_type} is not in "
            "ROLE_ALLOWED_EVENT_TYPES, so the server rejects it for every role but admin.",
            errors,
        )

    emitted: set[str] = set()
    for pattern in EVENT_TYPE_SOURCES:
        for found in pattern.finditer(html):
            emitted.update(EVENT_TYPE_LITERAL_RE.findall(found.group(1)))
    for event_type in sorted(emitted - set(seen)):
        fail(
            f"index.html writes event type {event_type}, which src/domain/event-contract.json does not "
            "classify. Add it to 'synced' (plus SYNC_ELIGIBLE_EVENT_TYPES, sync-log and the event_type "
            "enum), 'local_only' with a reason, 'not_events', or 'known_gaps' with its work package.",
            errors,
        )

    # WP-28: a synced type the phone never writes must say why (the server writes it, or the server
    # accepts it but nothing is built yet), so new sessions do not assume the feature exists.
    explained: dict[str, str] = {}
    for section in ("server_writes", "server_accepts_unused"):
        for key, types in contract.get(section, {}).items():
            if key == "_about":
                continue
            for event_type in types:
                if event_type in explained:
                    fail(
                        f"src/domain/event-contract.json: {event_type} is listed twice "
                        f"({explained[event_type]} and {section} [{key}]).",
                        errors,
                    )
                explained[event_type] = f"{section} [{key}]"
                if event_type not in synced:
                    fail(f"src/domain/event-contract.json: {event_type} is in {section} but not in 'synced'.", errors)
                elif event_type in emitted:
                    fail(
                        f"src/domain/event-contract.json: {event_type} is in {section} but index.html writes it; "
                        "take it out of that section.",
                        errors,
                    )
    for event_type in sorted(synced - emitted - set(explained)):
        fail(
            f"src/domain/event-contract.json: {event_type} is synced but index.html never writes it. Build it, "
            "remove it (SYNC_ELIGIBLE_EVENT_TYPES, 'synced', sync-log), or list it under 'server_writes' / "
            "'server_accepts_unused' with the reason (WP-28).",
            errors,
        )


def main() -> int:
    errors: list[str] = []
    check_required_paths(errors)
    check_html_files(errors)
    check_version_labels(errors)
    check_markdown_links(errors)
    check_domain_rules_sync(errors)
    check_offline_shell(errors)
    check_event_contract(errors)
    check_sql_structure(errors)
    check_migration_numbers(errors)
    check_python_syntax(errors)

    if errors:
        print("Repository check failed:")
        for error in errors:
            print(f"- {error}")
        return 1

    print("Repository check passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
