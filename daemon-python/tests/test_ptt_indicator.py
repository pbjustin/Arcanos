"""Exercise the native tray boundary with synthetic events and no desktop access."""

import sys
from types import ModuleType
from unittest.mock import Mock, call

import numpy as np
import pytest

from arcanos import ptt_indicator as ptt


def test_tray_renders_status_and_menu_until_parent_disconnects(monkeypatch):
    wx = ModuleType("wx")
    wx.adv = ModuleType("wx.adv")
    wx.adv.TBI_DEFAULT_TYPE = 0
    wx.adv.TBI_CUSTOM_STATUSITEM = 1
    wx.ID_ANY = -1
    wx.EVT_TIMER = object()
    wx.App, wx.Timer, wx.Menu, wx.Bitmap = Mock(), Mock(), Mock(), Mock()
    wx.Bitmap.FromBuffer.side_effect = lambda w, h, rgb: np.frombuffer(rgb, np.uint8).reshape(h, w, 3)
    icons = []
    tray = Mock()

    class FakeTaskBarIcon:
        def __init__(self, kind):
            self.CreatePopupMenu()
            assert kind == (1 if sys.platform == "darwin" else 0)

        def SetIcon(self, image, title):
            icons.append((image, title))
            return True

        RemoveIcon = tray.RemoveIcon
        Destroy = tray.Destroy

    wx.adv.TaskBarIcon = FakeTaskBarIcon
    monkeypatch.setitem(sys.modules, "wx", wx)
    monkeypatch.setitem(sys.modules, "wx.adv", wx.adv)
    reader = Mock()
    reader.poll.return_value = True
    reader.recv_bytes.side_effect = [bytes((1, 0)), bytes((1, 1)), bytes((0, 0)), EOFError]
    app = wx.App.return_value
    app.MainLoop.side_effect = lambda: app.Bind.call_args.args[1](None)

    ptt._run_tray(reader)

    assert [title for _, title in icons] == [
        "ARCANOS PTT (Idle)", "ARCANOS PTT (Recording)",
        "ARCANOS PTT (Recording + Screenshot)", "ARCANOS PTT (Idle)",
    ]
    assert icons[0][0][25, 32].tolist() == [128, 128, 128]
    assert icons[1][0][25, 32].tolist() == [255, 0, 0]
    assert icons[1][0][10, 48].tolist() == [0, 0, 0]
    assert icons[2][0][10, 48].tolist() == [255, 255, 0]
    np.testing.assert_array_equal(icons[0][0], icons[3][0])
    menu = wx.Menu.return_value
    assert [args.args[1] for args in menu.Append.call_args_list] == [
        "ARCANOS Push-to-Talk", "Hold SPACEBAR to talk", "Press F9 for screenshot",
    ]
    assert menu.Append.return_value.Enable.call_args_list == [call(False)] * 3
    app.ExitMainLoop.assert_called_once()
    wx.Timer.return_value.Stop.assert_called_once()
    tray.RemoveIcon.assert_called_once()
    tray.Destroy.assert_called_once()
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
    ctx.Process.assert_called_once_with(target=ptt._run_tray, args=(reader,), daemon=True)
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


def test_closed_tray_does_not_interrupt_push_to_talk():
    indicator = ptt.PTTIndicator()
    writer = indicator._writer = Mock()
    writer.send_bytes.side_effect = BrokenPipeError
    indicator.set_recording(True, True)
    writer.close.assert_called_once()
    assert indicator.is_recording and indicator.has_screenshot
