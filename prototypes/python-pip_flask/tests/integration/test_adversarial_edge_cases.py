"""Adversarial tests targeting AC1-AC6 edge cases: initial status on creation,
status value strictness, non-forward-only transitions, cascade deletion at the
storage level, and 404 handling for malformed/negative shipment ids.
"""


def test_newly_created_shipment_has_initial_status_in_history(client):
    """AC1: 'persisted ... with an initial status.' A brand-new shipment should
    start with a 'draft' entry in its status history, not an empty history.
    """
    shipment = client.post(
        "/api/shipments", json={"name": "Initial Status", "address": "Izmir, TR", "weight": 1.0}
    ).get_json()
    shipment_id = shipment["id"]

    history = client.get(f"/api/shipments/{shipment_id}/history").get_json()
    assert history, "expected a new shipment to have an initial status history entry"
    assert history[0]["status"] == "draft"


def test_status_value_is_case_and_whitespace_sensitive(client):
    shipment = client.post(
        "/api/shipments", json={"name": "Case Test", "address": "Ankara, TR", "weight": 1.0}
    ).get_json()
    shipment_id = shipment["id"]

    resp = client.post(f"/api/shipments/{shipment_id}/status", json={"status": "DELIVERED"})
    assert resp.status_code == 400

    resp = client.post(f"/api/shipments/{shipment_id}/status", json={"status": "preparing "})
    assert resp.status_code == 400

    resp = client.post(f"/api/shipments/{shipment_id}/status", json={"status": ""})
    assert resp.status_code == 400

    resp = client.post(f"/api/shipments/{shipment_id}/status", json={"status": None})
    assert resp.status_code == 400

    resp = client.post(f"/api/shipments/{shipment_id}/status", json={"status": 42})
    assert resp.status_code == 400


def test_repeated_delivered_update_is_rejected_without_duplicate_row(client):
    shipment = client.post(
        "/api/shipments", json={"name": "Double Deliver", "address": "Bursa, TR", "weight": 1.0}
    ).get_json()
    shipment_id = shipment["id"]

    first = client.post(f"/api/shipments/{shipment_id}/status", json={"status": "delivered"})
    assert first.status_code == 201

    second = client.post(f"/api/shipments/{shipment_id}/status", json={"status": "delivered"})
    assert second.status_code == 400

    history = client.get(f"/api/shipments/{shipment_id}/history").get_json()
    delivered_entries = [entry for entry in history if entry["status"] == "delivered"]
    assert len(delivered_entries) == 1


def test_malformed_and_missing_body_rejected_with_400(client):
    shipment = client.post(
        "/api/shipments", json={"name": "Bad Body", "address": "Adana, TR", "weight": 1.0}
    ).get_json()
    shipment_id = shipment["id"]

    resp = client.post(
        f"/api/shipments/{shipment_id}/status",
        data="not json",
        content_type="application/json",
    )
    assert resp.status_code == 400

    resp = client.post(f"/api/shipments/{shipment_id}/status", json=[])
    assert resp.status_code == 400

    resp = client.post("/api/shipments", json={"name": "Only Name"})
    assert resp.status_code == 400

    resp = client.post("/api/shipments", json={"name": "N", "address": "A", "weight": "5"})
    assert resp.status_code == 400

    resp = client.post("/api/shipments", json={"name": "N", "address": "A", "weight": True})
    assert resp.status_code == 400


def test_negative_and_non_integer_shipment_ids_return_404(client):
    assert client.get("/api/shipments/-1/history").status_code == 404
    assert client.post("/api/shipments/-1/status", json={"status": "preparing"}).status_code == 404
    assert client.delete("/api/shipments/-1").status_code == 404

    assert client.get("/api/shipments/abc/history").status_code == 404
    assert client.post("/api/shipments/abc/status", json={"status": "preparing"}).status_code == 404
    assert client.delete("/api/shipments/abc").status_code == 404


def test_delete_cascades_status_history_rows_at_storage_level(client, tmp_path):
    import sqlite3

    from app.db import get_status_history

    shipment = client.post(
        "/api/shipments", json={"name": "Cascade", "address": "Konya, TR", "weight": 1.0}
    ).get_json()
    shipment_id = shipment["id"]
    client.post(f"/api/shipments/{shipment_id}/status", json={"status": "preparing"})
    client.post(f"/api/shipments/{shipment_id}/status", json={"status": "in transit"})

    delete_resp = client.delete(f"/api/shipments/{shipment_id}")
    assert delete_resp.status_code == 204

    db_path = client.application.config["SHIPMENTS_DB_PATH"]
    conn = sqlite3.connect(db_path)
    remaining = get_status_history(conn, shipment_id)
    conn.close()
    assert remaining == []


def test_undelivered_listing_does_not_include_deleted_shipments(client):
    shipment = client.post(
        "/api/shipments", json={"name": "To Delete", "address": "Trabzon, TR", "weight": 1.0}
    ).get_json()
    shipment_id = shipment["id"]
    client.delete(f"/api/shipments/{shipment_id}")

    ids = {s["id"] for s in client.get("/api/shipments/undelivered").get_json()}
    assert shipment_id not in ids
