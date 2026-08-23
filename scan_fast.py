import os, json, sqlite3, re

home = os.path.expanduser('~')
repo_sessions = {}

def add_repo(p, s_id):
    if not p or not os.path.exists(p) or not os.path.isdir(p):
        return
    rp = os.path.realpath(p)
    if rp.lower() in [home.lower(), "c:\\", "d:\\"]:
        return
    if rp not in repo_sessions:
        repo_sessions[rp] = set()
    repo_sessions[rp].add(s_id)

# 1. Antigravity brains
for bname in ['antigravity-ide', 'antigravity-cli', 'antigravity']:
    bpath = os.path.join(home, '.gemini', bname, 'brain')
    if os.path.exists(bpath):
        for s in os.listdir(bpath):
            sp = os.path.join(bpath, s)
            t = os.path.join(sp, '.system_generated', 'logs', 'transcript.jsonl')
            if os.path.exists(t):
                try:
                    with open(t, 'r', encoding='utf-8', errors='ignore') as f:
                        for line in f:
                            if 'workspace' in line.lower() or 'corpusname' in line.lower():
                                for m in re.findall(r'[a-zA-Z]:\\[^"\'\s\,\<\>]+', line):
                                    add_repo(m.rstrip('\\/'), s)
                except Exception:
                    pass

# 2. Codex
codex_dir = os.path.join(home, '.codex', 'sessions')
if os.path.exists(codex_dir):
    for root, dirs, files in os.walk(codex_dir):
        for f in files:
            fp = os.path.join(root, f)
            try:
                with open(fp, 'r', encoding='utf-8', errors='ignore') as file_obj:
                    for line in file_obj:
                        if 'cwd' in line.lower() or 'workspace' in line.lower():
                            for m in re.findall(r'[a-zA-Z]:\\[^"\'\s\,\<\>]+', line):
                                add_repo(m.rstrip('\\/'), f)
            except Exception:
                pass

with open('result.txt', 'w', encoding='utf-8') as out:
    for r, sess in repo_sessions.items():
        out.write(f"NAME: {os.path.basename(r)} | PATH: {r} | SESSIONS: {len(sess)}\n")

print("DONE")
