"""Flask app factory wiring shipment routes, DB, error catalog, and logging together."""

import sqlite3

from flask import Flask, g, jsonify, request
from flask_talisman import Talisman
from werkzeug.exceptions import HTTPException

from .db import (
    STATUS_ALREADY_DELIVERED,
    add_status_update,
    create_shipment,
    delete_shipment,
    get_shipment,
    get_status_history,
    init_shipments_db,
    list_undelivered_shipments,
)
from .errors_db import init_errors_db, record_error
from .logger import create_logger
from .validation import (
    ValidationError,
    validate_shipment_payload,
    validate_status_payload,
)


def _error_response(status, code, message):
    return jsonify({"error": {"code": code, "message": message}}), status


def create_app(shipments_db_path, errors_db_path):
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 16 * 1024
    Talisman(app, force_https=False, content_security_policy=None)
    logger = create_logger()

    # Run the schema migrations once at startup, then close that connection:
    # each request opens and closes its own connection (below) so that no
    # sqlite3.Connection is ever shared across threads.
    init_shipments_db(shipments_db_path).close()
    init_errors_db(errors_db_path).close()

    app.config["SHIPMENTS_DB_PATH"] = shipments_db_path
    app.config["ERRORS_DB_PATH"] = errors_db_path

    def shipments_conn():
        if "shipments_conn" not in g:
            g.shipments_conn = sqlite3.connect(app.config["SHIPMENTS_DB_PATH"])
            g.shipments_conn.execute("PRAGMA foreign_keys = ON")
        return g.shipments_conn

    def errors_conn():
        if "errors_conn" not in g:
            g.errors_conn = sqlite3.connect(app.config["ERRORS_DB_PATH"])
        return g.errors_conn

    @app.teardown_appcontext
    def close_connections(_exc):
        conn = g.pop("shipments_conn", None)
        if conn is not None:
            conn.close()
        conn = g.pop("errors_conn", None)
        if conn is not None:
            conn.close()

    @app.get("/health")
    def health():
        return jsonify({"status": "ok"}), 200

    @app.post("/api/shipments")
    def post_shipment():
        try:
            name, address, weight = validate_shipment_payload(request.get_json(silent=True))
        except ValidationError as exc:
            return _error_response(400, "validation_error", exc.message)

        shipment = create_shipment(shipments_conn(), name, address, weight)
        return jsonify(shipment), 201

    @app.get("/api/shipments/undelivered")
    def get_undelivered_shipments():
        return jsonify(list_undelivered_shipments(shipments_conn())), 200

    @app.post("/api/shipments/<int:shipment_id>/status")
    def post_status_update(shipment_id):
        try:
            status = validate_status_payload(request.get_json(silent=True))
        except ValidationError as exc:
            return _error_response(400, "validation_error", exc.message)

        conn = shipments_conn()
        shipment = get_shipment(conn, shipment_id)
        if shipment is None:
            return _error_response(404, "shipment_not_found", "shipment not found")

        outcome = add_status_update(conn, shipment_id, status)
        if outcome == STATUS_ALREADY_DELIVERED:
            return _error_response(
                400, "shipment_already_delivered", "shipment is already delivered"
            )

        return jsonify(get_status_history(conn, shipment_id)), 201

    @app.get("/api/shipments/<int:shipment_id>/history")
    def get_history(shipment_id):
        conn = shipments_conn()
        shipment = get_shipment(conn, shipment_id)
        if shipment is None:
            return _error_response(404, "shipment_not_found", "shipment not found")
        return jsonify(get_status_history(conn, shipment_id)), 200

    @app.delete("/api/shipments/<int:shipment_id>")
    def delete_shipment_route(shipment_id):
        deleted = delete_shipment(shipments_conn(), shipment_id)
        if not deleted:
            return _error_response(404, "shipment_not_found", "shipment not found")
        return "", 204

    @app.errorhandler(HTTPException)
    def handle_http_exception(exc):
        code = exc.code or 500
        error_code = (exc.name or "http_error").lower().replace(" ", "_")
        return _error_response(code, error_code, exc.description or exc.name)

    @app.errorhandler(Exception)
    def handle_exception(exc):
        logger["error"]("unhandled exception", location=request.path, error=str(exc))
        try:
            record_error(
                errors_conn(),
                error_code="internal_error",
                location=request.path,
                description_tr="Sunucu hatasi - islem tamamlanamadi",
                stack=repr(exc),
            )
        except Exception as record_exc:  # noqa: BLE001 - error recording must never break the request path
            logger["error"]("recording the error failed", stack=repr(record_exc))
        return _error_response(500, "internal_error", "internal server error")

    return app
