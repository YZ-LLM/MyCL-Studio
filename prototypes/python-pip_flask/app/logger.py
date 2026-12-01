"""Zero-dependency structured logger emitting JSON lines to stdout."""

import json
import sys
import time


def create_logger(sink=None):
    write = sink if sink is not None else sys.stdout.write

    def log(level, msg, **fields):
        record = {"ts": int(time.time() * 1000), "level": level, "msg": msg, **fields}
        write(json.dumps(record) + "\n")

    return {
        "info": lambda msg, **fields: log("info", msg, **fields),
        "warn": lambda msg, **fields: log("warn", msg, **fields),
        "error": lambda msg, **fields: log("error", msg, **fields),
    }
