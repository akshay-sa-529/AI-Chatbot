"""
Richi AI Chatbot — Flask + NoSQL (MongoDB) backend
---------------------------------------------------
Powers a Claude/Gemini-style conversational workspace backed by Groq's LLM API
and a persistent NoSQL document store (MongoDB primary, TinyDB JSON fallback).
"""

from __future__ import annotations

import os
import random
import re
from datetime import timedelta
from urllib.parse import quote

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from db import create_chat_store

load_dotenv()

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "dev-secret-change-me")
app.permanent_session_lifetime = timedelta(days=365)
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"

GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "")
GROQ_URL = os.environ.get(
    "GROQ_URL", "https://api.groq.com/openai/v1/chat/completions"
)
DEFAULT_MODEL = os.environ.get("MODEL", "openai/gpt-oss-20b")
IMAGE_API_URL = os.environ.get(
    "IMAGE_API_URL", "https://image.pollinations.ai/prompt"
)

# Generate an image only when the message explicitly asks for one.
_IMAGE_NOUN = r"(?:image|picture|photo|illustration|drawing|artwork|logo|poster|wallpaper|avatar|icon)"
IMAGE_REQUEST_RE = re.compile(
    rf"\b(?:generate|create|make|render|design|show me|give me|i want|i need)\b"
    rf"[^.?!\n]{{0,60}}?\b{_IMAGE_NOUN}\b"
    rf"|^\s*(?:please\s+)?(?:can you\s+)?(?:draw|paint|sketch|illustrate)\b"
    rf"(?!\s+(?:a\s+|the\s+)?(?:conclusion|comparison|parallel|distinction|contrast|attention|inspiration|line)\b)",
    re.I,
)

# Strip the request boilerplate so the image model gets the subject, not the command.
# Generic words (image/picture/photo) are dropped; concrete mediums (logo, poster…) stay.
_IMAGE_PREFIX_RE = re.compile(
    r"^\s*(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:help\s+me\s+)?"
    r"(?:generate|create|make|draw|paint|sketch|illustrate|render|design|show me|give me|i want|i need)\b"
    r"(?:\s+(?:me|us))?"
    r"(?:\s+(?:an|a|the|some))?"
    r"(?:\s+(?:image|picture|photo))?"
    r"(?:\s+(?:of|for|showing|with|about|that|where))?\s*",
    re.I,
)


def _image_prompt(message: str) -> str:
    prompt = _IMAGE_PREFIX_RE.sub("", message.strip())
    prompt = re.sub(r"^(?:an|a|the|some)\s+", "", prompt, flags=re.I)
    prompt = re.sub(r"\s+", " ", prompt).strip(" .,!?;:\"'")
    if len(prompt) < 3:
        return message.strip()[:1000]
    return prompt[:1000]

SYSTEM_PROMPT = (
    "You are Richi, a thoughtful, articulate AI assistant. "
    "Give clear, accurate, and well-structured answers using Markdown when helpful "
    "(headings, concise lists, and fenced code blocks with language names). "
    "Match the user's tone: concise for quick questions, thorough for deep topics."
)

BASE_MODELS = [
    {
        "id": "openai/gpt-oss-20b",
        "label": "Richi Fast",
        "detail": "GPT-OSS 20B · Snappy",
    },
    {
        "id": "openai/gpt-oss-120b",
        "label": "Richi Pro",
        "detail": "GPT-OSS 120B · Deep reasoning",
    },
]

store = create_chat_store()


def _available_models() -> list[dict[str, str]]:
    models = list(BASE_MODELS)
    if DEFAULT_MODEL and not any(m["id"] == DEFAULT_MODEL for m in models):
        models.insert(
            0,
            {
                "id": DEFAULT_MODEL,
                "label": DEFAULT_MODEL,
                "detail": "Configured default",
            },
        )
    return models


def _allowed_model_ids() -> set[str]:
    return {m["id"] for m in _available_models()}


def _resolve_model(requested: str | None) -> str:
    candidate = (requested or "").strip()
    if candidate and candidate in _allowed_model_ids():
        return candidate
    return DEFAULT_MODEL


EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _normalize_email(value: str | None) -> str:
    email = (value or "").strip().lower()
    return email if len(email) <= 254 and EMAIL_RE.match(email) else ""


def _login_user(user: dict[str, str]) -> None:
    session.permanent = True
    session["user_id"] = user["id"]
    session["user_email"] = user["email"]
    session["workspace_id"] = user["id"]


def _get_workspace_id() -> str:
    """Workspace is the logged-in user's account ID."""
    return session["user_id"]


def _make_title(text: str, max_len: int = 48) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    if not cleaned:
        return "New chat"
    if len(cleaned) <= max_len:
        return cleaned
    truncated = cleaned[:max_len].rsplit(" ", 1)[0].strip()
    return (truncated or cleaned[:max_len]) + "…"


def _is_image_request(message: str) -> bool:
    return bool(IMAGE_REQUEST_RE.search(message))


def _image_size(message: str) -> tuple[int, int]:
    text = message.lower()
    if re.search(r"\b(?:wide|landscape|horizontal|banner)\b", text):
        return 768, 512
    if re.search(r"\b(?:tall|portrait|vertical)\b", text):
        return 512, 768
    return 768, 768


def _make_image_reply(message: str) -> str:
    seed = random.randint(0, 1_000_000)
    prompt = _image_prompt(message)
    width, height = _image_size(message)
    url = (
        f"{IMAGE_API_URL}/{quote(prompt, safe='')}"
        f"?width={width}&height={height}&safe=true&seed={seed}"
    )
    return f"Here's the image you asked for:\n\n![Generated image]({url})"


def _call_groq(history: list[dict[str, str]], model: str) -> str:
    messages = [{"role": "system", "content": SYSTEM_PROMPT}] + [
        {"role": m["role"], "content": m["content"]} for m in history
    ]
    resp = requests.post(
        GROQ_URL,
        headers={
            "Authorization": f"Bearer {GROQ_API_KEY}",
            "Content-Type": "application/json",
        },
        json={"model": model, "messages": messages, "temperature": 0.7},
        timeout=45,
    )
    resp.raise_for_status()
    return resp.json()["choices"][0]["message"]["content"]


@app.before_request
def require_login():
    public_endpoints = {"login_page", "register", "login", "logout", "health", "static"}
    if request.endpoint in public_endpoints or not request.endpoint:
        return None
    if session.get("user_id"):
        return None
    if request.path.startswith("/api/"):
        return jsonify({"error": "Please log in."}), 401
    return redirect(url_for("login_page"))


@app.route("/login")
def login_page():
    if session.get("user_id"):
        return redirect(url_for("index"))
    return render_template("auth.html")


@app.route("/api/auth/register", methods=["POST"])
def register():
    data = request.get_json(silent=True) or {}
    email = _normalize_email(data.get("email"))
    password = data.get("password") or ""
    if not email:
        return jsonify({"error": "Enter a valid email address."}), 400
    if len(password) < 8:
        return jsonify({"error": "Password must be at least 8 characters."}), 400

    user = store.create_user(email, generate_password_hash(password))
    if not user:
        return jsonify({"error": "An account with this email already exists."}), 409
    _login_user(user)
    return jsonify({"email": user["email"]}), 201


@app.route("/api/auth/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}
    email = _normalize_email(data.get("email"))
    password = data.get("password") or ""
    user = store.get_user_by_email(email) if email else None
    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Incorrect email or password."}), 401
    _login_user(user)
    return jsonify({"email": user["email"]})


@app.route("/api/auth/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"status": "ok"})


@app.route("/")
def index():
    return render_template("index.html", user_email=session.get("user_email", ""))


@app.route("/api/meta", methods=["GET"])
def get_meta():
    _get_workspace_id()
    return jsonify(
        {
            "models": _available_models(),
            "default_model": DEFAULT_MODEL,
            "db_backend": store.backend_name,
        }
    )


@app.route("/api/conversations", methods=["GET"])
def list_conversations():
    wid = _get_workspace_id()
    query = request.args.get("q", "")
    conversations = store.list_conversations(wid, query=query)
    return jsonify({"conversations": conversations, "db_backend": store.backend_name})


@app.route("/api/conversations", methods=["POST"])
def create_conversation():
    wid = _get_workspace_id()
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "New chat").strip()
    model = _resolve_model(data.get("model"))
    conv = store.create_conversation(wid, title=title, model=model)
    return jsonify({"conversation": conv}), 201


@app.route("/api/conversations/<conv_id>", methods=["GET"])
def get_conversation(conv_id: str):
    wid = _get_workspace_id()
    conv = store.get_conversation(conv_id, wid)
    if not conv:
        return jsonify({"error": "Conversation not found"}), 404
    messages = store.get_messages(conv_id, wid)
    return jsonify({"conversation": conv, "messages": messages})


@app.route("/api/conversations/<conv_id>", methods=["PATCH"])
def update_conversation(conv_id: str):
    wid = _get_workspace_id()
    data = request.get_json(silent=True) or {}
    title = data.get("title")
    model = data.get("model")
    if model is not None:
        model = _resolve_model(model)
    conv = store.update_conversation(conv_id, wid, title=title, model=model)
    if not conv:
        return jsonify({"error": "Conversation not found"}), 404
    return jsonify({"conversation": conv})


@app.route("/api/conversations/<conv_id>", methods=["DELETE"])
def delete_conversation(conv_id: str):
    wid = _get_workspace_id()
    if not store.delete_conversation(conv_id, wid):
        return jsonify({"error": "Conversation not found"}), 404
    return jsonify({"status": "deleted"})


@app.route("/api/chat", methods=["POST"])
def chat():
    if not GROQ_API_KEY:
        return jsonify({"error": "Server missing GROQ_API_KEY. See README.md."}), 500

    wid = _get_workspace_id()
    data = request.get_json(silent=True) or {}
    user_message = (data.get("message") or "").strip()
    if not user_message:
        return jsonify({"error": "Empty message"}), 400

    conv_id = (data.get("conversation_id") or "").strip()
    conv = store.get_conversation(conv_id, wid) if conv_id else None
    model = _resolve_model(data.get("model") or (conv["model"] if conv else None))

    if not conv:
        conv = store.create_conversation(
            wid, title=_make_title(user_message), model=model
        )
        conv_id = conv["id"]
    elif conv.get("message_count", 0) == 0 and conv.get("title") == "New chat":
        conv = (
            store.update_conversation(
                conv_id, wid, title=_make_title(user_message), model=model
            )
            or conv
        )
    elif model != conv.get("model"):
        conv = store.update_conversation(conv_id, wid, model=model) or conv

    user_doc = store.add_message(conv_id, wid, "user", user_message, model=model)
    context_history = store.get_messages(conv_id, wid, limit=16)

    if _is_image_request(user_message):
        reply = _make_image_reply(user_message)
    else:
        try:
            reply = _call_groq(context_history, model)
        except Exception as exc:
            return jsonify({"error": f"Upstream error: {exc}"}), 502

    assistant_doc = store.add_message(conv_id, wid, "assistant", reply, model=model)
    updated_conv = store.get_conversation(conv_id, wid) or conv

    return jsonify(
        {
            "reply": reply,
            "conversation": updated_conv,
            "user_message": user_doc,
            "assistant_message": assistant_doc,
        }
    )


@app.route("/api/conversations/<conv_id>/regenerate", methods=["POST"])
def regenerate(conv_id: str):
    if not GROQ_API_KEY:
        return jsonify({"error": "Server missing GROQ_API_KEY. See README.md."}), 500

    wid = _get_workspace_id()
    conv = store.get_conversation(conv_id, wid)
    if not conv:
        return jsonify({"error": "Conversation not found"}), 404

    data = request.get_json(silent=True) or {}
    model = _resolve_model(data.get("model") or conv.get("model"))

    store.pop_last_assistant_message(conv_id, wid)
    context_history = store.get_messages(conv_id, wid, limit=16)
    if not context_history or context_history[-1]["role"] != "user":
        return jsonify({"error": "No user prompt available to regenerate"}), 400

    try:
        reply = _call_groq(context_history, model)
    except Exception as exc:
        return jsonify({"error": f"Upstream error: {exc}"}), 502

    assistant_doc = store.add_message(conv_id, wid, "assistant", reply, model=model)
    updated_conv = store.get_conversation(conv_id, wid) or conv

    return jsonify(
        {
            "reply": reply,
            "conversation": updated_conv,
            "assistant_message": assistant_doc,
        }
    )


@app.route("/api/reset", methods=["POST"])
def reset():
    session.pop("history", None)
    return jsonify({"status": "ok"})


# Simple health check endpoint — ping this with UptimeRobot to keep the
# app awake 24/7 on free hosts that sleep after inactivity.
@app.route("/health")
def health():
    db_ok = store.ping()
    return jsonify(
        {
            "status": "alive" if db_ok else "degraded",
            "database": store.backend_name,
            "db_ok": db_ok,
        }
    )


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=True)
