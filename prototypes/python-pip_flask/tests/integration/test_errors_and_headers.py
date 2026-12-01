"""Integration scenario: the internal error catalog is not exposed on the
public API surface, and every response carries security headers.
"""


def test_errors_endpoint_is_not_publicly_exposed(client):
    response = client.get("/api/errors")
    assert response.status_code == 404


def test_response_has_security_headers(client):
    response = client.get("/health")
    assert response.headers.get("X-Content-Type-Options") == "nosniff"
    assert response.headers.get("X-Frame-Options") is not None
