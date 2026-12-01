import pytest

from app.factory import create_app


@pytest.fixture
def client(tmp_path):
    app = create_app(
        shipments_db_path=str(tmp_path / "shipments.db"),
        errors_db_path=str(tmp_path / "errors.db"),
    )
    app.testing = True
    with app.test_client() as test_client:
        yield test_client
