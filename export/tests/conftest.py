import pytest

from export.compare import compare, session
from export.export_onnx import export

@pytest.fixture(scope="session")
def exported(tmp_path_factory):
    return export(tmp_path_factory.mktemp("onnx"))


@pytest.fixture(scope="session")
def results(exported):
    return {kind: compare(session(path)) for kind, path in exported.items()}
