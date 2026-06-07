#!/usr/bin/env python3
"""
Sync Worker for msgFlowWeb
Pulls messages from Feishu and syncs them to the SQLite database.

Usage:
    # One-shot sync (called from API)
    python sync_worker.py

    # Daemon mode (continuous sync)
    python sync_worker.py --daemon --interval 30

This script reads channel configurations from sync_config.json
and messages are synced to the msgflowweb database.
"""

import json
import sqlite3
import sys
import time
import os
import re
import subprocess
import argparse
import urllib.request
import urllib.error
import base64
import concurrent.futures
from datetime import datetime
from pathlib import Path
from typing import Optional
import logging
import logging.handlers

# Configuration
BASE_DIR = Path(__file__).parent.parent
DB_PATH = BASE_DIR / "prisma" / "dev.db"
CONFIG_PATH = BASE_DIR / "sync_config.json"
STATE_DIR = BASE_DIR / "sync_state"
API_BASE = os.environ.get("SYNC_LOG_API_BASE", "http://localhost:3000/api/admin/sync-logs")
LOG_DIR = BASE_DIR / "sync-worker" / "logs"
SYNC_WORKER_SECRET = os.environ.get("SYNC_WORKER_SECRET", "")

NPM_BIN = Path(r"C:\Users\Administrator\AppData\Local\npm-cache\_npx\8f08eae71a6e4041\node_modules\.bin")

# OCR workers
_OCR_MAX_WORKERS = 6
_OCR_TIMEOUT_SEC = 40
_COMPRESS_THRESHOLD_KB = 500

# Ensure state directory exists
STATE_DIR.mkdir(parents=True, exist_ok=True)
LOG_DIR.mkdir(parents=True, exist_ok=True)

# Re-add sys.path for imports if needed
sys.path.insert(0, str(BASE_DIR))

import logging
import logging.handlers

_sync_logger = logging.getLogger("sync_worker")
_sync_logger.setLevel(logging.INFO)
_sync_handler = logging.handlers.TimedRotatingFileHandler(
    LOG_DIR / "sync_worker.log", when="midnight", encoding="utf-8"
)
_sync_handler.setFormatter(logging.Formatter(
    "%(asctime)s [%(levelname)s] %(message)s", datefmt="%Y-%m-%d %H:%M:%S"
))
_sync_logger.addHandler(_sync_handler)
_sync_logger.propagate = False

def _sw_log(msg, level="INFO"):
    """Sync worker log - both to file and stderr."""
    getattr(_sync_logger, level.lower(), _sync_logger.info)(msg)
    print(f"[SYNC] {msg}", file=sys.stderr)


def report_sync_log(channel_id: str, status: str, message_count: int = 0, error_message: str = None):
    """Report sync progress to the API."""
    try:
        data = json.dumps({
            "channelId": channel_id,
            "status": status,
            "messageCount": message_count,
            "errorMessage": error_message
        }).encode("utf-8")

        headers = {"Content-Type": "application/json"}
        if SYNC_WORKER_SECRET:
            headers["Authorization"] = f"Bearer {SYNC_WORKER_SECRET}"

        req = urllib.request.Request(
            API_BASE,
            data=data,
            headers=headers,
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        _sw_log(f"Failed to report sync log: {e}", "ERROR")
        return None


def _download_image_single(args):
    """Download single image from Feishu. Returns (image_key, b64_or_None, message_id)."""
    image_key, message_id = args
    safe_key = re.sub(r'[^a-zA-Z0-9_-]', '', image_key)
    if not safe_key or safe_key != image_key:
        print(f"[OCR][download] Invalid image_key rejected: {image_key[:40]}...")
        return (image_key, None, message_id)

    img_path = BASE_DIR / f"tmp_ocr_{safe_key}.png"
    img_filename = img_path.name

    if img_path.exists():
        try:
            img_path.unlink()
        except Exception:
            pass

    cmd = (
        f"& lark-cli im +messages-resources-download "
        f"--message-id '{message_id}' --file-key '{image_key}' "
        f"--type image --output '{img_filename}' 2>&1"
    )
    proc = subprocess.Popen(
        ["powershell", "-ExecutionPolicy", "Bypass", "-Command", cmd],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env=build_env(), cwd=str(BASE_DIR),
        creationflags=subprocess.CREATE_NO_WINDOW
    )
    try:
        stdout, stderr = proc.communicate(timeout=30)
    except subprocess.TimeoutExpired:
        proc.kill()
        print(f"[OCR][download] TIMEOUT >30s msg_id={message_id} image_key={image_key}")
        return (image_key, None, message_id)

    if not img_path.exists() or img_path.stat().st_size == 0:
        out = stdout.decode("utf-8", errors="replace").strip()
        try:
            err_json = json.loads(out)
            reason = err_json.get("error", {}).get("message", out[:200])
        except Exception:
            reason = out[:200]
        print(f"[OCR][download] FAILED image_key={image_key} reason={reason}")
        return (image_key, None, message_id)

    try:
        b64 = base64.b64encode(img_path.read_bytes()).decode("utf-8")
        img_path.unlink()
        return (image_key, b64, message_id)
    except Exception as e:
        print(f"[OCR] Read/delete image failed for {image_key}: {e}")
        return (image_key, None, message_id)


def _download_images_batch(items):
    """
    Download multiple images concurrently.
    items: list of (image_key, message_id)
    Returns: dict {image_key: b64_string}
    """
    if not items:
        return {}
    results = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=_OCR_MAX_WORKERS) as executor:
        futures = {executor.submit(_download_image_single, (ik, mid)): ik for ik, mid in items}
        for future in concurrent.futures.as_completed(futures):
            try:
                image_key, b64, message_id = future.result()
                if b64:
                    results[image_key] = b64
            except Exception as e:
                print(f"[OCR] download batch error: {e}")
    return results


def build_env():
    """Build environment with npm bin path."""
    e = os.environ.copy()
    e["PATH"] = f"{NPM_BIN};" + e.get("PATH", "")
    return e


def run_lark(method, path, *, data=None, params=None, timeout=30):
    """Call lark-cli via PowerShell, returns parsed JSON response."""
    json_bytes = None
    if data is not None:
        json_bytes = json.dumps(data, ensure_ascii=False).encode('utf-8')
    elif params is not None:
        json_bytes = json.dumps(params, ensure_ascii=False).encode('utf-8')

    if json_bytes is None:
        proc = subprocess.run(
            ["powershell", "-ExecutionPolicy", "Bypass", "-Command",
             f"& lark-cli api {method} {path}"],
            capture_output=True, env=build_env(), cwd=str(BASE_DIR), timeout=timeout,
            creationflags=subprocess.CREATE_NO_WINDOW
        )
        return parse_out(proc)

    cmd = f"& lark-cli api {method} {path} --params -"
    proc = subprocess.Popen(
        ["powershell", "-ExecutionPolicy", "Bypass", "-Command", cmd],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env=build_env(), cwd=str(BASE_DIR),
        creationflags=subprocess.CREATE_NO_WINDOW
    )
    try:
        stdout, stderr = proc.communicate(input=json_bytes, timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        return {"code": -2, "msg": f"timeout ({timeout}s)"}
    return parse_raw(stdout, stderr)


def parse_out(proc):
    """Parse subprocess output."""
    out = (proc.stdout or b"").decode("utf-8", errors="replace").strip()
    err = (proc.stderr or b"").decode("utf-8", errors="replace").strip()
    if out:
        try:
            return json.loads(out)
        except Exception:
            pass
    return {"code": -1, "msg": out + err}


def parse_raw(stdout, stderr):
    """Parse raw stdout/stderr."""
    out = stdout.decode("utf-8", errors="replace").strip()
    err = stderr.decode("utf-8", errors="replace").strip()
    if out:
        try:
            return json.loads(out)
        except Exception:
            pass
    return {"code": -1, "msg": out + err}


def get_db_connection():
    """Get SQLite database connection."""
    return sqlite3.connect(DB_PATH)


def load_config():
    """Load sync configuration from sync_config.json."""
    if not CONFIG_PATH.exists():
        _sw_log(f"Config file not found: {CONFIG_PATH}", "ERROR")
        return []

    with open(CONFIG_PATH, "r", encoding="utf-8-sig") as f:
        config = json.load(f)

    tasks = config.get("tasks", [])
    _sw_log(f"Loaded {len(tasks)} tasks from config")
    return tasks


def cleanup_old_records(days: int = 30, retention_groups: list | None = None):
    """
    两段清理:
    1) 全局清理 LLMUsage / SyncLog / MessageImage(用 days 截止)。
       这些表没有 group 上下文,走全局 cutoff。
    2) 按 group retention_days 清理 Message(级联带 MessageImage / MessageLink)。
       retention_groups: [{"chat_ids": [...], "retention_days": N}, ...]
       没有 retention_days 的 group 不清理(默认保留)。
    """
    _sw_log(f"[Cleanup] Starting cleanup (global days={days}, retention_groups={len(retention_groups or [])})")
    cutoff_ts = int(time.time()) - days * 24 * 3600
    cutoff_dt = datetime.fromtimestamp(cutoff_ts).strftime("%Y-%m-%d %H:%M:%S")

    conn = get_db_connection()
    cursor = conn.cursor()
    total_deleted = 0
    # --- 全局清理(无 group 上下文的表)---
    for tbl, date_field in [("MessageImage", "createdAt"), ("LLMUsage", "callTime"), ("SyncLog", "startedAt")]:
        try:
            cursor.execute(f"DELETE FROM {tbl} WHERE {date_field} < ?", (cutoff_dt,))
            deleted = cursor.rowcount
            if deleted > 0:
                _sw_log(f"[Cleanup] Deleted {deleted} old rows from {tbl} (global)")
                total_deleted += deleted
        except sqlite3.Error as e:
            _sw_log(f"[Cleanup] Failed to clean {tbl}: {e}", "ERROR")
    # --- 按 group retention_days 清理 Message(级联)---
    if retention_groups:
        for grp in retention_groups:
            rdays = grp.get("retention_days")
            cids = grp.get("chat_ids") or []
            if not rdays or not cids:
                continue
            r_cutoff_ts = int(time.time()) - int(rdays) * 24 * 3600
            r_cutoff_dt = datetime.fromtimestamp(r_cutoff_ts).strftime("%Y-%m-%d %H:%M:%S")
            # 把 chat_id 列表转成 Channel.id(因为 Message.channelId 存的是 Channel.id)
            # 简化:对每个 chat_id,找包含它的 Channel 行(逗号或 JSON 形式)
            channel_ids_to_clean: set[str] = set()
            for cid in cids:
                cursor.execute(
                    "SELECT id, feishuChatIds FROM Channel WHERE feishuChatIds LIKE ?",
                    (f"%{cid}%",),
                )
                for row in cursor.fetchall():
                    fc = row[1] or ""
                    # 校验:cid 真的出现在 fc 里(避免子串误中)
                    if cid in _split_feishu_chat_ids(fc):
                        channel_ids_to_clean.add(row[0])

            if not channel_ids_to_clean:
                _sw_log(f"[Cleanup] Retention group rdays={rdays}: no matching Channel rows for {len(cids)} chat_ids")
                continue

            chan_placeholders = ",".join("?" * len(channel_ids_to_clean))
            try:
                cursor.execute(
                    f"DELETE FROM Message WHERE channelId IN ({chan_placeholders}) AND createdAt < ?",
                    (*channel_ids_to_clean, r_cutoff_dt),
                )
                deleted = cursor.rowcount
                if deleted > 0:
                    _sw_log(
                        f"[Cleanup] Deleted {deleted} old Message rows for retention_days={rdays} "
                        f"({len(channel_ids_to_clean)} channels)"
                    )
                    total_deleted += deleted
            except sqlite3.Error as e:
                _sw_log(f"[Cleanup] Failed per-group retention delete: {e}", "ERROR")

    conn.commit()
    conn.close()
    _sw_log(f"[Cleanup] Finished. Total rows deleted: {total_deleted}")


def _split_feishu_chat_ids(feishu_chat_ids: str) -> list[str]:
    """Channel.feishuChatIds 可能是 'a,b,c' 或 '["a","b"]' 或 '[{"chat_id":"a"...}]'。
    返回所有出现的 chat_id(去重保序)。"""
    if not feishu_chat_ids:
        return []
    # 先试 JSON
    try:
        obj = json.loads(feishu_chat_ids)
        if isinstance(obj, list):
            ids = []
            for item in obj:
                if isinstance(item, str):
                    ids.append(item)
                elif isinstance(item, dict) and "chat_id" in item:
                    ids.append(item["chat_id"])
            return ids
    except (ValueError, TypeError):
        pass
    # 回落到逗号分隔
    return [s.strip() for s in feishu_chat_ids.split(",") if s.strip()]


def _append_image_key(node, image_keys, seen_image_keys):
    attrs = node.get("attrs") if isinstance(node.get("attrs"), dict) else {}
    image_key = node.get("image_key") or attrs.get("image_key")
    if image_key and image_key not in seen_image_keys:
        seen_image_keys.add(image_key)
        image_keys.append(image_key)


def _extract_rich_parts(node, text_parts, image_keys, seen_image_keys):
    if isinstance(node, list):
        for item in node:
            _extract_rich_parts(item, text_parts, image_keys, seen_image_keys)
        return

    if not isinstance(node, dict):
        return

    tag = node.get("tag")
    if tag == "text":
        text_parts.append(node.get("text", ""))
    elif tag == "img":
        _append_image_key(node, image_keys, seen_image_keys)
    elif tag == "a":
        attrs = node.get("attrs") if isinstance(node.get("attrs"), dict) else {}
        label = node.get("text", "")
        href = attrs.get("href") or node.get("href") or ""
        text_parts.append(f"{label} {href}".strip() if href else label)
    elif tag == "hr":
        text_parts.append("-----")
    elif node.get("image_key"):
        _append_image_key(node, image_keys, seen_image_keys)

    for value in node.values():
        if isinstance(value, (dict, list)):
            _extract_rich_parts(value, text_parts, image_keys, seen_image_keys)


def extract_text_and_images(body_content):
    """Extract text, links and image keys from Feishu message body content."""
    if not body_content:
        return [], []
    try:
        obj = json.loads(body_content)
    except Exception:
        return [body_content], []

    text_parts = []
    image_keys = []
    _extract_rich_parts(obj.get("content", obj), text_parts, image_keys, set())
    return text_parts, image_keys


def get_lark_messages(chat_id: str, start_time: Optional[int] = None, page_size: int = 50):
    """Fetch messages from Feishu using lark-cli."""
    params = {
        "container_id_type": "chat",
        "container_id": chat_id,
        "page_size": page_size,
        "direction": "ASC"
    }

    # Only add start_time if it's a valid timestamp (seconds since epoch)
    # Must be at least 0 and reasonable (after year 2020, i.e., > 1577836800)
    if start_time and isinstance(start_time, int) and start_time > 1577836800:
        params["start_time"] = str(start_time)

    r = run_lark("get", "/open-apis/im/v1/messages", params=params, timeout=30)

    if r.get("code") != 0:
        print(f"lark API error: {r.get('code')}: {r.get('msg', '')}")
        return []

    items = r.get("data", {}).get("items", [])
    return items


def get_latest_message_time(chat_id: str) -> Optional[int]:
    """Get the create_time of the latest message in a chat. Returns seconds."""
    r = run_lark("get", "/open-apis/im/v1/messages", params={
        "container_id_type": "chat",
        "container_id": chat_id,
        "page_size": 1,
        "direction": "DESC"
    }, timeout=15)

    if r.get("code") == 0:
        items = r.get("data", {}).get("items", [])
        if items:
            ct = items[0].get("create_time", "")
            if ct and ct.isdigit():
                # API returns 13-digit ms, convert to 10-digit seconds
                if len(ct) >= 13:
                    return int(ct[:10])
                return int(ct)
    return None


def get_channel_cursor(chat_id: str) -> Optional[int]:
    """Get last synced timestamp for a chat from cursor file."""
    cursor_file = STATE_DIR / f"{chat_id}.cursor"
    if cursor_file.exists():
        try:
            content = cursor_file.read_text(encoding="utf-8").strip()
            if "|" in content:
                ct = content.split("|")[1]
            else:
                ct = content
            if ct.isdigit() and len(ct) >= 10:
                return int(ct[:10])
        except Exception:
            pass
    return None


def set_channel_cursor(chat_id: str, timestamp: int):
    """Set last synced timestamp for a chat."""
    cursor_file = STATE_DIR / f"{chat_id}.cursor"
    cursor_file.write_text(f"sync|{timestamp}", encoding="utf-8")


def sync_channel_to_db_with_images(channel_id: str, chat_id: str, messages: list):
    """
    Sync messages to database with image OCR support.
    Returns (messages_inserted, images_processed).
    """
    conn = get_db_connection()
    cursor = conn.cursor()

    inserted = 0
    # Collect all images that need OCR
    images_to_process = []  # (image_key, msg_id, msg_internal_id)
    # Track newly-inserted messages for link_fetcher (post-commit pass)
    newly_inserted = []  # (msg_internal_id, content)

    for msg in messages:
        msg_id = msg.get("message_id", "")
        create_time = msg.get("create_time", "")

        if not msg_id:
            continue

        body_content = msg.get("body", {}).get("content", "")
        text_parts, image_keys = extract_text_and_images(body_content)
        content = "\n".join(text_parts).strip()
        images_json = json.dumps(image_keys) if image_keys else None

        # Parse create_time - Feishu returns 13-digit ms timestamp in UTC
        if create_time and create_time.isdigit():
            try:
                ts_ms = int(create_time[:13])
                created_at = datetime.utcfromtimestamp(ts_ms / 1000).strftime("%Y-%m-%dT%H:%M:%S.000Z")
            except Exception:
                created_at = datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S.000Z")
        else:
            created_at = datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S.000Z")

        msg_internal_id = f"msg_{msg_id}"

        try:
            cursor.execute("""
                INSERT OR IGNORE INTO Message (id, channelId, feishuMsgId, content, images, createdAt)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (
                msg_internal_id,
                channel_id,
                msg_id,
                content,
                images_json,
                created_at
            ))
            if cursor.rowcount > 0:
                inserted += 1
                newly_inserted.append((msg_internal_id, content))
        except sqlite3.Error as e:
            print(f"DB error inserting message: {e}")
            continue

        # Check which images already have OCR results
        if image_keys:
            for img_key in image_keys:
                # Check if already processed
                cursor.execute("SELECT id, ocrText FROM MessageImage WHERE imageKey = ?", (img_key,))
                existing = cursor.fetchone()
                if existing and existing[1]:
                    # Already has OCR text, skip
                    continue
                images_to_process.append((img_key, msg_id, msg_internal_id))

    conn.commit()
    conn.close()

    # Process images for OCR
    ocr_count = 0
    if images_to_process:
        ocr_count = process_images_for_ocr(images_to_process, channel_id)

    # Process links for newly-inserted messages (best-effort, per-message isolated)
    if newly_inserted:
        try:
            from link_fetcher import process_message as _process_message_links
            link_count = 0
            for msg_id, content in newly_inserted:
                try:
                    link_count += _process_message_links(msg_id, content)
                except Exception as e:
                    _sw_log(f"link_fetcher error for {msg_id}: {e}", "ERROR")
            if link_count:
                _sw_log(f"link_fetcher wrote {link_count} MessageLink rows for channel {channel_id}")
        except ImportError as e:
            _sw_log(f"link_fetcher not available: {e}", "WARN")

    return inserted, ocr_count


def process_images_for_ocr(images_to_process, channel_id: str = None):
    """
    Download images and run OCR.
    images_to_process: list of (image_key, message_id, msg_internal_id)
    channel_id: database channel ID for LLMUsage records
    Returns: number of images successfully OCR'd
    """
    if not images_to_process:
        return 0

    # Build msg_id to channel_id mapping for LLMUsage records
    msg_to_channel = {}
    for img_key, msg_id, _ in images_to_process:
        if msg_id not in msg_to_channel:
            msg_to_channel[msg_id] = channel_id

    # Step 1: Download images
    download_items = [(ik, mid) for ik, mid, _ in images_to_process]
    print(f"[OCR] Downloading {len(download_items)} images...")
    key_to_b64 = _download_images_batch(download_items)

    # Step 2: Filter out already-processed images (by checking DB again)
    conn = get_db_connection()
    cursor = conn.cursor()

    items_to_ocr = []
    for img_key, msg_id, msg_internal_id in images_to_process:
        if img_key not in key_to_b64:
            print(f"[OCR] Skipping {img_key} - download failed")
            continue
        # Double-check not already processed
        cursor.execute("SELECT ocrText FROM MessageImage WHERE imageKey = ? AND ocrText IS NOT NULL", (img_key,))
        if cursor.fetchone():
            continue
        items_to_ocr.append((key_to_b64[img_key], msg_id, img_key))

    conn.close()

    if not items_to_ocr:
        print("[OCR] No new images to process")
        return 0

    # Step 3: Import and run OCR
    sys.path.insert(0, str(BASE_DIR / "sync-worker"))
    try:
        from ocr_engine import ocr_batch
    except ImportError as e:
        print(f"[OCR] Failed to import ocr_engine: {e}")
        return 0

    print(f"[OCR] Running OCR on {len(items_to_ocr)} images...")
    ocr_results = ocr_batch(items_to_ocr)

    # Step 4: Save results to database
    conn = get_db_connection()
    cursor = conn.cursor()

    success_count = 0
    for (img_key, msg_id, _), ocr_text in zip(items_to_ocr, ocr_results):
        if ocr_text:
            try:
                cursor.execute("""
                    INSERT OR IGNORE INTO MessageImage (id, messageId, imageKey, ocrText, ocrStatus, createdAt)
                    VALUES (?, ?, ?, ?, 'success', ?)
                """, (
                    f"mi_{img_key}",
                    msg_id,
                    img_key,
                    ocr_text,
                    datetime.now().isoformat()
                ))
                if cursor.rowcount > 0:
                    success_count += 1
                else:
                    # Already exists with different status, try update
                    try:
                        cursor.execute("""
                            UPDATE MessageImage SET ocrText = ?, ocrStatus = 'success'
                            WHERE imageKey = ? AND ocrStatus != 'success'
                        """, (ocr_text, img_key))
                        success_count += 1
                    except Exception:
                        pass
            except sqlite3.IntegrityError:
                # Already exists, try update
                try:
                    cursor.execute("""
                        UPDATE MessageImage SET ocrText = ?, ocrStatus = 'success'
                        WHERE imageKey = ?
                    """, (ocr_text, img_key))
                    success_count += 1
                except Exception as e:
                    print(f"[OCR] Update failed for {img_key}: {e}")
            except Exception as e:
                print(f"[OCR] Insert failed for {img_key}: {e}")

            # Record LLMUsage for successful OCR
            if channel_id and msg_id:
                try:
                    cursor.execute("""
                        INSERT INTO LLMUsage (id, channelId, model, inputTokens, outputTokens, cost, callTime)
                        VALUES (?, ?, 'MiniMax-VLM', 1000, 200, 0.001, ?)
                    """, (
                        f"llm_{img_key}_{datetime.now().strftime('%Y%m%d%H%M%S')}",
                        channel_id,
                        datetime.now().isoformat()
                    ))
                except Exception as e:
                    print(f"[OCR] LLMUsage insert failed: {e}")
        else:
            # Mark as failed
            try:
                cursor.execute("""
                    INSERT INTO MessageImage (id, messageId, imageKey, ocrStatus, createdAt)
                    VALUES (?, ?, ?, 'failed', ?)
                """, (
                    f"mi_{img_key}",
                    msg_id,
                    img_key,
                    datetime.now().isoformat()
                ))
            except sqlite3.IntegrityError:
                pass
            except Exception as e:
                print(f"[OCR] Mark failed failed for {img_key}: {e}")

    conn.commit()
    conn.close()

    print(f"[OCR] Completed: {success_count}/{len(items_to_ocr)} successful")
    return success_count


def _normalize_chat_ids(raw_chat_ids):
    """Normalize chat_ids to list of dicts."""
    if not raw_chat_ids:
        return []
    result = []
    for item in raw_chat_ids:
        if isinstance(item, str):
            result.append({"chat_id": item})
        elif isinstance(item, dict):
            result.append(item)
    return result


def sync_channel(channel_id: str, feishu_chat_ids: list, task_init_time: str, task_tid: int = 0):
    """Sync all messages from Feishu chat(s) for a channel.

    Args:
        channel_id: Database channel ID
        feishu_chat_ids: List of Feishu chat IDs
        task_init_time: init_time from task config (e.g., "2026-05-30 00:00:00")
        task_tid: Task number for logging
    """
    total_inserted = 0

    # Report running status
    report_sync_log(channel_id, "running")

    # Parse init_time to timestamp (seconds)
    init_ts = None
    if task_init_time:
        try:
            # Format: "2026-05-30 00:00:00"
            init_ts = int(time.mktime(time.strptime(task_init_time, "%Y-%m-%d %H:%M:%S")))
        except Exception as e:
            print(f"[Task {task_tid}] Failed to parse init_time {task_init_time}: {e}")

    try:
        for entry in feishu_chat_ids:
            if isinstance(entry, dict):
                chat_id = entry.get("chat_id")
            else:
                chat_id = entry

            print(f"[Task {task_tid}] Syncing channel {channel_id} from chat {chat_id}")

            # Get start_time from cursor (stored as seconds)
            cursor_ts = get_channel_cursor(chat_id)

            # If no cursor, use init_time from config
            if not cursor_ts:
                if init_ts:
                    cursor_ts = init_ts
                    print(f"[Task {task_tid}] No cursor for {chat_id}, using init_time: {cursor_ts} ({task_init_time})")
                else:
                    # Fallback: get latest message time and start from a bit before it
                    latest_ct = get_latest_message_time(chat_id)
                    if latest_ct:
                        cursor_ts = latest_ct - 60
                        print(f"[Task {task_tid}] No cursor for {chat_id}, starting from {cursor_ts}")

            messages = get_lark_messages(chat_id, cursor_ts)

            if not messages:
                print(f"[Task {task_tid}] No new messages from {chat_id}")
                continue

            inserted, ocr_count = sync_channel_to_db_with_images(channel_id, chat_id, messages)
            print(f"[Task {task_tid}] Inserted {inserted} messages, OCR'd {ocr_count} images from {chat_id}")
            total_inserted += inserted

            # Update cursor to latest message time (convert ms to seconds for storage)
            latest_time = 0
            for msg in messages:
                ct = msg.get("create_time", "")
                if ct and ct.isdigit():
                    # API returns 13-digit ms, convert to 10-digit seconds for storage
                    if len(ct) >= 13:
                        latest_time = max(latest_time, int(ct[:10]))
                    else:
                        latest_time = max(latest_time, int(ct))
            if latest_time:
                set_channel_cursor(chat_id, latest_time)

        # Report success
        report_sync_log(channel_id, "success", total_inserted)
    except Exception as e:
        # Report error
        error_msg = str(e)
        print(f"[Task {task_tid}] Error syncing channel {channel_id}: {error_msg}")
        report_sync_log(channel_id, "error", 0, error_msg)
        raise

    return total_inserted


def run_sync_cycle(workers: int = 1):
    """Run one complete sync cycle for all channels.

    Args:
        workers: Number of parallel workers. Default 1 (sequential).
                 If > 1, channels are synced in parallel using ThreadPoolExecutor.
    """
    _sw_log(f"Sync worker starting (workers={workers})")

    # Cleanup old records: 7 天全局(LLMUsage/SyncLog/MessageImage)+
    # 按 group retention_days 清理 Message(级联 MessageImage/MessageLink)
    _retention_groups = [
        {
            "chat_ids": [c for c in (t.get("chat_ids") or []) if isinstance(c, str)]
                       + [c.get("chat_id") for c in (t.get("chat_ids") or []) if isinstance(c, dict) and c.get("chat_id")],
            "retention_days": t.get("retention_days"),
        }
        for t in load_config()
        if t.get("retention_days")
    ]
    cleanup_old_records(days=7, retention_groups=_retention_groups)

    conn = get_db_connection()
    cursor = conn.cursor()

    # Get all active channels from database
    cursor.execute("SELECT id, name, feishuChatIds, initTime FROM Channel WHERE isActive = 1")
    channels = cursor.fetchall()

    if not channels:
        _sw_log("No channels to sync")
        conn.close()
        return 0

    _sw_log(f"Found {len(channels)} active channels")

    # Load tasks from sync_config for reference (chat_ids and init_time)
    config_tasks = load_config()
    config_map = {t.get("group_name", ""): t for t in config_tasks}

    def sync_one_channel(channel_id, channel_name, feishu_chat_ids_str, task_init_time):
        """Inner function to sync a single channel."""
        try:
            feishu_chat_ids = json.loads(feishu_chat_ids_str)
            if isinstance(feishu_chat_ids, str):
                feishu_chat_ids = [{"chat_id": feishu_chat_ids}]
        except Exception:
            feishu_chat_ids = [{"chat_id": feishu_chat_ids_str}]

        normalized_chat_ids = _normalize_chat_ids(feishu_chat_ids)
        chat_ids_for_sync = [entry.get("chat_id") for entry in normalized_chat_ids]

        if not task_init_time:
            config_task = config_map.get(channel_name, {})
            task_init_time = config_task.get("init_time", "")

        return sync_channel(channel_id, chat_ids_for_sync, task_init_time, task_tid=0)

    if workers <= 1:
        total_inserted = 0
        for channel_id, channel_name, feishu_chat_ids_str, init_time in channels:
            task_init_time = init_time if init_time else None
            inserted = sync_one_channel(channel_id, channel_name, feishu_chat_ids_str, task_init_time)
            total_inserted += inserted
    else:
        _sw_log(f"Running sync in parallel mode ({workers} workers)")
        max_workers = min(workers, len(channels))
        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as executor:
            futures = []
            for channel_id, channel_name, feishu_chat_ids_str, init_time in channels:
                task_init_time = init_time if init_time else None
                futures.append(executor.submit(sync_one_channel, channel_id, channel_name, feishu_chat_ids_str, task_init_time))
            total_inserted = 0
            for future in concurrent.futures.as_completed(futures):
                try:
                    total_inserted += future.result()
                except Exception as e:
                    _sw_log(f"Channel sync error: {e}", "ERROR")

    conn.close()
    _sw_log(f"Sync worker finished. Inserted {total_inserted} messages.")
    return total_inserted


def main():
    """Main entry point with daemon mode support."""
    parser = argparse.ArgumentParser(description="msgFlowWeb Sync Worker")
    parser.add_argument("--daemon", action="store_true", help="Run in daemon mode")
    parser.add_argument("--interval", type=int, default=30, help="Sync interval in seconds (daemon mode)")
    parser.add_argument("--workers", type=int, default=1, help="Number of parallel sync workers (default: 1)")
    args = parser.parse_args()

    if args.daemon:
        print(f"Starting sync worker in daemon mode (interval: {args.interval}s, workers: {args.workers})")
        while True:
            run_sync_cycle(workers=args.workers)
            time.sleep(args.interval)
    else:
        # One-shot mode
        run_sync_cycle(workers=args.workers)


if __name__ == "__main__":
    main()
