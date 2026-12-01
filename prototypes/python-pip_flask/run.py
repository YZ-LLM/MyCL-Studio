import os

from app.factory import create_app

app = create_app(
    shipments_db_path=os.environ.get("SHIPMENTS_DB_PATH", "shipments.db"),
    errors_db_path=os.environ.get("ERRORS_DB_PATH", "error_folder/mycl_errors.db"),
)

if __name__ == "__main__":
    app.run(host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", "5000")))
