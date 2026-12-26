"""
Vision System for ARCANOS
Screen capture and camera integration with GPT-4o Vision.
"""

import base64
from datetime import datetime
from sys import platform
from typing import Optional, Tuple

from .config import Config
from .error_handler import handle_errors


class VisionSystem:
    """Handles screen and camera capture for vision analysis"""

    def __init__(self, gpt_client):
        """
        Initialize vision system with dependency injection
        Args:
            gpt_client: GPTClient instance for making vision requests
        """
        self.gpt_client = gpt_client
        self.screenshot_dir = Config.SCREENSHOT_DIR
        self.screenshot_dir.mkdir(parents=True, exist_ok=True)

    def _encode_cv2_image(self, frame_bgr, save: bool, prefix: str) -> str:
        """Encode once so the optional saved file matches the pixels sent for analysis."""
        import cv2

        height, width = frame_bgr.shape[:2]
        longest = max(width, height)
        if longest > 2000:
            size = tuple(max(1, dim * 2000 // longest) for dim in (width, height))
            frame_bgr = cv2.resize(frame_bgr, size, interpolation=cv2.INTER_LANCZOS4)

        success, buffer = cv2.imencode(".png", frame_bgr)
        if not success or buffer is None or not buffer.size:
            raise RuntimeError("Failed to encode image to PNG.")

        png = buffer.tobytes()
        if save:
            filename = f"{prefix}{datetime.now().strftime('%Y%m%d_%H%M%S')}.png"
            (self.screenshot_dir / filename).write_bytes(png)
        return base64.b64encode(png).decode("ascii")

    @handle_errors("capturing screenshot")
    def capture_screenshot(self, save: bool = True) -> Optional[str]:
        """Capture the primary display as a base64 PNG, or return None on error."""
        try:
            import cv2
            import mss
            import numpy as np
        except ImportError as exc:
            raise RuntimeError("Screen capture requires MSS, NumPy and OpenCV.") from exc

        try:
            capture = mss.MSS()
        except (mss.ScreenShotError, OSError) as exc:
            # Some X11 desktops provide Xlib without the full set of XCB libraries.
            # Only retry initialization. A denied or failed grab must stay failed.
            if platform != "linux" or "libxcb" not in str(exc).lower():
                raise
            capture = mss.MSS(backend="xlib")

        with capture as screen:
            # MSS supplies BGRA. Its alpha byte can be undefined even on opaque displays.
            pixels = np.asarray(screen.grab(screen.primary_monitor))
            frame = cv2.cvtColor(pixels, cv2.COLOR_BGRA2BGR)
        return self._encode_cv2_image(frame, save, "screenshot_")

    @handle_errors("capturing from camera")
    def capture_camera(self, camera_index: int = 0, save: bool = True) -> Optional[str]:
        """Capture one camera frame as a base64 PNG, or return None on error."""
        try:
            import cv2
        except ImportError as exc:
            raise RuntimeError("Camera capture requires OpenCV.") from exc

        camera = cv2.VideoCapture(camera_index)
        try:
            if not camera.isOpened():
                raise RuntimeError("Could not open camera. Make sure webcam is connected.")
            captured, frame = camera.read()
            if not captured or frame is None:
                raise RuntimeError("Failed to capture image from camera.")
        finally:
            camera.release()

        # VideoCapture and imencode both use BGR.
        return self._encode_cv2_image(frame, save, "camera_")

    @handle_errors("analyzing image with vision")
    def analyze_image(
        self,
        image_base64: str,
        prompt: str = "What do you see in this image? Describe it in detail.",
        temperature: Optional[float] = None,
        max_tokens: Optional[int] = None
    ) -> Tuple[Optional[str], int, float]:
        """
        Send image to GPT-4o Vision for analysis
        Returns: (response_text, tokens_used, cost)
        """
        return self.gpt_client.ask_with_vision(
            user_message=prompt,
            image_base64=image_base64,
            temperature=temperature,
            max_tokens=max_tokens
        )

    @handle_errors("analyzing screenshot")
    def see_screen(self, prompt: Optional[str] = None) -> Tuple[Optional[str], int, float]:
        """
        Capture screenshot and analyze it
        Returns: (response_text, tokens_used, cost)
        """
        print("📸 Capturing screenshot...")
        img_base64 = self.capture_screenshot(save=True)

        if not img_base64:
            return None, 0, 0.0

        print("👁️  Analyzing with GPT-4o Vision...")
        default_prompt = "What do you see on this screen? Describe the key elements and what the user appears to be doing."
        return self.analyze_image(img_base64, prompt or default_prompt)

    @handle_errors("analyzing camera")
    def see_camera(self, prompt: Optional[str] = None, camera_index: int = 0) -> Tuple[Optional[str], int, float]:
        """
        Capture from camera and analyze it
        Returns: (response_text, tokens_used, cost)
        """
        print("📷 Capturing from camera...")
        img_base64 = self.capture_camera(camera_index=camera_index, save=True)

        if not img_base64:
            return None, 0, 0.0

        print("👁️  Analyzing with GPT-4o Vision...")
        default_prompt = "What do you see in this image? Describe it in detail."
        return self.analyze_image(img_base64, prompt or default_prompt)

