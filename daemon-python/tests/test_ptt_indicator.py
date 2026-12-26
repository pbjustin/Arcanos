"""Exercise push-to-talk status without connecting to the operating system tray."""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import Mock, call

import numpy as np
import pytest

from arcanos import ptt_indicator as ptt, ptt_tray


def test_microphone_and_screenshot_pixels():
    def pixels(recording, screenshot):
        rgb, _ = ptt_tray._icon(recording, screenshot)
        return np.frombuffer(rgb, np.uint8).reshape(64, 64, 3)

    idle = pixels(False, False)
    recording = pixels(True, False)
    screenshot = pixels(True, True)
    assert idle[25, 32].tolist() == [128, 128, 128]
    assert recording[25, 32].tolist() == [255, 0, 0]
    assert recording[10, 48].tolist() == [0, 0, 0]
    assert screenshot[10, 48].tolist() == [255, 255, 0]
    np.testing.assert_array_equal(idle, pixels(False, True))


def test_offscreen_tray_updates_and_exits_on_disconnect(monkeypatch):
    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    from PySide6 import QtWidgets

    titles, labels, hidden = [], [], []

    class OffscreenTray(QtWidgets.QSystemTrayIcon):
        def show(self):
            # Keep the real Qt images, tooltip and menu, but never publish a desktop icon.
            labels.extend((item.text(), item.isEnabled()) for item in self.contextMenu().actions())

        def setToolTip(self, title):
            super().setToolTip(title)
            titles.append((self.toolTip(), self.icon().isNull()))

        def hide(self):
            hidden.append(True)

    monkeypatch.setattr(QtWidgets, "QSystemTrayIcon", OffscreenTray)
    reader = Mock()
    reader.poll.return_value = True
    reader.recv_bytes.side_effect = [bytes((1, 0)), bytes((1, 1)), bytes((0, 0)), EOFError]
    ptt_tray.run_tray(reader)

    assert titles == [
        ("ARCANOS PTT (Idle)", False), ("ARCANOS PTT (Recording)", False),
        ("ARCANOS PTT (Recording + Screenshot)", False), ("ARCANOS PTT (Idle)", False),
    ]
    assert labels == [
        ("ARCANOS Push-to-Talk", False), ("Hold SPACEBAR to talk", False),
        ("Press F9 for screenshot", False),
    ]
    assert hidden == [True]
    reader.close.assert_called_once()


@pytest.mark.parametrize("stuck", [False, True])
def test_indicator_owns_one_process_and_only_sends_status(monkeypatch, stuck):
    ctx, reader, writer = Mock(), Mock(), Mock()
    ctx.Pipe.return_value = reader, writer
    process = ctx.Process.return_value
    process.is_alive.side_effect = [True, stuck, False]
    monkeypatch.setattr(ptt, "get_context", Mock(return_value=ctx))
    indicator = ptt.PTTIndicator()
    indicator.start()
    indicator.start()
    ptt.get_context.assert_called_once_with("spawn")
    ctx.Pipe.assert_called_once_with(duplex=False)
    ctx.Process.assert_called_once_with(target=ptt_tray.run_tray, args=(reader,), daemon=True)
    process.start.assert_called_once()
    reader.close.assert_called_once()
    indicator.set_recording(True, False)
    indicator.set_recording(True, True)
    indicator.set_recording(False, False)
    assert writer.send_bytes.call_args_list == [call(bytes(flags)) for flags in [(1, 0), (1, 1), (0, 0)]]
    indicator.stop()
    indicator.stop()
    writer.close.assert_called_once()
    assert process.terminate.call_count == int(stuck)
    assert process.join.call_args_list == [call(timeout=2)] + ([call(timeout=1)] if stuck else [])
    process.close.assert_called_once()


def test_keyboard_and_audio_callbacks_cannot_overlap_writes():
    indicator = ptt.PTTIndicator()
    writer = indicator._writer = Mock()
    sending, release, pressed = Event(), Event(), Event()

    def send(flags):
        if flags == bytes((0, 0)):
            sending.set()
            assert release.wait(5)
        elif not release.is_set():
            raise ValueError("overlapping Windows pipe writes")

    def press():
        pressed.set()
        indicator.set_recording(True, True)

    writer.send_bytes.side_effect = send
    with ThreadPoolExecutor(max_workers=2) as pool:
        finish = pool.submit(indicator.set_recording, False, False)
        try:
            assert sending.wait(5)
            start = pool.submit(press)
            assert pressed.wait(5)
            assert not writer.close.called
        finally:
            release.set()
        finish.result()
        start.result()
    writer.close.assert_not_called()
    assert writer.send_bytes.call_args_list == [call(bytes((0, 0))), call(bytes((1, 1)))]
    assert indicator.is_recording and indicator.has_screenshot


@pytest.mark.parametrize("failure", [BrokenPipeError, ValueError])
def test_closed_tray_does_not_interrupt_push_to_talk(failure):
    indicator = ptt.PTTIndicator()
    writer = indicator._writer = Mock()
    writer.send_bytes.side_effect = failure
    indicator.set_recording(True, True)
    indicator.set_recording(True, True)
    writer.send_bytes.assert_called_once()
    writer.close.assert_called_once()
    assert indicator.is_recording and indicator.has_screenshot
