#!/usr/bin/env python3
"""
一键从原生 Antigravity (Windows / WSL) 安全迁移配置、项目、插件和历史聊天数据到独立副本 (~/.gemini-agy-lab)。
支持安全备份 SQLite 会话数据库，不影响原版应用和数据。
"""

import sys
import shutil
import sqlite3
from pathlib import Path


def sync_user_data():
    home = Path.home()
    src_cfg = home / ".gemini" / "config"
    src_app = home / ".gemini" / "antigravity"
    dst_cfg = home / ".gemini-agy-lab" / "config"
    dst_app = home / ".gemini-agy-lab" / "agy-lab"

    if not src_cfg.is_dir() and not src_app.is_dir():
        print(f"[-] 未在 {home}/.gemini 检测到原版配置目录。如果是全新安装无需迁移。")
        return

    dst_cfg.mkdir(parents=True, exist_ok=True)
    dst_app.mkdir(parents=True, exist_ok=True)
    print(f"[+] 开始从 ~/.gemini 同步数据至 ~/.gemini-agy-lab...")

    # 1. 复制项目配置、插件与 sidecars
    for sub in ("projects", "plugins", "sidecars"):
        s = src_cfg / sub
        if s.is_dir():
            shutil.copytree(s, dst_cfg / sub, dirs_exist_ok=True)
            print(f"[+] 已同步目录: {sub}")

    # 2. 复制 MCP 配置
    mcp = src_cfg / "mcp_config.json"
    if mcp.is_file():
        shutil.copy2(mcp, dst_cfg / "mcp_config.json")
        print("[+] 已同步 mcp_config.json")

    # 3. 复制插件数据（排除运行时锁文件）
    s_pd = src_app / "plugin_data"
    if s_pd.is_dir():
        shutil.copytree(
            s_pd,
            dst_app / "plugin_data",
            dirs_exist_ok=True,
            ignore=shutil.ignore_patterns("runtime", "*.lock", "*.pid"),
        )
        print("[+] 已同步 plugin_data")

    # 4. 安全备份 SQLite 数据库
    def backup_db(src_db: Path, dst_db: Path):
        dst_db.parent.mkdir(parents=True, exist_ok=True)
        for ext in ("-wal", "-shm"):
            p = Path(str(dst_db) + ext)
            if p.exists():
                p.unlink()
        if dst_db.exists():
            dst_db.unlink()
        src_conn = sqlite3.connect(f"file:{src_db}?mode=ro", uri=True)
        dst_conn = sqlite3.connect(str(dst_db))
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
            src_conn.close()

    sum_db = src_app / "conversation_summaries.db"
    if sum_db.is_file():
        backup_db(sum_db, dst_app / "conversation_summaries.db")
        print("[+] 已安全同步会话摘要数据库 conversation_summaries.db")

    conv_count = 0
    src_convs = src_app / "conversations"
    if src_convs.is_dir():
        for db_file in sorted(src_convs.glob("*.db")):
            backup_db(db_file, dst_app / "conversations" / db_file.name)
            conv_count += 1
        print(f"[+] 已安全备份 {conv_count} 个历史会话数据库")

    proto = src_app / "agyhub_summaries_proto.pb"
    if proto.is_file():
        shutil.copy2(proto, dst_app / "agyhub_summaries_proto.pb")

    print("[✔] 数据快照同步完成！重启 AGY Lab 客户端即可查看原版项目和历史对话。")


if __name__ == "__main__":
    sync_user_data()
