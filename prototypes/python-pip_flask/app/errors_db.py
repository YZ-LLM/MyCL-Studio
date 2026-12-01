"""Error catalog persistence (error_folder/mycl_errors.db)."""

import os
import sqlite3
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  error_code TEXT NOT NULL,
  location TEXT NOT NULL,
  description_tr TEXT NOT NULL,
  stack TEXT,
  resolved INTEGER NOT NULL DEFAULT 0,
  solution_tr TEXT
)
"""

MAX_ROWS = 1000

MAX_ERROR_CODE_LEN = 64
MAX_LOCATION_LEN = 200
MAX_DESCRIPTION_LEN = 2000
MAX_STACK_LEN = 8000


def init_errors_db(db_path):
    db_dir = os.path.dirname(db_path)
    if db_dir:
        os.makedirs(db_dir, exist_ok=True)
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.execute(SCHEMA)
    conn.commit()
    return conn


def record_error(conn, error_code, location, description_tr, stack=None):
    error_code = (error_code or "")[:MAX_ERROR_CODE_LEN]
    location = (location or "")[:MAX_LOCATION_LEN]
    description_tr = (description_tr or "")[:MAX_DESCRIPTION_LEN]
    stack = stack[:MAX_STACK_LEN] if isinstance(stack, str) else None

    conn.execute(
        "INSERT INTO errors (ts, error_code, location, description_tr, stack) "
        "VALUES (?, ?, ?, ?, ?)",
        (int(time.time() * 1000), error_code, location, description_tr, stack),
    )
    conn.execute(
        "DELETE FROM errors WHERE id NOT IN "
        "(SELECT id FROM errors ORDER BY id DESC LIMIT ?)",
        (MAX_ROWS,),
    )
    conn.commit()


def list_errors(conn, limit=200):
    rows = conn.execute(
        "SELECT ts, error_code, location, description_tr, resolved, solution_tr "
        "FROM errors ORDER BY id DESC LIMIT ?",
        (limit,),
    ).fetchall()
    return [
        {
            "ts": row[0],
            "error_code": row[1],
            "location": row[2],
            "description_tr": row[3],
            "resolved": bool(row[4]),
            "solution_tr": row[5],
        }
        for row in rows
    ]
