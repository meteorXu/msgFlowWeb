"""
link_fetcher.py - 抓取消息文本里的 URL,提取纯文本入库到 MessageLink 表。

设计目标:
- 输入:一条 Message (id + content)
- 输出:1-N 行 MessageLink(每个 URL 一行)
- 失败不抛异常(只记日志 + 落 failed 行),不阻塞主 sync 流程
- 限速:每小时每域名 N 次(in-memory 滑动窗口)
- 不依赖 Prisma(走 sqlite3,跟 sync_worker.py 风格一致)

调用方式(sync_worker.py 接入后):
    from link_fetcher import process_message
    written = process_message(message_id, content)
"""

import io
import json
import logging
import logging.handlers
import re
import secrets
import sqlite3
import sys
import time
import traceback
import zipfile
from datetime import datetime, timezone
from html import unescape
from urllib.parse import ParseResult, urlparse

import requests
from bs4 import BeautifulSoup

BASE_DIR = __import__("pathlib").Path(__file__).parent.parent
DB_PATH = BASE_DIR / "prisma" / "dev.db"
CONFIG_PATH = BASE_DIR / "sync_config.json"
LOG_DIR = BASE_DIR / "sync-worker" / "logs"

# 模块级 logger,日志写到 sync-worker/logs/link_fetcher.log + stderr
LOG_DIR.mkdir(parents=True, exist_ok=True)
_link_logger = logging.getLogger("link_fetcher")
_link_logger.setLevel(logging.INFO)
_link_handler = logging.handlers.TimedRotatingFileHandler(
    LOG_DIR / "link_fetcher.log", when="midnight", encoding="utf-8"
)
_link_handler.setFormatter(logging.Formatter(
    "%(asctime)s [%(levelname)s] %(message)s", datefmt="%Y-%m-%d %H:%M:%S"
))
_link_logger.addHandler(_link_handler)
_link_logger.propagate = False


def _log(msg: str, level: str = "INFO") -> None:
    getattr(_link_logger, level.lower(), _link_logger.info)(msg)
    print(f"[LINK] {msg}", file=sys.stderr)


# URL 提取:在空白和常见中文/全角标点处截断
URL_REGEX = re.compile(
    r"https?://[^\s，。！？；：（）()【】《》\"'`,\[\]<>]+",
    re.UNICODE,
)


def extract_urls(text: str) -> list[str]:
    """从文本里提取所有 URL。"""
    if not text:
        return []
    return URL_REGEX.findall(text)


def classify_url(url: str) -> str:
    """返回 'youdao' / 'docx' / 'other'。"""
    parsed: ParseResult = urlparse(url)
    if "note.youdao.com" in parsed.netloc:
        return "youdao"
    if url.lower().split("?")[0].split("#")[0].endswith(".docx"):
        return "docx"
    return "other"


# ---------------------------------------------------------------------------
# 域名级滑动窗口限速
# ---------------------------------------------------------------------------

class DomainRateLimiter:
    """每小时每域名最多 N 次,in-memory(in-flight 跨进程实例各自计数)。"""

    def __init__(self, per_domain_per_hour: int):
        self.limit = max(1, per_domain_per_hour)
        self._buckets: dict[str, list[float]] = {}

    def allow(self, domain: str) -> bool:
        now = time.time()
        window_start = now - 3600
        ts = self._buckets.setdefault(domain, [])
        # 滑动窗口:丢掉超过 1h 的
        ts[:] = [t for t in ts if t > window_start]
        if len(ts) >= self.limit:
            return False
        ts.append(now)
        return True


# ---------------------------------------------------------------------------
# 单类 URL 的实际抓取
# ---------------------------------------------------------------------------

_YOUDAO_PWD_HINTS = ("请输入密码", "提取码", "请输入提取码", "密码不正确")


def fetch_youdao(url: str, max_text_length: int) -> tuple[str | None, str | None]:
    """
    抓有道云分享页。返回 (text, error_msg)。两者互斥。
    - 成功:text 非空
    - 需要密码:error_msg = "needs_password"
    - 其他失败:error_msg 是具体原因
    """
    try:
        r = requests.get(
            url,
            timeout=10,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0)"},
            allow_redirects=True,
        )
    except Exception as e:
        return None, f"network: {type(e).__name__}: {e}"

    if r.status_code != 200:
        return None, f"http_{r.status_code}"

    html = r.text
    if any(hint in html[:8000] for hint in _YOUDAO_PWD_HINTS):
        return None, "needs_password"

    try:
        soup = BeautifulSoup(html, "html.parser")
    except Exception as e:
        return None, f"parse: {type(e).__name__}: {e}"

    # 标题通常有 "XXX - 网易云笔记" 这种
    title = ""
    if soup.title and soup.title.string:
        title = soup.title.string.strip()
    # 主体:有道云笔记的 note 标题在 .doc-title / h1 / .note-title,优先拿
    body_text = ""
    for sel in [".doc-title", ".note-title", "h1", "h2"]:
        el = soup.select_one(sel)
        if el:
            body_text += el.get_text(" ", strip=True) + "\n"
    if soup.body:
        body_text += soup.body.get_text("\n", strip=True)
    text = (title + "\n\n" + body_text).strip()
    if len(text) > max_text_length:
        text = text[:max_text_length]
    return text, None


def fetch_docx(url: str, max_text_length: int, max_response_bytes: int) -> tuple[str | None, str | None]:
    """
    下载远程 docx 并提取纯文本。返回 (text, error_msg)。
    """
    try:
        r = requests.get(
            url,
            timeout=20,
            stream=True,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0)"},
        )
    except Exception as e:
        return None, f"network: {type(e).__name__}: {e}"

    if r.status_code != 200:
        return None, f"http_{r.status_code}"

    try:
        content = r.content
    except Exception as e:
        return None, f"read: {type(e).__name__}: {e}"

    if len(content) > max_response_bytes:
        return None, f"too_large: {len(content)}>{max_response_bytes}"

    try:
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            xml = zf.read("word/document.xml").decode("utf-8", errors="ignore")
    except Exception as e:
        return None, f"docx_open: {type(e).__name__}: {e}"

    paragraphs: list[str] = []
    for paragraph in re.split(r"</w:p>", xml):
        texts = [
            re.sub(r"^<w:t\b[^>]*>|</w:t>$", "", node)
            for node in re.findall(r"<w:t\b[^>]*>[\s\S]*?</w:t>", paragraph)
        ]
        text = unescape("".join(texts)).strip()
        if text:
            paragraphs.append(text)
    text = "\n".join(paragraphs)
    if not text:
        return None, "empty_docx_text"
    if len(text) > max_text_length:
        text = text[:max_text_length]
    return text, None


# ---------------------------------------------------------------------------
# DB 写入
# ---------------------------------------------------------------------------

def _new_id() -> str:
    # 不强求 cuid 格式,Prisma 接受任何字符串主键
    return "c" + secrets.token_hex(12)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _insert_link(
    cursor: sqlite3.Cursor,
    message_id: str,
    url: str,
    url_type: str,
    extracted_text: str | None,
    status: str,
    error_message: str | None,
) -> None:
    """往 MessageLink 表插一行。fetchedAt 在 status=success 时填,否则 NULL。"""
    fetched_at = _utc_now_iso() if status == "success" else None
    cursor.execute(
        """
        INSERT INTO "MessageLink"
          (id, "messageId", url, "urlType", "extractedText", "fetchStatus", "fetchedAt", "errorMessage", "createdAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            _new_id(),
            message_id,
            url,
            url_type,
            extracted_text,
            status,
            fetched_at,
            error_message,
            _utc_now_iso(),
        ),
    )


# ---------------------------------------------------------------------------
# 公开 API
# ---------------------------------------------------------------------------

def load_link_fetcher_config() -> dict:
    """从 sync_config.json 读 link_fetcher 块,缺省返回安全默认。"""
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8-sig") as f:
            cfg = json.load(f)
        lf = cfg.get("link_fetcher", {})
        return {
            "enabled": bool(lf.get("enabled", False)),
            "per_domain_per_hour": int(lf.get("per_domain_per_hour", 6)),
            "max_text_length": int(lf.get("max_text_length", 50000)),
            "max_response_bytes": int(lf.get("max_response_bytes", 2 * 1024 * 1024)),
        }
    except Exception as e:
        _log(f"Failed to load link_fetcher config, defaults applied: {e}", "ERROR")
        return {
            "enabled": False,
            "per_domain_per_hour": 6,
            "max_text_length": 50000,
            "max_response_bytes": 2 * 1024 * 1024,
        }


def process_message(
    message_id: str,
    content: str,
    config: dict | None = None,
    rate_limiter: DomainRateLimiter | None = None,
    conn: sqlite3.Connection | None = None,
) -> int:
    """
    处理一条消息,返回写入 MessageLink 行数。
    - config 缺省时重新读 sync_config.json
    - rate_limiter 缺省时新建(进程内)
    - conn 缺省时自己开/关
    """
    if config is None:
        config = load_link_fetcher_config()
    if not config.get("enabled", False):
        return 0
    if rate_limiter is None:
        rate_limiter = DomainRateLimiter(config["per_domain_per_hour"])

    max_text = config["max_text_length"]
    max_bytes = config["max_response_bytes"]
    urls = list(dict.fromkeys(extract_urls(content or "")))
    if not urls:
        return 0

    own_conn = conn is None
    written = 0
    try:
        if own_conn:
            conn = sqlite3.connect(str(DB_PATH), timeout=10)
        cursor = conn.cursor()
        for url in urls:
            url_type = classify_url(url)
            domain = urlparse(url).netloc
            try:
                if url_type == "other":
                    _insert_link(cursor, message_id, url, url_type, None, "skipped", None)
                    written += 1
                    continue
                if not rate_limiter.allow(domain):
                    _insert_link(cursor, message_id, url, url_type, None, "skipped", "rate_limited")
                    written += 1
                    continue
                if url_type == "youdao":
                    text, err = fetch_youdao(url, max_text)
                elif url_type == "docx":
                    text, err = fetch_docx(url, max_text, max_bytes)
                else:
                    text, err = None, "unsupported_type"

                if err == "needs_password":
                    status = "needs_password"
                elif err:
                    status = "failed"
                else:
                    status = "success"
                _insert_link(cursor, message_id, url, url_type, text, status, err)
                written += 1
            except Exception as e:
                _log(f"Per-URL error msg_id={message_id} url={url}: {e}\n{traceback.format_exc()}", "ERROR")
                # 失败也写一行,不让单条 URL 拖垮整条消息
                try:
                    _insert_link(cursor, message_id, url, url_type, None, "failed", f"{type(e).__name__}: {e}")
                    written += 1
                except Exception:
                    pass
        conn.commit()
        if written:
            _log(f"msg_id={message_id} wrote {written} MessageLink rows")
    except sqlite3.Error as e:
        _log(f"DB error msg_id={message_id}: {e}", "ERROR")
    finally:
        if own_conn and conn is not None:
            try:
                conn.close()
            except Exception:
                pass
    return written


# ---------------------------------------------------------------------------
# CLI 入口(供手工调试 / 单条消息重跑)
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python link_fetcher.py <message_id> [<message_id> ...]")
        print("       python link_fetcher.py --all   # 扫库重抓所有未跳过的 link")
        sys.exit(1)

    cfg = load_link_fetcher_config()
    if not cfg["enabled"]:
        _log("link_fetcher disabled in sync_config.json — exiting", "WARN")
        sys.exit(0)

    rl = DomainRateLimiter(cfg["per_domain_per_hour"])
    conn = sqlite3.connect(str(DB_PATH), timeout=10)
    try:
        if sys.argv[1] == "--all":
            # 重抓所有 fetchStatus IN (failed, needs_password) 的链接
            cursor = conn.cursor()
            cursor.execute(
                """SELECT id, "messageId", url FROM "MessageLink"
                   WHERE "fetchStatus" IN ('failed', 'needs_password')
                   ORDER BY "createdAt" DESC LIMIT 100"""
            )
            rows = cursor.fetchall()
            _log(f"Re-fetching {len(rows)} previously failed links")
            for link_id, msg_id, url in rows:
                # 用同一条 URL 重新抓;此处偷懒直接调 process_message 会重复
                # 所以手动重抓并 UPDATE:
                url_type = classify_url(url)
                domain = urlparse(url).netloc
                if not rl.allow(domain):
                    _log(f"Skip {url} — rate limited")
                    continue
                if url_type == "youdao":
                    text, err = fetch_youdao(url, cfg["max_text_length"])
                elif url_type == "docx":
                    text, err = fetch_docx(url, cfg["max_text_length"], cfg["max_response_bytes"])
                else:
                    text, err = None, "unsupported_type"
                if err == "needs_password":
                    status = "needs_password"
                elif err:
                    status = "failed"
                else:
                    status = "success"
                fetched_at = _utc_now_iso() if status == "success" else None
                cursor.execute(
                    """UPDATE "MessageLink"
                       SET "extractedText"=?, "fetchStatus"=?, "fetchedAt"=?, "errorMessage"=?
                       WHERE id=?""",
                    (text, status, fetched_at, err, link_id),
                )
            conn.commit()
        else:
            # 给定 message_id,从 Message 表取 content 再抓
            cursor = conn.cursor()
            for msg_id in sys.argv[1:]:
                cursor.execute('SELECT content FROM "Message" WHERE id=?', (msg_id,))
                row = cursor.fetchone()
                if not row:
                    _log(f"message {msg_id} not found", "WARN")
                    continue
                process_message(msg_id, row[0], config=cfg, rate_limiter=rl, conn=conn)
    finally:
        conn.close()
    _log("done")
