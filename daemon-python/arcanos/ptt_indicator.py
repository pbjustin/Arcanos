"""Push-to-talk status in the desktop system tray."""

from multiprocessing import get_context
from multiprocessing.connection import Connection
from threading import Lock

from .error_handler import handle_errors
from .ptt_tray import run_tray


class PTTIndicator:
    """Keep the interactive CLI independent of the native GUI event loop."""

    def __init__(self):
        self._process = None
        self._status_lock = Lock()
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
        process = context.Process(target=run_tray, args=(reader,), daemon=True)
        try:
            process.start()
        except Exception:
            writer.close()
            raise
        finally:
            reader.close()
        self._process = process
        with self._status_lock:
            self._writer = writer

    @handle_errors("stopping system tray indicator")
    def stop(self) -> None:
        with self._status_lock:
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
        # Keyboard and audio callbacks share one pipe. Windows disallows overlapping sends.
        with self._status_lock:
            self.is_recording = bool(recording)
            self.has_screenshot = bool(screenshot)
            if self._writer is not None:
                try:
                    self._writer.send_bytes(bytes((self.is_recording, self.has_screenshot)))
                except (OSError, ValueError):
                    # Losing the optional tray must not prevent microphone startup.
                    self._writer.close()
                    self._writer = None

