"""Request payload validation for the shipment API."""

import math

MAX_NAME_LEN = 200
MAX_ADDRESS_LEN = 500

VALID_STATUSES = ("preparing", "in transit", "delivered")


class ValidationError(Exception):
    def __init__(self, message):
        super().__init__(message)
        self.message = message


def validate_shipment_payload(body):
    if not isinstance(body, dict):
        raise ValidationError("request body must be a JSON object")

    name = body.get("name")
    address = body.get("address")
    weight = body.get("weight")

    if not isinstance(name, str) or not name.strip():
        raise ValidationError("name is required and must be a non-empty string")
    if len(name) > MAX_NAME_LEN:
        raise ValidationError(f"name must be at most {MAX_NAME_LEN} characters")

    if not isinstance(address, str) or not address.strip():
        raise ValidationError("address is required and must be a non-empty string")
    if len(address) > MAX_ADDRESS_LEN:
        raise ValidationError(f"address must be at most {MAX_ADDRESS_LEN} characters")

    if isinstance(weight, bool) or not isinstance(weight, (int, float)):
        raise ValidationError("weight is required and must be a number")
    if math.isnan(weight):
        raise ValidationError("weight must not be NaN")
    if math.isinf(weight):
        raise ValidationError("weight must be finite")
    if weight <= 0:
        raise ValidationError("weight must be greater than zero")

    return name, address, weight


def validate_status_payload(body):
    if not isinstance(body, dict):
        raise ValidationError("request body must be a JSON object")

    status = body.get("status")
    if not isinstance(status, str) or status not in VALID_STATUSES:
        raise ValidationError(f"status must be one of {VALID_STATUSES}")

    return status
