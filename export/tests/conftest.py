import os

import pytest

from export.compare import compare, session
from export.export_onnx import export

# ATTENTION=learner runs the same checks with your function from learn/attention.py.
ATTENTION = os.environ.get("ATTENTION", "original")


@pytest.fixture(scope="session")
def exported(tmp_path_factory):
    return export(tmp_path_factory.mktemp("onnx"), attention=ATTENTION)


@pytest.fixture(scope="session")
def results(exported):
    return {kind: compare(session(path)) for kind, path in exported.items()}
