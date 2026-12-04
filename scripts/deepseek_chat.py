#!/usr/bin/env python3
"""DeepSeek chat completion via the vaulted custom.deepseek credential.

Reads ONE JSON request from stdin:
  {"model": "...", "messages": [...], "max_tokens": N, "temperature": T}
POSTs it to https://api.deepseek.com/chat/completions and prints the
response JSON to stdout.

The real API key NEVER appears here: add_surrogate_to_request() attaches a
surrogate that the runtime swaps for the real key at request time. Prompts
arrive via stdin, never argv. No redirects are followed.
"""
from __future__ import annotations

import json
import sys
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def main() -> None:
    try:
        req_json = json.load(sys.stdin)
    except Exception as exc:  # noqa: BLE001 - stdin must be valid JSON
        print(json.dumps({"error": f"invalid stdin JSON: {exc}"}))
        sys.exit(2)

    body = json.dumps({
        "model": req_json.get("model", "deepseek-chat"),
        "messages": req_json["messages"],
        "max_tokens": req_json.get("max_tokens", 1024),
        "temperature": req_json.get("temperature", 0),
    }).encode()

    req = urllib.request.Request(
        "https://api.deepseek.com/chat/completions",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    add_surrogate_to_request(req, "custom.deepseek", allowed_hosts=["api.deepseek.com"])
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=120) as resp:
            data = read_json_response(resp)
    except Exception as exc:  # noqa: BLE001 - report transport/API errors as JSON
        print(json.dumps({"error": f"deepseek request failed: {exc}"}))
        sys.exit(1)
    print(json.dumps(data))


if __name__ == "__main__":
    main()
