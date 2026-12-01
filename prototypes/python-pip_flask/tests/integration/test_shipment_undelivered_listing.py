"""Integration scenario: listing undelivered shipments excludes shipments whose
latest status is 'delivered' and includes shipments with no status yet. (AC5)
"""


def test_list_undelivered_excludes_delivered_shipments(client):
    delivered = client.post(
        "/api/shipments", json={"name": "Delivered One", "address": "Izmir, TR", "weight": 3.0}
    ).get_json()
    client.post(f"/api/shipments/{delivered['id']}/status", json={"status": "delivered"})

    in_transit = client.post(
        "/api/shipments", json={"name": "In Transit One", "address": "Bursa, TR", "weight": 4.0}
    ).get_json()
    client.post(f"/api/shipments/{in_transit['id']}/status", json={"status": "in transit"})

    no_status_yet = client.post(
        "/api/shipments", json={"name": "No Status Yet", "address": "Adana, TR", "weight": 1.5}
    ).get_json()

    response = client.get("/api/shipments/undelivered")
    assert response.status_code == 200
    ids = {shipment["id"] for shipment in response.get_json()}

    assert in_transit["id"] in ids
    assert no_status_yet["id"] in ids
    assert delivered["id"] not in ids
