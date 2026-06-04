#!/usr/bin/env python3
"""
dump_jigou.py - 一次性脚本:通过 lark-cli 拉 机构研报 3 个 chat_id 的消息,
                 落盘为 JSON(给 scripts/ingest-jigou.js 用)。

用法:
    python sync-worker/dump_jigou.py
        → sync-worker/_jigou_dump.json

注意:这个脚本只跑一次,把历史数据补齐。后续同步靠 webhook 收实时消息。
"""
import json
import sys
import time
from pathlib import Path

BASE_DIR = Path(__file__).parent.parent
CONFIG_PATH = BASE_DIR / "sync_config.json"
DUMP_PATH = Path(__file__).parent / "_jigou_dump.json"

sys.path.insert(0, str(BASE_DIR))
from sync_worker import get_lark_messages  # noqa: E402

JIGOU_GROUP = "机构研报"
INIT_TS = 1780502400  # 2026-06-04 00:00:00 Asia/Shanghai (= 2026-06-03 16:00:00 UTC)

# 复刻 sync_worker._normalize_chat_ids
def _normalize_chat_ids(raw):
    if not raw:
        return []
    out = []
    for item in raw:
        if isinstance(item, str):
            out.append({"chat_id": item})
        elif isinstance(item, dict) and item.get("chat_id"):
            out.append(item)
    return out


def main():
    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8-sig"))
    jigou = next((t for t in cfg.get("tasks", []) if t.get("group_name") == JIGOU_GROUP), None)
    if not jigou:
        print(f"[FATAL] no task group '{JIGOU_GROUP}' in sync_config.json", file=sys.stderr)
        sys.exit(1)

    chat_ids = _normalize_chat_ids(jigou.get("chat_ids", []))
    print(f"[INFO] Found {len(chat_ids)} chat_ids in group '{JIGOU_GROUP}'")

    result = []
    for entry in chat_ids:
        chat_id = entry["chat_id"]
        print(f"[INFO] Fetching messages from {chat_id} (since {INIT_TS}) ...")
        all_msgs = []
        cursor = INIT_TS
        page = 0
        while True:
            page += 1
            msgs = get_lark_messages(chat_id, cursor, page_size=50)
            if not msgs:
                print(f"  page {page}: 0 msgs, stop")
                break
            print(f"  page {page}: {len(msgs)} msgs")
            all_msgs.extend(msgs)
            # update cursor to last message's create_time (in seconds)
            last_ct = msgs[-1].get("create_time", "")
            if last_ct and last_ct.isdigit():
                cursor = int(last_ct[:10]) + 1  # +1s to avoid duplicates
            if len(msgs) < 50:
                break  # last page
            time.sleep(0.2)
        print(f"  TOTAL: {len(all_msgs)} messages from {chat_id}")
        result.append({
            "chat_id": chat_id,
            "messages": all_msgs,
        })

    DUMP_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n[OK] Dumped to {DUMP_PATH}")
    print(f"     Total: {sum(len(r['messages']) for r in result)} messages across {len(result)} chats")


if __name__ == "__main__":
    main()
