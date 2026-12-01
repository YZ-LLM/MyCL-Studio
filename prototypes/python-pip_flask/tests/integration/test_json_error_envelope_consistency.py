"""Integration scenario: every 4xx/5xx response, including ones Flask/Werkzeug
raises before a route handler runs, uses the same {"error": {code, message}}
JSON envelope as the handler-raised errors.
"""


def test_non_numeric_shipment_id_in_url_returns_json_404(client):
    response = client.post("/api/shipments/abc/status", json={"status": "preparing"})

    assert response.status_code == 404
    body = response.get_json()
    assert body is not None, "expected a JSON error envelope, got non-JSON body"
    assert body["error"]["code"]
    assert body["error"]["message"]


def test_oversized_request_body_returns_json_413():
    import os
    import tempfile

    from app.factory import create_app

    with tempfile.TemporaryDirectory() as tmp:
        app = create_app(
            shipments_db_path=os.path.join(tmp, "shipments.db"),
            errors_db_path=os.path.join(tmp, "errors.db"),
        )
        app.testing = True
        with app.test_client() as test_client:
            oversized_name = "x" * (17 * 1024)
            response = test_client.post(
                "/api/shipments",
                json={"name": oversized_name, "address": "Izmir, TR", "weight": 1.0},
            )

            assert response.status_code == 413
            body = response.get_json()
            assert body is not None, "expected a JSON error envelope, got non-JSON body"
            assert body["error"]["code"]
            assert body["error"]["message"]
