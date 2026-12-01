"""Integration scenario: create a shipment, append status updates, and verify
that no further update is accepted once it is delivered. (AC1, AC2, AC3)
"""


def test_create_update_and_block_after_delivered(client):
    create_response = client.post(
        "/api/shipments",
        json={"name": "Ayse Yilmaz", "address": "Istanbul, TR", "weight": 2.5},
    )
    assert create_response.status_code == 201
    shipment = create_response.get_json()
    assert shipment["id"] is not None
    assert shipment["name"] == "Ayse Yilmaz"
    assert shipment["address"] == "Istanbul, TR"
    assert shipment["weight"] == 2.5
    shipment_id = shipment["id"]

    update_response = client.post(
        f"/api/shipments/{shipment_id}/status", json={"status": "preparing"}
    )
    assert update_response.status_code == 201

    update_response = client.post(
        f"/api/shipments/{shipment_id}/status", json={"status": "in transit"}
    )
    assert update_response.status_code == 201

    update_response = client.post(
        f"/api/shipments/{shipment_id}/status", json={"status": "delivered"}
    )
    assert update_response.status_code == 201

    blocked_response = client.post(
        f"/api/shipments/{shipment_id}/status", json={"status": "preparing"}
    )
    assert blocked_response.status_code == 400

    history = client.get(f"/api/shipments/{shipment_id}/history").get_json()
    assert [entry["status"] for entry in history] == [
        "draft",
        "preparing",
        "in transit",
        "delivered",
    ]
