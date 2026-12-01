"""Integration scenario: the full ordered status history of a single shipment
can be retrieved, and a non-existent shipment's history is not found. (AC4)
"""


def test_get_history_returns_ordered_updates(client):
    shipment = client.post(
        "/api/shipments", json={"name": "Mehmet Demir", "address": "Ankara, TR", "weight": 1.0}
    ).get_json()
    shipment_id = shipment["id"]

    client.post(f"/api/shipments/{shipment_id}/status", json={"status": "preparing"})
    client.post(f"/api/shipments/{shipment_id}/status", json={"status": "in transit"})

    response = client.get(f"/api/shipments/{shipment_id}/history")
    assert response.status_code == 200
    history = response.get_json()
    assert [entry["status"] for entry in history] == ["draft", "preparing", "in transit"]


def test_get_history_for_unknown_shipment_is_not_found(client):
    response = client.get("/api/shipments/999999/history")
    assert response.status_code == 404
