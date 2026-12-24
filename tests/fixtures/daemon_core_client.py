"""Ask a loopback backend questions through the daemon's own Core transport, without its console.

Usage: daemon_core_client.py <daemon-root> <base-url>, with a JSON list of calls on stdin.
"""

import json
import os
from pathlib import Path
import sys
import time


def outcome(response, describe_failure, *, accepted):
    """Report exactly what the console would receive, plus the state that it would name."""
    if response.ok:
        value = response.value
        return {"accepted": accepted, "text": value.response_text, "incomplete": value.incomplete,
                "tokens": value.tokens_used, "model": value.model, "presentation": value.presentation}
    failure = describe_failure(response.error)
    return {"accepted": accepted, "state": failure.state, "code": failure.code, "status": failure.status_code,
            "guidance": failure.guidance, "request_id": failure.request_id, "job_id": failure.job_id}


def main(daemon_root, base_url):
    sys.path.insert(0, daemon_root)
    import arcanos.env as runtime_env

    # A developer's own settings and credentials must never reach this fixture.
    runtime_env._BOOTSTRAPPED = True
    runtime_env._BASE_DIR = Path(os.environ["DATA_DIR"])
    from arcanos.backend_client import BackendApiClient
    from arcanos.cli.conversation_failures import describe_failure

    client = BackendApiClient(base_url, lambda: "synthetic-core-client-token", timeout_seconds=5)
    results = []
    for call in json.load(sys.stdin):
        response = client.request_core_conversation(
            call["messages"], call.get("metadata"), job_backed=call.get("jobBacked", False), inline=call.get("inline", False),
        )
        accepted = response.error is not None and response.error.kind == "pending"
        deadline = time.monotonic() + 20
        while response.error is not None and response.error.kind == "pending" and time.monotonic() < deadline:
            time.sleep(0.05)
            response = client.request_chat_job_result(response.error.continuation)
        results.append(outcome(response, describe_failure, accepted=accepted))
    print(json.dumps(results))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
