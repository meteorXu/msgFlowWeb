"""
ocr_engine.py - 图片 OCR 引擎，基于 MiniMax vlm 接口
从 msgflowtrading 移植，图片直接传入 base64，不依赖本地文件
"""
import sys
import requests
import json
import base64
import datetime
import os
import concurrent.futures
import time as _time
import threading
import traceback
from pathlib import Path

# Lazy-load API key on first use (allows config hot-reload without restarting)
_minimax_api_key = None

# Env-var names that may carry the MiniMax API key directly.
_MINIMAX_KEY_ENV_NAMES = (
    "ANTHROPIC_AUTH_TOKEN",
    "MiniMax_API_KEY",
    "MINIMAX_API_KEY",
    "MiniMax_API_KEY",
    "MINIMAX_API_KEY",
)

def _candidate_config_paths():
    seen = []
    p = os.environ.get("OPENCLAW_CONFIG")
    if p:
        seen.append(Path(p))
    seen.append(Path(r"C:\Users\Administrator\.lark-cli\openclaw\config.json"))
    seen.append(Path(r"C:\Users\Administrator\.openclaw\openclaw.json"))
    seen.append(Path(r"C:\Users\Administrator\.openclaw\config.json"))
    seen.append(BASE_DIR / "openclaw.json")
    return seen

def _read_key_from_config(path):
    with open(path, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    return (
        cfg.get("models", {}).get("providers", {}).get("minimax", {}).get("apiKey", "")
        or cfg.get("models", {}).get("providers", {}).get("minimax", {}).get("api_key", "")
        or cfg.get("apiKey", "")
        or cfg.get("api_key", "")
    )

def _get_minimax_api_key():
    global _minimax_api_key
    if _minimax_api_key is not None:
        return _minimax_api_key

    for name in _MINIMAX_KEY_ENV_NAMES:
        val = os.environ.get(name, "").strip()
        if val:
            _minimax_api_key = val
            print(f"[OCR] key loaded from env {name} (len={len(val)})", file=sys.stderr)
            return _minimax_api_key

    errors = []
    for path in _candidate_config_paths():
        if not path.exists():
            continue
        try:
            key = _read_key_from_config(path).strip()
            if key:
                _minimax_api_key = key
                print(f"[OCR] key loaded from {path} (len={len(key)})", file=sys.stderr)
                return _minimax_api_key
        except Exception as e:
            errors.append(f"{path}: {e}")

    raise RuntimeError(
        "无法加载 MiniMax API Key。请通过以下任一方式提供：\n"
        "  1) 设置环境变量 ANTHROPIC_AUTH_TOKEN / MiniMax_API_KEY\n"
        "  2) 设置 OPENCLAW_CONFIG 指向含 apiKey 的 json\n"
        "  3) 在 C:\\Users\\Administrator\\.lark-cli\\openclaw\\config.json 中放 apiKey\n"
        f"  尝试过的配置路径: {errors}"
    )

BASE_DIR = Path(__file__).parent.resolve()
LOG_DIR  = BASE_DIR / "logs"
OCR_MAX_WORKERS = 6
OCR_TIMEOUT_SEC = 40
_llm_count_lock = threading.Lock()

def _get_llm_count_file():
    today = datetime.date.today().isoformat()
    return LOG_DIR / f"llm_call_count_{today}.txt"

def _get_llm_count_today():
    fpath = _get_llm_count_file()
    try:
        with _llm_count_lock:
            return int(fpath.read_text().strip()) if fpath.exists() else 0
    except Exception:
        return 0

def _increment_llm_count():
    fpath = _get_llm_count_file()
    with _llm_count_lock:
        try:
            count = int(fpath.read_text().strip()) if fpath.exists() else 0
        except Exception:
            count = 0
        count += 1
        fpath.write_text(str(count))
    return count

def _get_llm_log_file(task_tid=None):
    today = datetime.date.today().isoformat()
    if task_tid:
        return LOG_DIR / f"llm_task_{task_tid}_{today}.log"
    return LOG_DIR / f"llm_{today}.log"

def _llm_log(msg, level="INFO", task_tid=None):
    now = datetime.datetime.now()
    ts  = now.strftime("%Y-%m-%d %H:%M:%S")
    try:
        total = int(_get_llm_count_file().read_text().strip()) if _get_llm_count_file().exists() else 0
    except Exception:
        total = 0
    line = f"[{ts}][{level}][TID={task_tid}] {msg} (today_llm_calls={total})"
    print(line, file=sys.stderr)
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    with _llm_count_lock:
        with open(_get_llm_log_file(), "a", encoding="utf-8") as f:
            f.write(line + "\n")

def _get_ocr_log_file(task_tid=None):
    today = datetime.date.today().isoformat()
    if task_tid:
        return LOG_DIR / f"ocr_task_{task_tid}_{today}.log"
    return LOG_DIR / f"ocr_{today}.log"

def _ocr_log(msg, level="INFO", task_tid=None):
    now = datetime.datetime.now()
    ts  = now.strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}][{level}][TID={task_tid}] {msg}"
    print(line, file=sys.stderr)
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    with open(_get_ocr_log_file(task_tid), "a", encoding="utf-8") as f:
        f.write(line + "\n")

def _clean_ocr_text(text):
    if not text:
        return text
    noise = [
        "以下是提取自图片中的文字内容，按其在页面中的位置和段落格式整理：",
        "以下是提取自图片中的文字内容，并尽量保持了原有的排版格式：",
        "根据您的要求，以下是提取自图片中的文字内容，并尽量保持了原有的排版格式：",
        "图片中的文字内容如下：",
        "这张图片中的文字内容如下：",
        "以下是图片中的文字内容：",
        "加微信：", "加微信:", "加科植物微信：", "加科植物微信:",
        "红色水印：", "黑色正文：", "水印文字：",
        "加植物微信：", "加植物微信:", "prp7878",
    ]
    for n in noise:
        text = text.replace(n, "")
    lines = [l.strip() for l in text.split("\n")]
    return "\n".join(l for l in lines if l).strip()

def _ocr_one(args, task_tid=None):
    b64_data, message_id, image_key = args
    msg_tag = f"[msg_id={message_id}][key={image_key}]" if message_id else f"[key={image_key}]"

    start_ms = _time.perf_counter()

    try:
        _llm_log(f"{msg_tag} image provided as base64 len={len(b64_data)}", task_tid=task_tid)

        url = "https://api.minimaxi.com/v1/coding_plan/vlm"
        headers = {
            "Authorization": f"Bearer {_get_minimax_api_key()}",
            "Content-Type": "application/json"
        }
        payload = {
            "prompt": (
                "严格按以下要求执行："
                "1.只输出图片中可见的原始文字，一字不改，不做任何润色；"
                "2.不添加任何前缀说明（如图片显示、文字内容如下等）；"
                "3.不翻译、不解释、不总结；"
                "4.忽略所有红色/黑色水印文字、引流文字（如加微信）及噪声内容；"
                "5.若图片中无文字则输出空字符串。"
            ),
            "image_url": f"data:image/jpeg;base64,{b64_data}"
        }

        call_num = _increment_llm_count()
        _llm_log(f"{msg_tag} [CALL #{call_num}] POST {url}", "LLM_CALL", task_tid)
        req_start = _time.perf_counter()

        response = requests.post(url, headers=headers, json=payload, timeout=OCR_TIMEOUT_SEC)
        req_elapsed_ms = int((_time.perf_counter() - req_start) * 1000)

        status = response.status_code
        _llm_log(
            f"{msg_tag} [CALL #{call_num}] RESP status={status} "
            f"elapsed={req_elapsed_ms}ms response_body={response.text[:800]}",
            "LLM_RESP", task_tid
        )

        if status != 200:
            _ocr_log(f"{msg_tag} HTTP错误 status={status} body={response.text[:300]}", "ERROR", task_tid)
            return (image_key, None)

        result = response.json()
        text = result.get("content", "").strip()

        if text:
            text = _clean_ocr_text(text)
            total_ms = int((_time.perf_counter() - start_ms) * 1000)
            _llm_log(f"{msg_tag} [CALL #{call_num}] 成功 text_len={len(text)} total={total_ms}ms", "LLM_DONE", task_tid)
        else:
            _llm_log(f"{msg_tag} [CALL #{call_num}] 图片无文字", "LLM_DONE", task_tid)

        return (image_key, text)

    except Exception as e:
        _ocr_log(f"{msg_tag} OCR异常: {e}\n{traceback.format_exc()}", "ERROR", task_tid)
        return (image_key, None)

def ocr(image_base64, message_id=None, image_key=None, task_tid=None):
    """单张图片 OCR"""
    _, text = _ocr_one((image_base64, message_id, image_key or "unknown"), task_tid=task_tid)
    return text

def ocr_batch(items, max_workers=None, task_tid=None):
    """
    批量并发 OCR
    items: list of (image_base64, message_id, image_key)
    返回: list of text (按输入顺序)
    """
    if not items:
        return []

    workers = max_workers or OCR_MAX_WORKERS
    results  = [None] * len(items)
    successes = errors = 0

    _llm_log(f"[BATCH] 开始并发处理 {len(items)} 张图片，workers={workers}", "BATCH", task_tid)
    batch_start = _time.perf_counter()

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        futures = {
            executor.submit(_ocr_one, (b64, msg_id, key), task_tid): idx
            for idx, (b64, msg_id, key) in enumerate(items)
        }

        for future in concurrent.futures.as_completed(futures):
            idx = futures[future]
            try:
                img_key, text = future.result()
                results[idx] = text
                if text is not None:
                    successes += 1
                else:
                    errors += 1
            except Exception as e:
                _ocr_log(f"[BATCH] item idx={idx} 异常: {e}", "ERROR")
                results[idx] = None
                errors += 1

    elapsed_ms = int((_time.perf_counter() - batch_start) * 1000)
    total_llm  = _get_llm_count_today()

    _llm_log(
        f"[BATCH] 完成 {len(items)} 张图片 "
        f"success={successes} error={errors} elapsed={elapsed_ms}ms "
        f"today_total_llm_calls={total_llm}",
        "BATCH_DONE", task_tid
    )
    _ocr_log(
        f"[BATCH SUMMARY] total={len(items)} success={successes} error={errors} "
        f"elapsed={elapsed_ms}ms today_llm_calls={total_llm}",
        task_tid=task_tid
    )

    return results

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        test_b64 = base64.b64encode(b"test").decode("ascii")
        text = ocr(test_b64, message_id="test", image_key="test_key")
        print(f"OCR result: {text}")