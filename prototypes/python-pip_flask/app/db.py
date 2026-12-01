"""SQLite persistence layer for shipments and their status history."""

import sqlite3
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  weight REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  ts INTEGER NOT NULL,
  FOREIGN KEY (shipment_id) REFERENCES shipments (id)
);

CREATE INDEX IF NOT EXISTS idx_status_history_shipment_id ON status_history(shipment_id);
"""

DELIVERED = "delivered"

STATUS_OK = "ok"
STATUS_ALREADY_DELIVERED = "already_delivered"
STATUS_DRAFT = "draft"


def init_shipments_db(db_path):
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    conn.commit()
    return conn


def create_shipment(conn, name, address, weight):
    cursor = conn.execute(
        "INSERT INTO shipments (name, address, weight) VALUES (?, ?, ?)",
        (name, address, weight),
    )
    shipment_id = cursor.lastrowid
    conn.execute(
        "INSERT INTO status_history (shipment_id, status, ts) VALUES (?, ?, ?)",
        (shipment_id, STATUS_DRAFT, int(time.time())),
    )
    conn.commit()
    return {"id": shipment_id, "name": name, "address": address, "weight": weight}


def get_shipment(conn, shipment_id):
    row = conn.execute(
        "SELECT id, name, address, weight FROM shipments WHERE id = ?", (shipment_id,)
    ).fetchone()
    if row is None:
        return None
    return {"id": row[0], "name": row[1], "address": row[2], "weight": row[3]}


def get_latest_status(conn, shipment_id):
    row = conn.execute(
        "SELECT status FROM status_history WHERE shipment_id = ? ORDER BY id DESC LIMIT 1",
        (shipment_id,),
    ).fetchone()
    return row[0] if row is not None else None


def add_status_update(conn, shipment_id, status):
    """Atomically check the latest status is not 'delivered', then append."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        if get_latest_status(conn, shipment_id) == DELIVERED:
            conn.execute("ROLLBACK")
            return STATUS_ALREADY_DELIVERED

        conn.execute(
            "INSERT INTO status_history (shipment_id, status, ts) VALUES (?, ?, ?)",
            (shipment_id, status, int(time.time() * 1000)),
        )
        conn.commit()
        return STATUS_OK
    except Exception:
        conn.rollback()
        raise


def get_status_history(conn, shipment_id):
    rows = conn.execute(
        "SELECT status, ts FROM status_history WHERE shipment_id = ? ORDER BY id",
        (shipment_id,),
    ).fetchall()
    return [{"status": row[0], "ts": row[1]} for row in rows]


def list_undelivered_shipments(conn):
    rows = conn.execute(
        "SELECT id, name, address, weight FROM shipments ORDER BY id"
    ).fetchall()
    return [
        {"id": row[0], "name": row[1], "address": row[2], "weight": row[3]}
        for row in rows
        if get_latest_status(conn, row[0]) != DELIVERED
    ]


def delete_shipment(conn, shipment_id):
    conn.execute("DELETE FROM status_history WHERE shipment_id = ?", (shipment_id,))
    cursor = conn.execute("DELETE FROM shipments WHERE id = ?", (shipment_id,))
    conn.commit()
    return cursor.rowcount > 0
