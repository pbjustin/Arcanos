"""Push-to-talk status in the desktop system tray."""

from multiprocessing import get_context
from multiprocessing.connection import Connection
import sys

from .error_handler import handle_errors


def _icon(recording: bool, screenshot: bool) -> tuple[bytes, str]:
    """Return a 64x64 RGB microphone and its matching tooltip."""
    import numpy as np

    pixels = np.zeros((64, 64, 3), dtype=np.uint8)
    color = (255, 0, 0) if recording else (128, 128, 128)
    y, x = np.ogrid[:64, :64]
    pixels[((x - 32) / 12) ** 2 + ((y - 25) / 10) ** 2 <= 1] = color
    pixels[35:46, 28:37] = color
    pixels[45:56, 30:35] = color
    pixels[55:59, 22:43] = color
    status = "Recording" if recording else "Idle"
    if recording and screenshot:
        pixels[10:21, 48:59] = (255, 255, 0)
        pixels[12:19, 50:57] = 0
        status += " + Screenshot"
    return pixels.tobytes(), f"ARCANOS PTT ({status})"


def _run_tray(reader: Connection) -> None:
    """Run wx on its own main thread. Closing the one-way status pipe ends the loop."""
    import wx
    import wx.adv

    class Tray(wx.adv.TaskBarIcon):
        def CreatePopupMenu(self):
            menu = wx.Menu()
            for label in ("ARCANOS Push-to-Talk", "Hold SPACEBAR to talk", "Press F9 for screenshot"):
                menu.Append(wx.ID_ANY, label).Enable(False)
            return menu

    app = wx.App(False)
    app.SetExitOnFrameDelete(False)
    tray = Tray(wx.adv.TBI_CUSTOM_STATUSITEM if sys.platform == "darwin" else wx.adv.TBI_DEFAULT_TYPE)
    timer = wx.Timer(app)

    def display(recording: bool, screenshot: bool) -> None:
        rgb, title = _icon(recording, screenshot)
        tray.SetIcon(wx.Bitmap.FromBuffer(64, 64, rgb), title)

    def on_timer(_event) -> None:
        try:
            while reader.poll():
                recording, screenshot = reader.recv_bytes(2)
                display(bool(recording), bool(screenshot))
        except (EOFError, OSError):
            app.ExitMainLoop()

    try:
        display(False, False)
        app.Bind(wx.EVT_TIMER, on_timer, timer)
        timer.Start(100)
        app.MainLoop()
    finally:
        timer.Stop()
        tray.RemoveIcon()
        tray.Destroy()
        reader.close()


class PTTIndicator:
    """Keep the interactive CLI independent of the native GUI event loop."""

    def __init__(self):
        self._process = None
        self._writer: Connection | None = None
        self.is_recording = False
        self.has_screenshot = False

    @handle_errors("starting system tray indicator")
    def start(self) -> None:
        if self._process is not None:
            if self._process.is_alive():
                return
            self.stop()

        context = get_context("spawn")
        reader, writer = context.Pipe(duplex=False)
        process = context.Process(target=_run_tray, args=(reader,), daemon=True)
        try:
            process.start()
        except Exception:
            writer.close()
            raise
        finally:
            reader.close()
        self._process = process
        self._writer = writer

    @handle_errors("stopping system tray indicator")
    def stop(self) -> None:
        writer, self._writer = self._writer, None
        process, self._process = self._process, None
        if writer is not None:
            writer.close()
        if process is not None:
            process.join(timeout=2)
            if process.is_alive():
                process.terminate()
                process.join(timeout=1)
            if not process.is_alive():
                process.close()

    def set_recording(self, recording: bool, screenshot: bool) -> None:
        self.is_recording = recording
        self.has_screenshot = screenshot
        writer = self._writer
        if writer is not None:
            try:
                writer.send_bytes(bytes((recording, screenshot)))
            except OSError:
                # The desktop may have closed while push-to-talk was still active.
                writer.close()

