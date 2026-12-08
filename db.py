"""
NoSQL persistence layer for Richi AI Chatbot.

Primary backend: MongoDB via PyMongo (document collections `conversations` and `messages`).
Fallback backend: TinyDB embedded JSON document store (`data/richi_nosql.json`)
used only if explicitly requested via NOSQL_BACKEND=tinydb or if MongoDB is unreachable.
"""

from __future__ import annotations

import logging
import os
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.errors import DuplicateKeyError, PyMongoError
from tinydb import Query, TinyDB

logger = logging.getLogger(__name__)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _to_iso(dt: datetime | str | None) -> str:
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    return str(dt or _utc_now().isoformat())


def _serialize_conversation(doc: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(doc["_id"]),
        "title": doc.get("title", "New chat"),
        "model": doc.get("model", ""),
        "message_count": int(doc.get("message_count", 0)),
        "created_at": _to_iso(doc.get("created_at")),
        "updated_at": _to_iso(doc.get("updated_at")),
    }


def _serialize_user(doc: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(doc["_id"]),
        "email": doc.get("email", ""),
        "password_hash": doc.get("password_hash", ""),
        "created_at": _to_iso(doc.get("created_at")),
    }


def _serialize_message(doc: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(doc["_id"]),
        "conversation_id": str(doc["conversation_id"]),
        "role": doc["role"],
        "content": doc["content"],
        "model": doc.get("model", ""),
        "created_at": _to_iso(doc.get("created_at")),
    }


class MongoChatStore:
    """MongoDB document store backed by `conversations` and `messages` collections."""

    backend_name = "mongodb"

    def __init__(self, uri: str, db_name: str) -> None:
        self.client = MongoClient(uri, serverSelectionTimeoutMS=2500)
        self.client.admin.command("ping")
        self.db = self.client[db_name]
        self.conversations = self.db["conversations"]
        self.messages = self.db["messages"]
        self.users = self.db["users"]
        self._ensure_indexes()

    def _ensure_indexes(self) -> None:
        self.conversations.create_index(
            [("workspace_id", ASCENDING), ("updated_at", DESCENDING)]
        )
        self.messages.create_index(
            [("conversation_id", ASCENDING), ("created_at", ASCENDING)]
        )
        self.users.create_index("email", unique=True)

    @staticmethod
    def _oid(value: str) -> ObjectId | None:
        try:
            return ObjectId(value)
        except (InvalidId, TypeError):
            return None

    def ping(self) -> bool:
        try:
            self.client.admin.command("ping")
            return True
        except PyMongoError:
            return False

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        doc = self.users.find_one({"email": email})
        return _serialize_user(doc) if doc else None

    def create_user(self, email: str, password_hash: str) -> dict[str, Any] | None:
        doc = {"email": email, "password_hash": password_hash, "created_at": _utc_now()}
        try:
            res = self.users.insert_one(doc)
        except DuplicateKeyError:
            return None
        doc["_id"] = res.inserted_id
        return _serialize_user(doc)

    def list_conversations(self, workspace_id: str, query: str = "") -> list[dict[str, Any]]:
        filt: dict[str, Any] = {"workspace_id": workspace_id}
        q = query.strip()
        if q:
            filt["title"] = {"$regex": re.escape(q), "$options": "i"}
        cursor = self.conversations.find(filt).sort("updated_at", DESCENDING).limit(100)
        return [_serialize_conversation(doc) for doc in cursor]

    def get_conversation(self, conversation_id: str, workspace_id: str) -> dict[str, Any] | None:
        oid = self._oid(conversation_id)
        if not oid:
            return None
        doc = self.conversations.find_one({"_id": oid, "workspace_id": workspace_id})
        return _serialize_conversation(doc) if doc else None

    def create_conversation(
        self, workspace_id: str, title: str = "New chat", model: str = ""
    ) -> dict[str, Any]:
        now = _utc_now()
        doc = {
            "workspace_id": workspace_id,
            "title": title.strip() or "New chat",
            "model": model,
            "message_count": 0,
            "created_at": now,
            "updated_at": now,
        }
        res = self.conversations.insert_one(doc)
        doc["_id"] = res.inserted_id
        return _serialize_conversation(doc)

    def update_conversation(
        self,
        conversation_id: str,
        workspace_id: str,
        title: str | None = None,
        model: str | None = None,
    ) -> dict[str, Any] | None:
        oid = self._oid(conversation_id)
        if not oid:
            return None
        updates: dict[str, Any] = {}
        if title is not None:
            cleaned = title.strip()
            if cleaned:
                updates["title"] = cleaned[:120]
        if model is not None:
            updates["model"] = model.strip()
        if not updates:
            return self.get_conversation(conversation_id, workspace_id)

        updates["updated_at"] = _utc_now()
        doc = self.conversations.find_one_and_update(
            {"_id": oid, "workspace_id": workspace_id},
            {"$set": updates},
            return_document=True,
        )
        return _serialize_conversation(doc) if doc else None

    def delete_conversation(self, conversation_id: str, workspace_id: str) -> bool:
        oid = self._oid(conversation_id)
        if not oid:
            return False
        res = self.conversations.delete_one({"_id": oid, "workspace_id": workspace_id})
        if res.deleted_count == 0:
            return False
        self.messages.delete_many(
            {"conversation_id": str(oid), "workspace_id": workspace_id}
        )
        return True

    def get_messages(
        self, conversation_id: str, workspace_id: str, limit: int | None = None
    ) -> list[dict[str, Any]]:
        if not self.get_conversation(conversation_id, workspace_id):
            return []
        cursor = self.messages.find(
            {"conversation_id": conversation_id, "workspace_id": workspace_id}
        ).sort("created_at", ASCENDING)
        docs = list(cursor)
        if limit is not None and limit > 0:
            docs = docs[-limit:]
        return [_serialize_message(doc) for doc in docs]

    def add_message(
        self,
        conversation_id: str,
        workspace_id: str,
        role: str,
        content: str,
        model: str = "",
    ) -> dict[str, Any] | None:
        oid = self._oid(conversation_id)
        if not oid:
            return None
        now = _utc_now()
        msg_doc = {
            "conversation_id": conversation_id,
            "workspace_id": workspace_id,
            "role": role,
            "content": content,
            "model": model,
            "created_at": now,
        }
        res = self.messages.insert_one(msg_doc)
        msg_doc["_id"] = res.inserted_id
        self.conversations.update_one(
            {"_id": oid, "workspace_id": workspace_id},
            {"$set": {"updated_at": now}, "$inc": {"message_count": 1}},
        )
        return _serialize_message(msg_doc)

    def pop_last_assistant_message(self, conversation_id: str, workspace_id: str) -> bool:
        oid = self._oid(conversation_id)
        if not oid:
            return False
        last = self.messages.find_one(
            {"conversation_id": conversation_id, "workspace_id": workspace_id},
            sort=[("created_at", DESCENDING)],
        )
        if not last or last.get("role") != "assistant":
            return False
        self.messages.delete_one({"_id": last["_id"]})
        self.conversations.update_one(
            {"_id": oid, "workspace_id": workspace_id, "message_count": {"$gt": 0}},
            {"$inc": {"message_count": -1}, "$set": {"updated_at": _utc_now()}},
        )
        return True


class TinyDBChatStore:
    """Embedded JSON-document NoSQL fallback store using TinyDB."""

    backend_name = "tinydb"

    def __init__(self, db_path: str | Path) -> None:
        path = Path(db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self.db = TinyDB(path)
        self.conversations = self.db.table("conversations")
        self.messages = self.db.table("messages")
        self.users = self.db.table("users")

    def ping(self) -> bool:
        return True

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        with self._lock:
            doc = self.users.get(Query().email == email)
        return _serialize_user(doc) if doc else None

    def create_user(self, email: str, password_hash: str) -> dict[str, Any] | None:
        with self._lock:
            if self.users.contains(Query().email == email):
                return None
            doc = {
                "_id": uuid.uuid4().hex,
                "email": email,
                "password_hash": password_hash,
                "created_at": _utc_now().isoformat(),
            }
            self.users.insert(doc)
        return _serialize_user(doc)

    def list_conversations(self, workspace_id: str, query: str = "") -> list[dict[str, Any]]:
        q_lower = query.strip().lower()
        with self._lock:
            rows = self.conversations.search(Query().workspace_id == workspace_id)
        if q_lower:
            rows = [r for r in rows if q_lower in r.get("title", "").lower()]
        rows.sort(key=lambda d: d.get("updated_at", ""), reverse=True)
        return [_serialize_conversation(r) for r in rows[:100]]

    def get_conversation(self, conversation_id: str, workspace_id: str) -> dict[str, Any] | None:
        with self._lock:
            doc = self.conversations.get(
                (Query()._id == conversation_id) & (Query().workspace_id == workspace_id)
            )
        return _serialize_conversation(doc) if doc else None

    def create_conversation(
        self, workspace_id: str, title: str = "New chat", model: str = ""
    ) -> dict[str, Any]:
        now = _utc_now().isoformat()
        doc = {
            "_id": uuid.uuid4().hex,
            "workspace_id": workspace_id,
            "title": title.strip() or "New chat",
            "model": model,
            "message_count": 0,
            "created_at": now,
            "updated_at": now,
        }
        with self._lock:
            self.conversations.insert(doc)
        return _serialize_conversation(doc)

    def update_conversation(
        self,
        conversation_id: str,
        workspace_id: str,
        title: str | None = None,
        model: str | None = None,
    ) -> dict[str, Any] | None:
        updates: dict[str, Any] = {}
        if title is not None and title.strip():
            updates["title"] = title.strip()[:120]
        if model is not None:
            updates["model"] = model.strip()
        if not updates:
            return self.get_conversation(conversation_id, workspace_id)

        updates["updated_at"] = _utc_now().isoformat()
        with self._lock:
            cond = (Query()._id == conversation_id) & (Query().workspace_id == workspace_id)
            if not self.conversations.contains(cond):
                return None
            self.conversations.update(updates, cond)
            doc = self.conversations.get(cond)
        return _serialize_conversation(doc) if doc else None

    def delete_conversation(self, conversation_id: str, workspace_id: str) -> bool:
        with self._lock:
            cond = (Query()._id == conversation_id) & (Query().workspace_id == workspace_id)
            removed = self.conversations.remove(cond)
            if not removed:
                return False
            self.messages.remove(
                (Query().conversation_id == conversation_id)
                & (Query().workspace_id == workspace_id)
            )
        return True

    def get_messages(
        self, conversation_id: str, workspace_id: str, limit: int | None = None
    ) -> list[dict[str, Any]]:
        if not self.get_conversation(conversation_id, workspace_id):
            return []
        with self._lock:
            rows = self.messages.search(
                (Query().conversation_id == conversation_id)
                & (Query().workspace_id == workspace_id)
            )
        rows.sort(key=lambda d: d.get("created_at", ""))
        if limit is not None and limit > 0:
            rows = rows[-limit:]
        return [_serialize_message(r) for r in rows]

    def add_message(
        self,
        conversation_id: str,
        workspace_id: str,
        role: str,
        content: str,
        model: str = "",
    ) -> dict[str, Any] | None:
        now = _utc_now().isoformat()
        msg_doc = {
            "_id": uuid.uuid4().hex,
            "conversation_id": conversation_id,
            "workspace_id": workspace_id,
            "role": role,
            "content": content,
            "model": model,
            "created_at": now,
        }
        with self._lock:
            cond = (Query()._id == conversation_id) & (Query().workspace_id == workspace_id)
            conv = self.conversations.get(cond)
            if not conv:
                return None
            self.messages.insert(msg_doc)
            self.conversations.update(
                {
                    "updated_at": now,
                    "message_count": int(conv.get("message_count", 0)) + 1,
                },
                cond,
            )
        return _serialize_message(msg_doc)

    def pop_last_assistant_message(self, conversation_id: str, workspace_id: str) -> bool:
        with self._lock:
            rows = self.messages.search(
                (Query().conversation_id == conversation_id)
                & (Query().workspace_id == workspace_id)
            )
            if not rows:
                return False
            rows.sort(key=lambda d: d.get("created_at", ""))
            last = rows[-1]
            if last.get("role") != "assistant":
                return False
            self.messages.remove(Query()._id == last["_id"])
            cond = (Query()._id == conversation_id) & (Query().workspace_id == workspace_id)
            conv = self.conversations.get(cond)
            if conv:
                self.conversations.update(
                    {
                        "message_count": max(0, int(conv.get("message_count", 1)) - 1),
                        "updated_at": _utc_now().isoformat(),
                    },
                    cond,
                )
        return True


def create_chat_store() -> MongoChatStore | TinyDBChatStore:
    """Initialize MongoDB NoSQL store, falling back to TinyDB if MongoDB is unavailable."""
    preferred = os.environ.get("NOSQL_BACKEND", "mongodb").strip().lower()
    if preferred != "tinydb":
        mongo_uri = os.environ.get("MONGO_URI", "mongodb://127.0.0.1:27017/")
        db_name = os.environ.get("MONGO_DB_NAME", "richi_chatbot")
        try:
            store = MongoChatStore(mongo_uri, db_name)
            logger.info("Connected to MongoDB NoSQL database '%s'", db_name)
            return store
        except PyMongoError as exc:
            logger.warning(
                "MongoDB unavailable (%s); falling back to embedded TinyDB NoSQL store.",
                exc,
            )

    fallback_path = Path(os.environ.get("TINYDB_PATH", "data/richi_nosql.json"))
    return TinyDBChatStore(fallback_path)
