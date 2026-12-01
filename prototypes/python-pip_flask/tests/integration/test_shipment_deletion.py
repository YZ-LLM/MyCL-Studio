"""Integration scenario: a shipment can be deleted regardless of its status,
including after delivery, and a subsequent request for that id is not found. (AC6)
"""


def test_delete_shipment_after_delivery_removes_it(client):
    shipment = client.post(
        "/api/shipments", json={"name": "Delete Me", "address": "Antalya, TR", "weight": 2.0}
    ).get_json()
    shipment_id = shipment["id"]
    client.post(f"/api/shipments/{shipment_id}/status", json={"status": "delivered"})

    delete_response = client.delete(f"/api/shipments/{shipment_id}")
    assert delete_response.status_code == 204

    history_response = client.get(f"/api/shipments/{shipment_id}/history")
    assert history_response.status_code == 404


def test_delete_undelivered_shipment_removes_it(client):
    shipment = client.post(
        "/api/shipments", json={"name": "Delete Me Too", "address": "Konya, TR", "weight": 2.0}
    ).get_json()
    shipment_id = shipment["id"]

    delete_response = client.delete(f"/api/shipments/{shipment_id}")
    assert delete_response.status_code == 204

    delete_again_response = client.delete(f"/api/shipments/{shipment_id}")
    assert delete_again_response.status_code == 404
