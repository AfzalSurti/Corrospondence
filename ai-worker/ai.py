"""Calls to the AI model through OpenRouter. Every call is recorded in ai_usage.

Only the worker talks to the AI (docs/BACKBONE.md section 1). The model name is a
setting (OPENROUTER_MODEL). Answers are asked for as JSON and checked before use.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request

API_URL = "https://openrouter.ai/api/v1/chat/completions"
DEFAULT_MODEL = "openai/gpt-4o-mini"


class AiError(RuntimeError):
    pass


class AiClient:
    def __init__(self, conn, api_key: str | None = None, model: str | None = None):
        self.conn = conn
        self.api_key = api_key if api_key is not None else os.environ.get("OPENROUTER_API_KEY", "")
        self.model = model or os.environ.get("OPENROUTER_MODEL") or DEFAULT_MODEL
        # A stronger model only for writing letters; searching and questions stay on the cheaper one.
        self.draft_model = os.environ.get("OPENROUTER_DRAFT_MODEL") or self.model

    @property
    def configured(self) -> bool:
        return bool(self.api_key)

    def chat_json(self, system: str, user: str, *, job: dict | None = None, user_id: int | None = None,
                  max_tokens: int = 3000, temperature: float = 0.2, model: str | None = None) -> dict:
        """Sends one request and returns the answer parsed as a JSON object."""
        if not self.configured:
            raise AiError("AI is not set up: OPENROUTER_API_KEY is missing in ai-worker/.env")
        body = {
            "model": model or self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": temperature,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
            "usage": {"include": True},  # OpenRouter then returns the cost
        }
        for attempt in (1, 2):  # an answer that was cut off or is not JSON is asked for once more
            data = self._post(body)
            self._record_usage(data, job, user_id)
            try:
                choice = data["choices"][0]
                content = choice["message"]["content"]
            except (KeyError, IndexError, TypeError) as error:
                raise AiError(f"Unexpected AI answer: {str(data)[:300]}") from error
            try:
                return parse_json_answer(content)
            except AiError:
                if attempt == 2:
                    raise
                if choice.get("finish_reason") == "length":
                    body["max_tokens"] = max_tokens * 2

    def _post(self, body: dict) -> dict:
        request = urllib.request.Request(
            API_URL,
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
                "X-Title": "AE Correspondence",
            },
            method="POST",
        )
        last_error = None
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=180) as response:
                    return json.loads(response.read().decode("utf-8"))
            except urllib.error.HTTPError as error:
                detail = error.read().decode("utf-8", "replace")[:300]
                last_error = AiError(f"AI service answered {error.code}: {detail}")
                if error.code not in (408, 429, 500, 502, 503, 504):
                    raise last_error from error
            except (urllib.error.URLError, TimeoutError) as error:
                last_error = AiError(f"AI service not reachable: {error}")
            time.sleep(3 * (attempt + 1))
        raise last_error

    def _record_usage(self, data: dict, job: dict | None, user_id: int | None) -> None:
        usage = data.get("usage") or {}
        self.conn.execute(
            """INSERT INTO ai_usage (project_id, user_id, job_id, model, tokens_in, tokens_out, cost)
               VALUES (%s, %s, %s, %s, %s, %s, %s)""",
            (
                job.get("project_id") if job else None,
                user_id,
                job.get("id") if job else None,
                data.get("model") or self.model,
                int(usage.get("prompt_tokens") or 0),
                int(usage.get("completion_tokens") or 0),
                usage.get("cost"),
            ),
        )


def parse_json_answer(content: str) -> dict:
    """The model is asked for JSON; this also copes with ```json fences around it."""
    text = (content or "").strip()
    if text.startswith("```"):
        text = text.strip("`")
        text = text[text.find("{"):]
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < start:
        raise AiError("The AI did not answer in the expected format")
    try:
        value = json.loads(text[start:end + 1])
    except json.JSONDecodeError as error:
        raise AiError("The AI did not answer in the expected format") from error
    if not isinstance(value, dict):
        raise AiError("The AI did not answer in the expected format")
    return value
