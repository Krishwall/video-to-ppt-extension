import os
import json
import sqlite3
import re

home = os.path.expanduser('~')
repo_sessions = {}

def record_session(repo_path, session_id):
    if not repo_path:
        return
    norm_path = os.path.normpath(repo_path)
    if os.path.exists(norm_path) and os.path.isdir(norm_path):
        real_path = os.path.realpath(norm_path)
        if real_path.lower() in [home.lower(), os.path.dirname(home).lower(), "c:\\", "d:\\"]:
            return
        if real_path not in repo_sessions:
            repo_sessions[real_path] = set()
        repo_sessions[real_path].add(session_id)

def find_paths_in_text(text):
    # Match Windows paths (C:\... or D:\...) and Unix paths (/home/... or /d/...)
    win_paths = re.findall(r'[a-zA-Z]:\\[^"\'\s\,\<\>\;\:\?\*\|]+', text)
    unix_paths = re.findall(r'/[a-zA-Z0-9_\-\.\/]+', text)
    return win_paths + unix_paths

# 1. Antigravity IDE, CLI, Main
gemini_brains = [
    os.path.join(home, '.gemini', 'antigravity-ide', 'brain'),
    os.path.join(home, '.gemini', 'antigravity-cli', 'brain'),
    os.path.join(home, '.gemini', 'antigravity', 'brain'),
]

for bdir in gemini_brains:
    if os.path.exists(bdir):
        for sess in os.listdir(bdir):
            sess_path = os.path.join(bdir, sess)
            if os.path.isdir(sess_path):
                tpath = os.path.join(sess_path, '.system_generated', 'logs', 'transcript.jsonl')
                if os.path.exists(tpath):
                    try:
                        with open(tpath, 'r', encoding='utf-8', errors='ignore') as f:
                            for line in f:
                                if any(k in line.lower() for k in ['workspace', 'corpusname', 'cwd', 'uri']):
                                    for p in find_paths_in_text(line):
                                        record_session(p.rstrip('\\/'), sess)
                    except Exception:
                        pass

# 2. Claude projects
claude_dir = os.path.join(home, '.claude', 'projects')
if os.path.exists(claude_dir):
    for root, dirs, files in os.walk(claude_dir):
        for file in files:
            fpath = os.path.join(root, file)
            sess_id = os.path.basename(fpath)
            try:
                with open(fpath, 'r', encoding='utf-8', errors='ignore') as f:
                    content = f.read()
                    for p in find_paths_in_text(content):
                        record_session(p.rstrip('\\/'), sess_id)
            except Exception:
                pass

# 3. Codex sessions
codex_dir = os.path.join(home, '.codex', 'sessions')
if os.path.exists(codex_dir):
    for root, dirs, files in os.walk(codex_dir):
        for file in files:
            fpath = os.path.join(root, file)
            sess_id = os.path.basename(fpath)
            try:
                with open(fpath, 'r', encoding='utf-8', errors='ignore') as f:
                    for line in f:
                        if any(k in line.lower() for k in ['cwd', 'workspace', 'directory', 'path']):
                            for p in find_paths_in_text(line):
                                record_session(p.rstrip('\\/'), sess_id)
            except Exception:
                pass

# 4. Copilot session state
copilot_dir = os.path.join(home, '.copilot', 'session-state')
if os.path.exists(copilot_dir):
    for root, dirs, files in os.walk(copilot_dir):
        for file in files:
            fpath = os.path.join(root, file)
            sess_id = os.path.basename(fpath)
            try:
                with open(fpath, 'r', encoding='utf-8', errors='ignore') as f:
                    content = f.read()
                    for p in find_paths_in_text(content):
                        record_session(p.rstrip('\\/'), sess_id)
            except Exception:
                pass

# 5. OpenCode & Cursor
for check_path in [
    os.path.join(home, '.local', 'share', 'opencode', 'storage'),
    os.path.join(home, '.cursor', 'chats'),
    os.path.join(home, '.cursor', 'projects'),
]:
    if os.path.exists(check_path):
        for root, dirs, files in os.walk(check_path):
            for file in files:
                fpath = os.path.join(root, file)
                sess_id = os.path.basename(fpath)
                try:
                    with open(fpath, 'r', encoding='utf-8', errors='ignore') as f:
                        content = f.read()
                        for p in find_paths_in_text(content):
                            record_session(p.rstrip('\\/'), sess_id)
                except Exception:
                    pass

opencode_db = os.path.join(home, '.local', 'share', 'opencode', 'opencode.db')
if os.path.exists(opencode_db):
    try:
        conn = sqlite3.connect(opencode_db)
        cursor = conn.cursor()
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table';")
        tables = cursor.fetchall()
        for t in tables:
            tname = t[0]
            try:
                cursor.execute(f"SELECT * FROM {tname}")
                rows = cursor.fetchall()
                for r in rows:
                    r_str = str(r)
                    for p in find_paths_in_text(r_str):
                        record_session(p.rstrip('\\/'), f"opencode_{tname}")
            except Exception:
                pass
        conn.close()
    except Exception:
        pass

print("=== FINAL RESULTS ===")
for rpath in sorted(repo_sessions.keys()):
    sessions = repo_sessions[rpath]
    name = os.path.basename(rpath) or rpath
    print(f"NAME: {name} | PATH: {rpath} | SESSIONS: {len(sessions)}")
