"""
ARCANOS Configuration Manager
Loads and validates environment variables with sensible defaults.
Uses a user-writable data dir for configuration, logs, and crash reports.
"""

import re
import sys
from pathlib import Path
from typing import Optional

from .backend_auth_client import validate_backend_url
from .env import (
    bootstrap_runtime_env,
    get_env,
    get_env_bool,
    get_env_float,
    get_env_int,
    get_env_path,
    get_fallback_env_path,
    get_primary_env_path,
    get_runtime_base_dir,
)
from .credential_verification import (
    has_configured_purpose_bound_credential_collision,
)

# Note: Removed PyInstaller frozen EXE detection - CLI agent runs as Python application
bootstrap_runtime_env()

BASE_DIR: Path = get_runtime_base_dir()
PRIMARY_ENV_PATH = get_primary_env_path()
FALLBACK_ENV_PATH = get_fallback_env_path()
ENV_PATHS = [PRIMARY_ENV_PATH] + (
    [FALLBACK_ENV_PATH]
    if FALLBACK_ENV_PATH and FALLBACK_ENV_PATH != PRIMARY_ENV_PATH
    else []
)
ENV_PATH = PRIMARY_ENV_PATH

def _resolve_data_dir() -> Path:
    """
    Purpose: Resolve and create the daemon data directory used for runtime state files.
    Inputs/Outputs: Reads DATA_DIR from env and returns a writable absolute Path.
    Edge cases: Relative DATA_DIR values are anchored to BASE_DIR; mkdir failures fail back to BASE_DIR.
    """
    configured_data_dir = get_env_path("DATA_DIR")
    if configured_data_dir is None:
        # //audit assumption: DATA_DIR is optional; failure risk: downstream files use an unset path; invariant: fallback path is always available; handling strategy: use BASE_DIR when DATA_DIR is missing.
        resolved_data_dir = BASE_DIR
    elif configured_data_dir.is_absolute():
        # //audit assumption: absolute DATA_DIR should be honored; failure risk: writing to unexpected location; invariant: explicit operator choice wins; handling strategy: accept absolute path as-is.
        resolved_data_dir = configured_data_dir
    else:
        # //audit assumption: relative DATA_DIR should be rooted predictably; failure risk: CWD-dependent writes; invariant: relative paths anchor to BASE_DIR; handling strategy: join relative path to BASE_DIR.
        resolved_data_dir = BASE_DIR / configured_data_dir

    try:
        resolved_data_dir.mkdir(parents=True, exist_ok=True)
    except OSError:
        # //audit assumption: DATA_DIR creation can fail in restricted envs; failure risk: daemon startup crash; invariant: fallback remains writable in most installs; handling strategy: degrade to BASE_DIR and ensure it exists.
        BASE_DIR.mkdir(parents=True, exist_ok=True)
        return BASE_DIR

    return resolved_data_dir


def _resolve_data_path(key: str, default_relative_path: Path) -> Path:
    """
    Purpose: Resolve optional env path values against DATA_DIR for daemon state files.
    Inputs/Outputs: env key + default relative path; returns absolute Path.
    Edge cases: Relative overrides are anchored to DATA_DIR to avoid CWD-dependent behavior.
    """
    override_path = get_env_path(key)
    if override_path is None:
        # //audit assumption: explicit override may be absent; failure risk: None passed into path consumers; invariant: deterministic fallback path; handling strategy: default to DATA_DIR-relative path.
        return DATA_DIR / default_relative_path
    if override_path.is_absolute():
        # //audit assumption: absolute override should bypass DATA_DIR anchoring; failure risk: unexpected base path; invariant: explicit override remains authoritative; handling strategy: return override directly.
        return override_path
    # //audit assumption: relative override should still be sandboxed under DATA_DIR; failure risk: writes outside intended data tree; invariant: final path is DATA_DIR-scoped; handling strategy: join relative override to DATA_DIR.
    return DATA_DIR / override_path


DATA_DIR: Path = _resolve_data_dir()
# //audit assumption: DATA_DIR may be omitted in most installs; failure risk: unwritable default paths; invariant: DATA_DIR always resolves to a writable Path; handling strategy: normalize + mkdir + BASE_DIR fallback.


def get_backend_base_url() -> Optional[str]:
    raw = (
        get_env("ARCANOS_BACKEND_URL")
        or get_env("SERVER_URL")
        or get_env("BACKEND_URL")
    )
    if not raw:
        return None
    trimmed = raw.strip()
    if not trimmed:
        return None
    return trimmed.rstrip("/")


def get_automation_auth() -> tuple[str, str]:
    header_name = (get_env("ARCANOS_AUTOMATION_HEADER", "x-arcanos-automation") or "x-arcanos-automation").lower()
    secret = (get_env("ARCANOS_AUTOMATION_SECRET", "") or "").strip()
    if secret and has_configured_purpose_bound_credential_collision(
        credential=secret,
        own_environment_name="ARCANOS_AUTOMATION_SECRET",
        read_environment_value=get_env,
    ):
        secret = ""
    return header_name, secret


def get_backend_token() -> Optional[str]:
    """
    Purpose: Resolve backend auth token from canonical and compatibility env keys.
    Inputs/Outputs: Reads process env and returns the first non-empty token string.
    Edge cases: Ignores blank values so whitespace-only secrets cannot be treated as valid credentials.
    """
    # //audit The backend token is resolved with the following precedence, returning the first non-empty value:
    # //audit 1. BACKEND_TOKEN: The canonical generic backend credential.
    # //audit 2. ARCANOS_API_KEY: A compatibility fallback for certain deployments.
    # //audit 3. ADMIN_KEY: A final compatibility fallback for generic backend auth.
    for key in ("BACKEND_TOKEN", "ARCANOS_API_KEY", "ADMIN_KEY"):
        token = (get_env(key) or "").strip()
        if token:
            return token

    return None


MIN_DAEMON_ACCESS_TOKEN_LENGTH = 32
MAX_DAEMON_ACCESS_TOKEN_LENGTH = 4_096
_DAEMON_ACCESS_TOKEN_PLACEHOLDER_PATTERN = re.compile(
    r"^(?:<[^>]+>|(?:change[-_]?me|example|placeholder)(?:[-_].*)?|replace[-_]?with(?:[-_].*)?)$",
    re.IGNORECASE,
)


def is_valid_daemon_access_token(value: Optional[str]) -> bool:
    """
    Purpose: Validate the dedicated daemon-plane token without normalizing it.
    Inputs/Outputs: Optional raw token; returns whether it satisfies the transport contract.
    Edge cases: Counts UTF-16 code units to match the TypeScript server's string-length limits.
    """
    if not isinstance(value, str):
        return False

    utf16_length = len(value.encode("utf-16-le", errors="surrogatepass")) // 2
    return (
        MIN_DAEMON_ACCESS_TOKEN_LENGTH <= utf16_length <= MAX_DAEMON_ACCESS_TOKEN_LENGTH
        and value == value.strip()
        and not any(character.isspace() for character in value)
        and _DAEMON_ACCESS_TOKEN_PLACEHOLDER_PATTERN.fullmatch(value) is None
    )


def get_daemon_access_token() -> Optional[str]:
    """
    Purpose: Read the dedicated daemon-plane credential without peer reuse.
    Inputs/Outputs: Returns the exact valid ARCANOS_DAEMON_ACCESS_TOKEN or None.
    Edge cases: Preserves its grammar and never uses generic fallback tokens.
    """
    token = get_env("ARCANOS_DAEMON_ACCESS_TOKEN")
    if not isinstance(token, str) or not is_valid_daemon_access_token(token):
        return None
    if has_configured_purpose_bound_credential_collision(
        credential=token,
        own_environment_name="ARCANOS_DAEMON_ACCESS_TOKEN",
        read_environment_value=get_env,
    ):
        return None
    return token


def is_valid_control_plane_access_token(value: Optional[str]) -> bool:
    """Validate the backend's exact, bounded visible-ASCII bearer grammar."""
    return (
        is_valid_daemon_access_token(value)
        and re.fullmatch(r"[\x21-\x7E]+", value) is not None
    )


def get_control_plane_access_token() -> Optional[str]:
    """Read only the dedicated control-plane credential, rejecting peer reuse."""
    token = get_env("ARCANOS_CONTROL_PLANE_ACCESS_TOKEN")
    if not is_valid_control_plane_access_token(token):
        return None
    if has_configured_purpose_bound_credential_collision(
        credential=token,
        own_environment_name="ARCANOS_CONTROL_PLANE_ACCESS_TOKEN",
        read_environment_value=get_env,
    ):
        return None
    return token


def get_action_plan_executor_token() -> Optional[str]:
    """
    Purpose: Read the ActionPlan executor credential without canonical peer reuse.
    Inputs/Outputs: Returns its existing raw non-empty value or None.
    Edge cases: Preserves downstream required-value validation and trimming.
    """
    token = get_env("ACTION_PLAN_EXECUTOR_TOKEN") or None
    if token and has_configured_purpose_bound_credential_collision(
        credential=token,
        own_environment_name="ACTION_PLAN_EXECUTOR_TOKEN",
        read_environment_value=get_env,
    ):
        return None
    return token


def get_local_agent_executor_token() -> Optional[str]:
    """
    Purpose: Read the local-agent credential without canonical peer reuse.
    Inputs/Outputs: Returns its existing raw non-empty value or None.
    Edge cases: Preserves downstream required-value validation and trimming.
    """
    token = get_env("ARCANOS_LOCAL_AGENT_EXECUTOR_TOKEN") or None
    if token and has_configured_purpose_bound_credential_collision(
        credential=token,
        own_environment_name="ARCANOS_LOCAL_AGENT_EXECUTOR_TOKEN",
        read_environment_value=get_env,
    ):
        return None
    return token


def get_debug_server_token() -> Optional[str]:
    """
    Purpose: Read the debug-server credential without accepting a configured peer.
    Inputs/Outputs: Reads DEBUG_SERVER_TOKEN and canonical application peers.
    Edge cases: Preserves the existing raw-value and optional-setting semantics.
    """
    token = get_env("DEBUG_SERVER_TOKEN") or None
    if token and has_configured_purpose_bound_credential_collision(
        credential=token,
        own_environment_name="DEBUG_SERVER_TOKEN",
        read_environment_value=get_env,
    ):
        return None
    return token


_DEBUG_LOG_PATH_OVERRIDE = get_env_path("DEBUG_LOG_PATH")

# The first-party Core client: every ordinary conversation goes to ARCANOS Core and
# inference is backend-only. Local inference requires choosing another mode explicitly.
CORE_ROUTING_MODE = "core"
# Sample addresses from earlier templates. Sending a credential there would expose it.
TEMPLATE_BACKEND_URLS = frozenset({"https://your-app.railway.app", "https://<your-service>.up.railway.app"})
_ROUTING_MODE = (get_env("BACKEND_ROUTING_MODE") or CORE_ROUTING_MODE).strip().lower()


class Config:
    """Central configuration for ARCANOS daemon"""

    ENV_PATH: Path = ENV_PATH
    FALLBACK_ENV_PATH: Optional[Path] = FALLBACK_ENV_PATH
    ENV_PATHS: list[Path] = ENV_PATHS

    # ============================================
    # Local Provider (required only by modes that run local inference)
    # ============================================
    OPENAI_API_KEY: str = get_env("OPENAI_API_KEY", "") or ""

    # ============================================
    # Backend Settings
    # ============================================
    BACKEND_URL: Optional[str] = get_backend_base_url()
    BACKEND_TOKEN: Optional[str] = get_backend_token()
    DAEMON_ACCESS_TOKEN: Optional[str] = get_daemon_access_token()
    CONTROL_PLANE_ACCESS_TOKEN: Optional[str] = get_control_plane_access_token()
    ARCANOS_JOB_READ_TOKEN: Optional[str] = (
        get_env("ARCANOS_JOB_READ_TOKEN") or None
    )
    BACKEND_LOGIN_EMAIL: Optional[str] = get_env("BACKEND_LOGIN_EMAIL")
    BACKEND_ALLOW_GPT_ID_AUTH: bool = get_env_bool("BACKEND_ALLOW_GPT_ID_AUTH", False)

    # Identity used for x-gpt-id auth mode and for backend routing.
    BACKEND_GPT_ID: str = get_env("BACKEND_GPT_ID", "arcanos-daemon") or "arcanos-daemon"

    # ============================================
    # Agentic Coding Assistant Settings
    # ============================================
    # Unset leaves the coding loop out of Core conversations, where a code example in an
    # answer must not start approval prompts or follow-up generation by itself.
    AGENTIC_ENABLED: bool = get_env_bool("AGENTIC_ENABLED", _ROUTING_MODE != CORE_ROUTING_MODE)
    AGENT_MAX_STEPS: int = get_env_int("AGENT_MAX_STEPS", 6)

    REPO_INDEX_ENABLED: bool = get_env_bool("REPO_INDEX_ENABLED", True)
    REPO_INDEX_MAX_FILES: int = get_env_int("REPO_INDEX_MAX_FILES", 800)
    REPO_INDEX_MAX_CHARS: int = get_env_int("REPO_INDEX_MAX_CHARS", 50000)

    
    # ============================================
    # Policy Guardrails / Safe Mode
    # ============================================
    POLICY_MAX_PATCHES_PER_SESSION: int = get_env_int("POLICY_MAX_PATCHES_PER_SESSION", 20)
    POLICY_LARGE_DIFF_CHAR_THRESHOLD: int = get_env_int("POLICY_LARGE_DIFF_CHAR_THRESHOLD", 8000)
    POLICY_MAX_CONSECUTIVE_FAILURES: int = get_env_int("POLICY_MAX_CONSECUTIVE_FAILURES", 3)
    POLICY_RATE_LIMIT_PATCHES_PER_MINUTE: int = get_env_int("POLICY_RATE_LIMIT_PATCHES_PER_MINUTE", 6)
    POLICY_RATE_LIMIT_COMMANDS_PER_MINUTE: int = get_env_int("POLICY_RATE_LIMIT_COMMANDS_PER_MINUTE", 10)

    DATA_DIR: Path = DATA_DIR
    HISTORY_DB_PATH: Path = _resolve_data_path("HISTORY_DB_PATH", Path("history.db"))
    PATCH_BACKUP_DIR: Path = _resolve_data_path("PATCH_BACKUP_DIR", Path("patch_backups"))
    AUTOMATIONS_FILE: Path = _resolve_data_path("AUTOMATIONS_FILE", Path("automations.toml"))

    PATCH_TOKEN_START: str = get_env("PATCH_TOKEN_START", "---patch.start---") or "---patch.start---"
    PATCH_TOKEN_END: str = get_env("PATCH_TOKEN_END", "---patch.end---") or "---patch.end---"

    BACKEND_ALLOW_HTTP: bool = get_env_bool("BACKEND_ALLOW_HTTP", False)
    BACKEND_JWT_SECRET: Optional[str] = get_env("BACKEND_JWT_SECRET") or None
    BACKEND_JWT_PUBLIC_KEY: Optional[str] = get_env("BACKEND_JWT_PUBLIC_KEY") or None
    BACKEND_JWT_JWKS_URL: Optional[str] = get_env("BACKEND_JWT_JWKS_URL") or None
    BACKEND_ROUTING_MODE: str = _ROUTING_MODE
    # //audit assumption: prefixes are comma-separated; risk: empty tokens; invariant: trimmed list; strategy: strip and filter.
    BACKEND_DEEP_PREFIXES: list[str] = [
        prefix.strip()
        for prefix in (get_env("BACKEND_DEEP_PREFIXES", "deep:,backend:") or "deep:,backend:").split(",")
        if prefix.strip()
    ]
    BACKEND_FALLBACK_TO_LOCAL: bool = get_env_bool("BACKEND_FALLBACK_TO_LOCAL", True)
    BACKEND_REQUEST_TIMEOUT: int = get_env_int("BACKEND_REQUEST_TIMEOUT", 15)
    CONVERSATION_RECOVERY_ENABLED: bool = get_env_bool("CONVERSATION_RECOVERY_ENABLED", True)
    BACKEND_SEND_UPDATES: bool = get_env_bool("BACKEND_SEND_UPDATES", True)
    BACKEND_CHAT_MODEL: Optional[str] = get_env("BACKEND_CHAT_MODEL") or None
    BACKEND_VISION_MODEL: Optional[str] = get_env("BACKEND_VISION_MODEL") or None
    BACKEND_TRANSCRIBE_MODEL: Optional[str] = get_env("BACKEND_TRANSCRIBE_MODEL") or None
    BACKEND_HISTORY_LIMIT: int = get_env_int("BACKEND_HISTORY_LIMIT", 8)
    BACKEND_VISION_ENABLED: bool = get_env_bool("BACKEND_VISION_ENABLED", False)
    BACKEND_TRANSCRIBE_ENABLED: bool = get_env_bool("BACKEND_TRANSCRIBE_ENABLED", False)
    # Phase 2E ActionPlan execution uses a purpose-bound executor identity.
    # These settings are intentionally separate from generic daemon/backend auth.
    ACTION_PLAN_EXECUTION_PROTOCOL_V2_ENABLED: bool = get_env_bool(
        "ACTION_PLAN_EXECUTION_PROTOCOL_V2_ENABLED", False
    )
    # Historical Phase 2E tests may enable this in-process only. It is deliberately
    # not environment-backed so deployed runtimes cannot restore the unsafe route.
    ACTION_PLAN_LEGACY_CHARACTERIZATION_TEST_SEAM: bool = False
    ACTION_PLAN_EXECUTOR_TOKEN: Optional[str] = get_action_plan_executor_token()
    ACTION_PLAN_EXECUTOR_PRINCIPAL_ID: Optional[str] = (
        get_env("ACTION_PLAN_EXECUTOR_PRINCIPAL_ID") or None
    )
    ACTION_PLAN_EXECUTOR_INSTANCE_ID: Optional[str] = (
        get_env("ACTION_PLAN_EXECUTOR_INSTANCE_ID") or None
    )
    ACTION_PLAN_EXECUTOR_AGENT_ID: Optional[str] = (
        get_env("ACTION_PLAN_EXECUTOR_AGENT_ID") or None
    )
    ACTION_PLAN_EXECUTOR_EXPECTED_REALM: Optional[str] = (
        get_env("ACTION_PLAN_EXECUTOR_EXPECTED_REALM") or None
    )
    ACTION_PLAN_EXECUTION_JOURNAL_PATH: Path = (
        DATA_DIR / "action_plan_execution" / "journal.sqlite3"
    )
    # The outbound local-agent worker is opt-in and never exposes an inbound API.
    LOCAL_AGENT_ENABLED: bool = get_env_bool(
        "ARCANOS_LOCAL_AGENT_ENABLED",
        False,
    )
    LOCAL_AGENT_EXECUTOR_TOKEN: Optional[str] = get_local_agent_executor_token()
    LOCAL_AGENT_EXECUTOR_PRINCIPAL_ID: Optional[str] = (
        get_env("ARCANOS_LOCAL_AGENT_EXECUTOR_PRINCIPAL_ID") or None
    )
    LOCAL_AGENT_EXECUTOR_INSTANCE_ID: Optional[str] = (
        get_env("ARCANOS_LOCAL_AGENT_EXECUTOR_INSTANCE_ID") or None
    )
    LOCAL_AGENT_EXECUTOR_DEVICE_ID: Optional[str] = (
        get_env("ARCANOS_LOCAL_AGENT_EXECUTOR_DEVICE_ID") or None
    )
    # When backend would be chosen, route to backend only if confidence >= threshold; else local. 0.0=always local, 1.0=always backend when otherwise chosen.
    BACKEND_CONFIDENCE_THRESHOLD: float = get_env_float("BACKEND_CONFIDENCE_THRESHOLD", 0.5)
    REGISTRY_CACHE_TTL_MINUTES: int = get_env_int("REGISTRY_CACHE_TTL_MINUTES", 10)

    # ============================================
    # Rate Limiting
    # ============================================
    MAX_REQUESTS_PER_HOUR: int = get_env_int("MAX_REQUESTS_PER_HOUR", 60)
    MAX_TOKENS_PER_DAY: int = get_env_int("MAX_TOKENS_PER_DAY", 100000)
    MAX_COST_PER_DAY: float = get_env_float("MAX_COST_PER_DAY", 10.0)

    # ============================================
    # Feature Flags
    # ============================================
    TELEMETRY_ENABLED: bool = get_env_bool("TELEMETRY_ENABLED", False)
    SENTRY_DSN: Optional[str] = get_env("SENTRY_DSN")
    AUTO_START: bool = get_env_bool("AUTO_START", False)
    VOICE_ENABLED: bool = get_env_bool("VOICE_ENABLED", True)
    VISION_ENABLED: bool = get_env_bool("VISION_ENABLED", True)
    SPEAK_RESPONSES: bool = get_env_bool("SPEAK_RESPONSES", False)
    STREAM_RESPONSES: bool = get_env_bool("STREAM_RESPONSES", True)

    # ============================================
    # AI Model Settings
    # ============================================
    OPENAI_MODEL: str = get_env("OPENAI_MODEL", "gpt-4.1-mini") or "gpt-4.1-mini"
    OPENAI_VISION_MODEL: str = get_env("OPENAI_VISION_MODEL", "gpt-4o") or "gpt-4o"
    OPENAI_TRANSCRIBE_MODEL: str = get_env("OPENAI_TRANSCRIBE_MODEL", "whisper-1") or "whisper-1"
    OPENAI_IMAGE_MODEL: str = get_env("OPENAI_IMAGE_MODEL", "dall-e-3") or "dall-e-3"
    TEMPERATURE: float = get_env_float("TEMPERATURE", 0.7)
    MAX_TOKENS: int = get_env_int("MAX_TOKENS", 2048)
    REQUEST_TIMEOUT: int = get_env_int("REQUEST_TIMEOUT", 30)

    # ============================================
    # Storage Paths
    # ============================================
    BASE_DIR: Path = BASE_DIR  # module-level resolved base dir (frozen/user data or project root fallback)
    MEMORY_FILE: Path = BASE_DIR / (get_env("MEMORY_FILE", "memories.json") or "memories.json")
    LOG_DIR: Path = BASE_DIR / (get_env("LOG_DIR", "logs") or "logs")
    # Debug log for instrumentation; override with DEBUG_LOG_PATH env (absolute path) for portability.
    DEBUG_LOG_PATH: Path = (
        _DEBUG_LOG_PATH_OVERRIDE
        if _DEBUG_LOG_PATH_OVERRIDE
        else (BASE_DIR / (get_env("LOG_DIR", "logs") or "logs") / "debug.log")
    )
    SCREENSHOT_DIR: Path = BASE_DIR / (get_env("SCREENSHOT_DIR", "screenshots") or "screenshots")
    CRASH_REPORTS_DIR: Path = BASE_DIR / "crash_reports"
    TELEMETRY_DIR: Path = BASE_DIR / "telemetry"

    # ============================================
    # Security Settings
    # ============================================
    # Run shell commands with elevation (UAC on Windows, sudo on Unix) so admin-required tasks work. Prompt per run when True.
    RUN_ELEVATED: bool = get_env_bool("RUN_ELEVATED", False)
    # Prompt "Do you confirm this action?" before sensitive daemon commands (run, mouse, keyboard, etc.). Set false to skip.
    CONFIRM_SENSITIVE_ACTIONS: bool = (get_env("CONFIRM_SENSITIVE_ACTIONS", "true") or "true").strip().lower() in ("true", "1", "yes")
    ALLOW_DANGEROUS_COMMANDS: bool = get_env_bool("ALLOW_DANGEROUS_COMMANDS", False)
    COMMAND_WHITELIST: list[str] = [
        cmd.strip() for cmd in (get_env("COMMAND_WHITELIST", "") or "").split(",") if cmd.strip()
    ]
    COMMAND_BLACKLIST: list[str] = [
        cmd.strip() for cmd in (get_env("COMMAND_BLACKLIST", "format,cipher,takeown") or "format,cipher,takeown").split(",") if cmd.strip()
    ]

    # Default dangerous commands
    DEFAULT_DANGEROUS_COMMANDS: list[str] = [
        "rm -rf", "del /f", "format", "diskpart", "reg delete",
        "shutdown", "restart", "taskkill /f", "cipher /w"
    ]

    # ============================================
    # UI Settings
    # ============================================
    COLOR_SCHEME: str = get_env("COLOR_SCHEME", "dark") or "dark"
    SHOW_WELCOME: bool = get_env_bool("SHOW_WELCOME", True)
    # The backend reports no cost, so a table after each Core answer would show an unsupported total.
    SHOW_STATS: bool = get_env_bool("SHOW_STATS", _ROUTING_MODE != CORE_ROUTING_MODE)

    # ============================================
    # Version & Update checker
    # ============================================
    VERSION: str = "1.1.2"
    APP_NAME: str = "ARCANOS"
    # GitHub "owner/repo" for releases. If set, the app checks for updates on startup.
    GITHUB_RELEASES_REPO: Optional[str] = get_env("GITHUB_RELEASES_REPO") or None

    # ============================================
    # Developer/Debug Settings
    # ============================================
    IDE_AGENT_DEBUG: bool = (get_env("IDE_AGENT_DEBUG", "") or "").lower() in ("1", "true", "yes")
    DAEMON_DEBUG_PORT: int = get_env_int("DAEMON_DEBUG_PORT", 0)
    # New debug server config (prefer these over legacy envs when set)
    DEBUG_SERVER_ENABLED: bool = (get_env("DEBUG_SERVER_ENABLED", "") or "").lower() in ("1", "true", "yes")
    DEBUG_SERVER_PORT: int = get_env_int("DEBUG_SERVER_PORT", 9999)
    DEBUG_SERVER_LOG_LEVEL: str = get_env("DEBUG_SERVER_LOG_LEVEL", "INFO") or "INFO"
    DEBUG_SERVER_RATE_LIMIT: int = get_env_int("DEBUG_SERVER_RATE_LIMIT", 60)
    DEBUG_SERVER_METRICS_ENABLED: bool = get_env_bool("DEBUG_SERVER_METRICS_ENABLED", True)
    # WARNING: Enabling CORS on unauthenticated debug server is a security risk.
    # Only enable if you have implemented authentication or are in a secure development environment.
    DEBUG_SERVER_CORS_ENABLED: bool = get_env_bool("DEBUG_SERVER_CORS_ENABLED", False)
    # Security: Disable token-in-query by default (headers-only auth). Set to true to allow ?token= for development.
    DEBUG_SERVER_ALLOW_QUERY_TOKEN: bool = get_env_bool("DEBUG_SERVER_ALLOW_QUERY_TOKEN", False)
    DEBUG_SERVER_LOG_RETENTION_DAYS: int = get_env_int("DEBUG_SERVER_LOG_RETENTION_DAYS", 7)
    # Security: Authentication token for debug server (required for non-read-only endpoints)
    # Generate a secure random token: python -c "import secrets; print(secrets.token_urlsafe(32))"
    DEBUG_SERVER_TOKEN: Optional[str] = get_debug_server_token()
    # Security: Allow unauthenticated access to debug server (default: false, only for development)
    DEBUG_SERVER_ALLOW_UNAUTHENTICATED: bool = get_env_bool("DEBUG_SERVER_ALLOW_UNAUTHENTICATED", False)
    
    # ============================================
    # Daemon Settings
    # ============================================
    # Heartbeat interval for daemon (seconds)
    DAEMON_HEARTBEAT_INTERVAL_SECONDS: int = get_env_int("DAEMON_HEARTBEAT_INTERVAL_SECONDS", 60)
    # Command poll interval for daemon (seconds)
    DAEMON_COMMAND_POLL_INTERVAL_SECONDS: int = get_env_int("DAEMON_COMMAND_POLL_INTERVAL_SECONDS", 30)
    # Shell override for terminal commands
    ARCANOS_SHELL: Optional[str] = get_env("ARCANOS_SHELL") or None
    
    # ============================================
    # OpenAI Base URL (for custom endpoints)
    # ============================================
    OPENAI_BASE_URL: Optional[str] = get_env("OPENAI_BASE_URL") or get_env("OPENAI_API_BASE_URL") or get_env("OPENAI_API_BASE") or None

    @classmethod
    def is_core_client(cls) -> bool:
        """Report whether ordinary conversation belongs exclusively to ARCANOS Core."""
        return cls.BACKEND_ROUTING_MODE == CORE_ROUTING_MODE

    @classmethod
    def local_fallback_allowed(cls) -> bool:
        """The Core client reports a backend failure; it never substitutes local inference."""
        return cls.BACKEND_FALLBACK_TO_LOCAL and not cls.is_core_client()

    @classmethod
    def requires_local_provider(cls) -> bool:
        """Backend-only modes start without a local OpenAI key. A mistyped mode is reported before any key is asked for."""
        return cls.BACKEND_ROUTING_MODE in ("local", "hybrid") or (
            cls.BACKEND_ROUTING_MODE == "backend" and cls.BACKEND_FALLBACK_TO_LOCAL
        )

    @classmethod
    def validate(cls) -> tuple[bool, list[str]]:
        """
        Validate configuration and return (is_valid, errors)
        """
        errors = []

        # Check required settings
        if cls.requires_local_provider() and not cls.OPENAI_API_KEY:
            errors.append("OPENAI_API_KEY is required. Get one from https://platform.openai.com/api-keys")

        # Validate rate limits
        if cls.MAX_REQUESTS_PER_HOUR < 1:
            errors.append("MAX_REQUESTS_PER_HOUR must be at least 1")
        if cls.MAX_TOKENS_PER_DAY < 1000:
            errors.append("MAX_TOKENS_PER_DAY must be at least 1000")
        if cls.MAX_COST_PER_DAY < 0.01:
            errors.append("MAX_COST_PER_DAY must be at least 0.01")

        # Validate backend settings
        if cls.BACKEND_ROUTING_MODE not in {CORE_ROUTING_MODE, "local", "backend", "hybrid"}:
            # //audit assumption: routing mode should be valid; risk: invalid routing; invariant: allowed values; strategy: add error.
            errors.append("BACKEND_ROUTING_MODE must be one of: core, local, backend, hybrid")
        if cls.BACKEND_REQUEST_TIMEOUT < 1:
            # //audit assumption: backend timeout positive; risk: invalid timeout; invariant: >=1; strategy: add error.
            errors.append("BACKEND_REQUEST_TIMEOUT must be at least 1 second")
        if cls.BACKEND_HISTORY_LIMIT < 0:
            # //audit assumption: history limit non-negative; risk: invalid limit; invariant: >=0; strategy: add error.
            errors.append("BACKEND_HISTORY_LIMIT must be 0 or greater")
        if not (0.0 <= cls.BACKEND_CONFIDENCE_THRESHOLD <= 1.0):
            errors.append("BACKEND_CONFIDENCE_THRESHOLD must be between 0.0 and 1.0")
        if cls.REGISTRY_CACHE_TTL_MINUTES < 1:
            # //audit assumption: registry TTL must be positive; risk: excessive fetches; invariant: >=1; strategy: add error.
            errors.append("REGISTRY_CACHE_TTL_MINUTES must be at least 1")

        # Validate AI settings
        if not (0.0 <= cls.TEMPERATURE <= 2.0):
            errors.append("TEMPERATURE must be between 0.0 and 2.0")
        if cls.MAX_TOKENS < 10:
            errors.append("MAX_TOKENS must be at least 10")
        if cls.REQUEST_TIMEOUT < 5:
            errors.append("REQUEST_TIMEOUT must be at least 5 seconds")

        # Create directories
        for directory in [
            cls.DATA_DIR,
            cls.PATCH_BACKUP_DIR,
            cls.HISTORY_DB_PATH.parent,
            cls.AUTOMATIONS_FILE.parent,
            cls.LOG_DIR,
            cls.SCREENSHOT_DIR,
            cls.CRASH_REPORTS_DIR,
            cls.TELEMETRY_DIR,
        ]:
            # //audit assumption: runtime directories must exist before daemon writes; failure risk: delayed filesystem errors during requests; invariant: parent directories are created at startup; handling strategy: eager mkdir with exist_ok.
            directory.mkdir(parents=True, exist_ok=True)

        return len(errors) == 0, errors

    @classmethod
    def get_dangerous_commands(cls) -> list[str]:
        """Get list of dangerous commands considering whitelist"""
        if cls.COMMAND_WHITELIST:
            return []  # Whitelist overrides everything
        return cls.DEFAULT_DANGEROUS_COMMANDS + cls.COMMAND_BLACKLIST


# Validate on import (non-fatal - allows importing config for reading)
is_valid, validation_errors = Config.validate()
if not is_valid:
    print("Configuration Errors:")
    for error in validation_errors:
        print(f"   - {error}")
    print("\nCheck your .env file and fix the errors above.")


def validate_required_config(exit_on_error: bool = True) -> bool:
    """
    Fail-fast validation for required configuration.
    Exits with code 1 if required vars are missing (unless exit_on_error=False).
    
    Args:
        exit_on_error: If True, call sys.exit(1) on validation failure
        
    Returns:
        True if valid, False if invalid (only returned if exit_on_error=False)
    """
    is_valid, errors = Config.validate()
    
    if not is_valid:
        print("[❌ CONFIG VALIDATION FAILED]")
        print("Required configuration is missing or invalid:")
        for error in errors:
            print(f"  - {error}")
        print("\nApplication cannot start. Please set the required variables.")
        
        if exit_on_error:
            sys.exit(1)
        return False
    
    return True


def validate_core_client_config(exit_on_error: bool = True, *, conversation: bool = True) -> bool:
    """
    Purpose: Check what the Core client needs before it can hold a conversation.
    Inputs/Outputs: exit flag and whether questions follow; returns whether the connection settings are usable.
    Edge cases: Other modes pass unchecked. Values are never printed, only setting names. A status read and the
    local agent have credentials of their own, so they start without the one for conversation.
    """
    if not Config.is_core_client():
        return True

    errors = []
    if not Config.BACKEND_URL or Config.BACKEND_URL in TEMPLATE_BACKEND_URLS:
        errors.append("BACKEND_URL is not set. It is the address of your ARCANOS backend.")
    else:
        try:
            validate_backend_url(Config.BACKEND_URL, Config.BACKEND_ALLOW_HTTP)
        except ValueError:
            errors.append("BACKEND_URL must be an https:// address. Plain http:// works only on this computer.")
    if conversation and not (Config.BACKEND_TOKEN or Config.BACKEND_ALLOW_GPT_ID_AUTH or Config.LOCAL_AGENT_ENABLED):
        errors.append("BACKEND_TOKEN is not set. It is the credential your backend issued for this client.")
    elif conversation and Config.BACKEND_TOKEN and re.fullmatch(r"[\x20-\x7e]+", Config.BACKEND_TOKEN) is None:
        errors.append("BACKEND_TOKEN contains a character that cannot be sent, such as a curly quote. Copy it again.")
    if not errors:
        return True

    print("Invalid configuration: the ARCANOS Core client cannot start.")
    for error in errors:
        print(f"  - {error}")
    print(f"Edit {Config.ENV_PATH}, then start again.")
    print("To use a local OpenAI model instead, set OPENAI_API_KEY and BACKEND_ROUTING_MODE=local, "
          "and leave BACKEND_URL, SERVER_URL and ARCANOS_BACKEND_URL unset.")
    if exit_on_error:
        sys.exit(1)
    return False
