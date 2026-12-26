"""Exercise the PNG path using synthetic pixels and no display, camera, or provider."""

import base64
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, call

import cv2
import numpy as np
import pytest

from arcanos.config import Config


@pytest.fixture
def capture(monkeypatch, tmp_path):
    monkeypatch.setattr(Config, "TELEMETRY_ENABLED", False)
    monkeypatch.setattr(Config, "LOG_DIR", None)
    monkeypatch.setattr(Config, "SCREENSHOT_DIR", tmp_path / "capturés")
    screen = MagicMock()
    screen.primary_monitor = {"left": -2, "top": 0, "width": 2, "height": 1}
    screen.monitors = [{"width": 3000}, {"left": 0}, screen.primary_monitor]
    screen.__enter__.return_value = screen
    factory = Mock(return_value=screen)
    monkeypatch.setitem(sys.modules, "mss", SimpleNamespace(MSS=factory, ScreenShotError=RuntimeError))
    camera = Mock()
    camera.isOpened.return_value = True
    monkeypatch.setattr(cv2, "VideoCapture", Mock(return_value=camera))

    from arcanos import vision
    from arcanos.error_handler import ErrorHandler

    monkeypatch.setattr(ErrorHandler, "log_error", Mock())
    client = Mock()
    yield SimpleNamespace(system=vision.VisionSystem(client), screen=screen, camera=camera,
                          factory=factory, directory=Config.SCREENSHOT_DIR)
    client.ask_with_vision.assert_not_called()


def decoded(encoded, directory, prefix=None):
    png = base64.b64decode(encoded, validate=True)
    assert png.startswith(b"\x89PNG\r\n\x1a\n")
    if prefix:
        saved, = directory.iterdir()
        assert saved.name.startswith(prefix) and saved.suffix == ".png"
        assert saved.read_bytes() == png
    else:
        assert not list(directory.iterdir())
    return cv2.imdecode(np.frombuffer(png, dtype=np.uint8), cv2.IMREAD_UNCHANGED)


@pytest.mark.parametrize("save", [True, False])
def test_primary_screen_drops_unused_alpha_and_preserves_color(capture, save):
    pixels = np.array([[[250, 30, 5, 0], [1, 70, 203, 255]]], dtype=np.uint8)
    capture.screen.grab.return_value = pixels
    encoded = capture.system.capture_screenshot(save=save)
    capture.screen.grab.assert_called_once_with(capture.screen.primary_monitor)
    capture.screen.__exit__.assert_called_once()
    result = decoded(encoded, capture.directory, "screenshot_" if save else None)
    np.testing.assert_array_equal(result, pixels[:, :, :3])


def test_camera_preserves_bgr_without_screen_dependencies(capture, monkeypatch):
    monkeypatch.setitem(sys.modules, "mss", None)
    pixels = np.array([[[11, 77, 230], [248, 20, 0]]], dtype=np.uint8)
    capture.camera.read.return_value = True, pixels
    encoded = capture.system.capture_camera(camera_index=3)
    cv2.VideoCapture.assert_called_once_with(3)
    capture.camera.release.assert_called_once()
    np.testing.assert_array_equal(decoded(encoded, capture.directory, "camera_"), pixels)


@pytest.mark.parametrize(("width", "height", "expected"), [(4000, 8, (2000, 4)), (1, 4000, (1, 2000))])
def test_resize_once_with_lanczos_and_at_least_one_pixel(capture, monkeypatch, width, height, expected):
    capture.camera.read.return_value = True, np.full((height, width, 3), 80, dtype=np.uint8)
    resize = Mock(wraps=cv2.resize)
    monkeypatch.setattr(cv2, "resize", resize)
    result = decoded(capture.system.capture_camera(save=False), capture.directory)
    resize.assert_called_once()
    assert resize.call_args.kwargs["interpolation"] == cv2.INTER_LANCZOS4
    assert result.shape == (expected[1], expected[0], 3)


def test_linux_can_open_xlib_when_xcb_is_missing(capture, monkeypatch):
    monkeypatch.setattr("arcanos.vision.platform", "linux")
    capture.factory.side_effect = [RuntimeError("Library libxcb-randr.so not found"), capture.screen]
    capture.screen.grab.return_value = np.zeros((1, 2, 4), dtype=np.uint8)
    assert capture.system.capture_screenshot(save=False)
    assert capture.factory.call_args_list == [call(), call(backend="xlib")]
    capture.screen.grab.assert_called_once_with(capture.screen.primary_monitor)


def test_denied_screen_capture_does_not_retry_or_request_analysis(capture, monkeypatch):
    monkeypatch.setattr("arcanos.vision.platform", "linux")
    capture.screen.grab.side_effect = PermissionError("capture denied")
    assert capture.system.see_screen() == (None, 0, 0.0)
    capture.factory.assert_called_once_with()
    capture.screen.__exit__.assert_called_once()
    assert not list(capture.directory.iterdir())


@pytest.mark.parametrize("failure", ["open", "read", "exception", "encode"])
def test_failed_camera_always_releases_and_skips_analysis(capture, monkeypatch, failure):
    capture.camera.isOpened.return_value = failure != "open"
    capture.camera.read.return_value = failure != "read", np.zeros((2, 2, 3), dtype=np.uint8)
    if failure == "exception":
        capture.camera.read.side_effect = RuntimeError("camera disconnected")
    if failure == "encode":
        monkeypatch.setattr(cv2, "imencode", Mock(return_value=(False, None)))
    assert capture.system.see_camera() == (None, 0, 0.0)
    capture.camera.release.assert_called_once()
    assert not list(capture.directory.iterdir())
