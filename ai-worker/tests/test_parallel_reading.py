"""Scanned pages are read side by side: every page is saved once, and a stop loses nothing."""

import threading
import time

import pytest

import reading
import worker as worker_module
from worker import Worker


class FakeWorker(Worker):
    def __init__(self):
        super().__init__("", worker_module.Path("."))
        self.saved = {}

    def save_page(self, conn, document_id, page_no, text, method, confidence):
        assert page_no not in self.saved
        self.saved[page_no] = (text, method, confidence)


@pytest.fixture
def ocr(monkeypatch):
    state = {"now": 0, "most": 0, "lock": threading.Lock()}

    def fake_ocr(image):
        with state["lock"]:
            state["now"] += 1
            state["most"] = max(state["most"], state["now"])
        time.sleep(0.02)
        with state["lock"]:
            state["now"] -= 1
        return f"Text of page {image}", 90.0

    monkeypatch.setenv("OCR_WORKERS", "3")
    monkeypatch.setattr(reading, "page_image", lambda page: page)
    monkeypatch.setattr(reading, "ocr_image", fake_ocr)
    return state


def test_pages_are_read_side_by_side_and_saved_under_their_own_number(ocr):
    w, progress = FakeWorker(), []
    w.ocr_pages(None, list(range(1, 21)), 1, [0, 3, *range(5, 20)], set(), lambda pct, msg: progress.append(pct))
    assert set(w.saved) == {1, 4, *range(6, 21)}
    assert all(text == f"Text of page {n}" for n, (text, _, _) in w.saved.items())
    assert 1 < ocr["most"] <= 3
    assert progress == sorted(progress) and progress[-1] <= 86


def test_stopping_saves_the_started_pages_and_continues_later(ocr):
    w = FakeWorker()

    def progress(pct, msg):
        w.stopping = len(w.saved) >= 4

    with pytest.raises(InterruptedError):
        w.ocr_pages(None, list(range(1, 21)), 1, list(range(20)), set(), progress)
    assert 4 <= len(w.saved) < 20
    w.stopping = False
    left = [i for i in range(20) if i + 1 not in w.saved]
    w.ocr_pages(None, list(range(1, 21)), 1, left, set(), lambda *_: None)
    assert len(w.saved) == 20


def test_an_ocr_error_is_not_hidden(ocr, monkeypatch):
    def broken(image):
        raise RuntimeError("tesseract failed")

    monkeypatch.setattr(reading, "ocr_image", broken)
    with pytest.raises(RuntimeError):
        FakeWorker().ocr_pages(None, [1, 2, 3], 1, [0, 1, 2], set(), lambda *_: None)
